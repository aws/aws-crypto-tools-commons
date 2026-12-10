// Copyright Amazon.com Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// Command go-mutant-schemata writes every mutant of some Go source files into the files themselves.
//
// Each mutated spot runs its changed code only when the mutant switch says so, so one build holds
// every mutant and a running server switches between them:
//
//	a < b        becomes  (func() bool { if m.On(7) { return a <= b }; return a < b }())
//	if cond {    becomes  if (m.On(8) || (!m.On(9) && (cond))) {
//
// The files are rewritten in place: run this only on a throwaway copy.
//
// Usage:
//
//	go-mutant-schemata --root <dir> --out <mutants.json> --switch <import path> [--first-id N]
//	    [--skip <id,id,...>] [--only <package dir,...>] [--roots <roots>] [--skip-methods <regex>]
//	    [--lines <lines.json>] <file.go>...
//
// File paths are relative to --root, and so are the paths in mutants.json. Its "scope" lists the
// lines of the functions in scope, by file.
// --only keeps the functions of files in those directories (relative to --root).
// --roots keeps only the functions the roots can call through other functions in --only. A root is
// <package dir>.* for every function in a directory, or <package dir>.<function> or
// <package dir>.<receiver type>.<method>, and may be outside --only.
// --skip-methods leaves out functions whose name matches the regex.
// --lines names a JSON object {"<file>": [<line>, ...]}: only mutants on those lines are written.
// --skip names mutants that did not compile; their ids stay taken, so the other ids don't move.
package main

import (
	"encoding/json"
	"flag"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

type mutant struct {
	ID          int    `json:"id"`
	File        string `json:"file"`
	Line        int    `json:"line"`
	Column      int    `json:"column"`
	Function    string `json:"function"`
	Kind        string `json:"kind"`
	Description string `json:"description"`
}

// A function: its package directory, receiver type ("" for none), name, and the calls in its body.
type function struct {
	dir, receiver, name string
	decl                *ast.FuncDecl
	file                string
	calls               []call
}

// A call: the selector path before the name, such as [m_AwsKmsUtils Companion_Default___], and the name.
type call struct {
	path []string
	name string
}

func (f *function) id() string {
	if f.receiver == "" {
		return f.dir + "." + f.name
	}
	return f.dir + "." + f.receiver + "." + f.name
}

var swaps = map[token.Token]token.Token{
	token.LSS: token.LEQ, token.LEQ: token.LSS, token.GTR: token.GEQ, token.GEQ: token.GTR,
	token.EQL: token.NEQ, token.NEQ: token.EQL, token.LAND: token.LOR, token.LOR: token.LAND,
}

func main() {
	root := flag.String("root", ".", "")
	out := flag.String("out", "mutants.json", "")
	switchPath := flag.String("switch", "", "the import path of the mutant switch package")
	firstID := flag.Int("first-id", 1, "")
	skipList := flag.String("skip", "", "")
	only := flag.String("only", "", "")
	roots := flag.String("roots", "", "")
	skipMethods := flag.String("skip-methods", "", "")
	linesFile := flag.String("lines", "", "")
	flag.Parse()
	if *switchPath == "" {
		fail("--switch is required")
	}

	skip := map[int]bool{}
	for _, s := range strings.Split(*skipList, ",") {
		if n, err := strconv.Atoi(strings.TrimSpace(s)); err == nil {
			skip[n] = true
		}
	}
	var lines map[string]map[int]bool
	if *linesFile != "" {
		raw := map[string][]int{}
		data, err := os.ReadFile(*linesFile)
		check(err)
		check(json.Unmarshal(data, &raw))
		lines = map[string]map[int]bool{}
		for file, numbers := range raw {
			lines[file] = map[int]bool{}
			for _, n := range numbers {
				lines[file][n] = true
			}
		}
	}

	fset := token.NewFileSet()
	files := map[string]*ast.File{}
	sources := map[string][]byte{}
	var all []*function
	for _, name := range flag.Args() {
		src, err := os.ReadFile(filepath.Join(*root, name))
		check(err)
		parsed, err := parser.ParseFile(fset, name, src, parser.ParseComments)
		check(err)
		files[name], sources[name] = parsed, src
		for _, decl := range parsed.Decls {
			if fd, ok := decl.(*ast.FuncDecl); ok && fd.Body != nil {
				all = append(all, newFunction(filepath.Dir(name), name, fd))
			}
		}
	}
	kept := scope(all, splitList(*only), splitList(*roots), *skipMethods)

	var mutants []mutant
	next := *firstID
	for _, name := range flag.Args() {
		var edits []edit
		for _, f := range kept {
			if f.file != name {
				continue
			}
			m := &mutator{fset: fset, src: sources[name], file: name, function: f.id(), lines: lines[name],
				next: &next, skip: skip, mutants: &mutants}
			edits = append(edits, m.body(f.decl.Body)...)
		}
		if len(edits) == 0 {
			continue
		}
		text := apply(sources[name], outermost(edits))
		text = addImport(text, files[name], fset, *switchPath)
		check(os.WriteFile(filepath.Join(*root, name), text, 0o644))
	}
	if mutants == nil {
		mutants = []mutant{}
	}
	// The lines of the functions in scope, so a page can count a component's own line coverage.
	scopeLines := map[string][]int{}
	for _, f := range kept {
		for n := fset.Position(f.decl.Body.Lbrace).Line; n <= fset.Position(f.decl.Body.Rbrace).Line; n++ {
			scopeLines[f.file] = append(scopeLines[f.file], n)
		}
	}
	data, err := json.MarshalIndent(map[string]any{"mutants": mutants, "skipped": map[string]int{}, "scope": scopeLines}, "", " ")
	check(err)
	check(os.WriteFile(*out, data, 0o644))
	fmt.Fprintf(os.Stderr, "%d functions, %d mutants\n", len(kept), len(mutants))
}

func newFunction(dir, file string, fd *ast.FuncDecl) *function {
	f := &function{dir: dir, name: fd.Name.Name, decl: fd, file: file}
	if fd.Recv != nil && len(fd.Recv.List) == 1 {
		t := fd.Recv.List[0].Type
		if star, ok := t.(*ast.StarExpr); ok {
			t = star.X
		}
		if id, ok := t.(*ast.Ident); ok {
			f.receiver = id.Name
		}
	}
	ast.Inspect(fd.Body, func(n ast.Node) bool {
		if c, ok := n.(*ast.CallExpr); ok {
			if path, name, ok := callee(c.Fun); ok {
				f.calls = append(f.calls, call{path, name})
			}
		}
		return true
	})
	return f
}

// callee names a called function: `F(`, `x.F(`, `m_Pkg.Companion_Default___.F(` or `(_this).F(`.
func callee(fun ast.Expr) ([]string, string, bool) {
	switch e := fun.(type) {
	case *ast.Ident:
		return nil, e.Name, true
	case *ast.SelectorExpr:
		var path []string
		x := e.X
		for {
			if p, ok := x.(*ast.ParenExpr); ok {
				x = p.X
				continue
			}
			if s, ok := x.(*ast.SelectorExpr); ok {
				path = append([]string{s.Sel.Name}, path...)
				x = s.X
				continue
			}
			if id, ok := x.(*ast.Ident); ok {
				path = append([]string{id.Name}, path...)
			}
			break
		}
		return path, e.Sel.Name, true
	}
	return nil, "", false
}

// scope is the functions to mutate: in --only, reached from --roots, and not named by --skip-methods.
// A call `m_Pkg.X.F(` goes to F in directory Pkg (Dafny's Go imports package Pkg as m_Pkg);
// any other call goes to every F in --only, the caller's own directory first.
func scope(all []*function, only, roots []string, skipMethods string) []*function {
	inOnly := func(f *function) bool {
		if len(only) == 0 {
			return true
		}
		for _, dir := range only {
			if f.dir == dir {
				return true
			}
		}
		return false
	}
	var skipRe *regexp.Regexp
	if skipMethods != "" {
		skipRe = regexp.MustCompile("^(" + skipMethods + ")$")
	}
	byName := map[string][]*function{}
	for _, f := range all {
		if inOnly(f) {
			byName[f.name] = append(byName[f.name], f)
		}
	}
	keep := func(f *function) bool { return inOnly(f) && (skipRe == nil || !skipRe.MatchString(f.name)) }
	if len(roots) == 0 {
		var kept []*function
		for _, f := range all {
			if keep(f) {
				kept = append(kept, f)
			}
		}
		return kept
	}
	var queue []*function
	for _, root := range roots {
		parts := strings.Split(root, ".")
		for _, f := range all {
			switch {
			case len(parts) == 2 && f.dir == parts[0] && (parts[1] == "*" || parts[1] == f.name):
				queue = append(queue, f)
			case len(parts) == 3 && f.dir == parts[0] && f.receiver == parts[1] && f.name == parts[2]:
				queue = append(queue, f)
			}
		}
	}
	reached := map[*function]bool{}
	for len(queue) > 0 {
		f := queue[len(queue)-1]
		queue = queue[:len(queue)-1]
		if reached[f] {
			continue
		}
		reached[f] = true
		for _, c := range f.calls {
			targets := byName[c.name]
			if len(c.path) > 0 && strings.HasPrefix(c.path[0], "m_") {
				dir := strings.TrimPrefix(c.path[0], "m_")
				var in []*function
				for _, t := range targets {
					if filepath.Base(t.dir) == dir {
						in = append(in, t)
					}
				}
				targets = in
			} else {
				var same []*function
				for _, t := range targets {
					if t.dir == f.dir {
						same = append(same, t)
					}
				}
				if len(same) > 0 {
					targets = same
				}
			}
			queue = append(queue, targets...)
		}
	}
	var kept []*function
	for _, f := range all {
		if reached[f] && keep(f) {
			kept = append(kept, f)
		}
	}
	sort.SliceStable(kept, func(i, j int) bool { return kept[i].decl.Pos() < kept[j].decl.Pos() })
	return kept
}

type edit struct {
	start, end int
	text       string
}

type mutator struct {
	fset     *token.FileSet
	src      []byte
	file     string
	function string
	lines    map[int]bool
	next     *int
	skip     map[int]bool
	mutants  *[]mutant
}

func (m *mutator) offset(p token.Pos) int { return m.fset.Position(p).Offset }

// newID takes the next mutant id. It returns 0 for a skipped id, so its spot stays unmutated.
func (m *mutator) newID(at token.Pos, kind, description string) int {
	id := *m.next
	*m.next++
	if m.skip[id] {
		return 0
	}
	pos := m.fset.Position(at)
	*m.mutants = append(*m.mutants, mutant{ID: id, File: m.file, Line: pos.Line, Column: pos.Column,
		Function: m.function, Kind: kind, Description: description})
	return id
}

func (m *mutator) wanted(at token.Pos) bool {
	return m.lines == nil || m.lines[m.fset.Position(at).Line]
}

// body returns the edits for every if condition in a function body, each written with the
// mutants of the expressions inside it.
//
// Every edit holds the mutants inside it: a closure in a condition is written with the condition, so
// no mutant is counted whose code is never written.
func (m *mutator) body(body *ast.BlockStmt) []edit {
	var edits []edit
	var visit func(n ast.Node) bool
	visit = func(n ast.Node) bool {
		switch s := n.(type) {
		case *ast.FuncLit:
			edits = append(edits, m.body(s.Body)...)
			return false
		case *ast.IfStmt:
			text := m.expr(s.Cond)
			if m.wanted(s.Cond.Pos()) {
				t := m.newID(s.Cond.Pos(), "condition", "replace the condition with true")
				f := m.newID(s.Cond.Pos(), "condition", "replace the condition with false")
				text = fmt.Sprintf("(mutantSwitch.On(%d) || (!mutantSwitch.On(%d) && (%s)))", t, f, text)
			}
			edits = append(edits, edit{m.offset(s.Cond.Pos()), m.offset(s.Cond.End()), text})
			if s.Init != nil {
				ast.Inspect(s.Init, visit)
			}
			ast.Inspect(s.Body, visit)
			if s.Else != nil {
				ast.Inspect(s.Else, visit)
			}
			return false
		case *ast.BinaryExpr:
			// Comparisons outside if conditions, such as `return a < b`.
			if _, swap := swaps[s.Op]; swap {
				edits = append(edits, edit{m.offset(s.Pos()), m.offset(s.End()), m.expr(s)})
				return false
			}
		case *ast.UnaryExpr:
			if s.Op == token.NOT {
				edits = append(edits, edit{m.offset(s.Pos()), m.offset(s.End()), m.expr(s)})
				return false
			}
		}
		return true
	}
	ast.Inspect(body, visit)
	return outermost(edits)
}


// expr writes an expression with the mutants of its comparisons, `&&`, `||` and `!`.
func (m *mutator) expr(e ast.Expr) string {
	var inner []edit
	var rewrite func(n ast.Node) bool
	rewrite = func(n ast.Node) bool {
		if n == e {
			return true
		}
		switch x := n.(type) {
		case *ast.FuncLit:
			inner = append(inner, m.body(x.Body)...)
			return false
		case *ast.BinaryExpr:
			if _, ok := swaps[x.Op]; ok {
				inner = append(inner, edit{m.offset(x.Pos()), m.offset(x.End()), m.expr(x)})
				return false
			}
		case *ast.UnaryExpr:
			if x.Op == token.NOT {
				inner = append(inner, edit{m.offset(x.Pos()), m.offset(x.End()), m.expr(x)})
				return false
			}
		}
		return true
	}
	ast.Inspect(e, rewrite)
	start, end := m.offset(e.Pos()), m.offset(e.End())
	switch x := e.(type) {
	case *ast.BinaryExpr:
		if swapped, ok := swaps[x.Op]; ok {
			left := m.sub(x.X, inner)
			right := m.sub(x.Y, inner)
			original := left + " " + x.Op.String() + " " + right
			if !m.wanted(x.OpPos) {
				return "(" + original + ")"
			}
			id := m.newID(x.OpPos, "binary", fmt.Sprintf("replace %s with %s", x.Op, swapped))
			if id == 0 {
				return "(" + original + ")"
			}
			return fmt.Sprintf("(func() bool { if mutantSwitch.On(%d) { return %s %s %s }; return %s }())",
				id, left, swapped, right, original)
		}
	case *ast.UnaryExpr:
		if x.Op == token.NOT {
			operand := m.sub(x.X, inner)
			if !m.wanted(x.OpPos) {
				return "(!" + operand + ")"
			}
			id := m.newID(x.OpPos, "unary", "delete !")
			if id == 0 {
				return "(!" + operand + ")"
			}
			return fmt.Sprintf("(func() bool { if mutantSwitch.On(%d) { return %s }; return !%s }())", id, operand, operand)
		}
	}
	return string(apply(m.src[start:end], shift(outermost(inner), -start)))
}

// sub writes a sub-expression with the edits inside it.
func (m *mutator) sub(e ast.Expr, edits []edit) string {
	start, end := m.offset(e.Pos()), m.offset(e.End())
	var in []edit
	for _, ed := range edits {
		if ed.start >= start && ed.end <= end {
			in = append(in, ed)
		}
	}
	return "(" + string(apply(m.src[start:end], shift(outermost(in), -start))) + ")"
}

func shift(edits []edit, by int) []edit {
	out := make([]edit, len(edits))
	for i, e := range edits {
		out[i] = edit{e.start + by, e.end + by, e.text}
	}
	return out
}

// outermost drops edits inside another edit, which already holds their text.
func outermost(edits []edit) []edit {
	sort.Slice(edits, func(i, j int) bool {
		if edits[i].start != edits[j].start {
			return edits[i].start < edits[j].start
		}
		return edits[i].end > edits[j].end
	})
	var out []edit
	for _, e := range edits {
		if len(out) > 0 && e.start < out[len(out)-1].end {
			continue
		}
		out = append(out, e)
	}
	return out
}

func apply(src []byte, edits []edit) []byte {
	var b strings.Builder
	last := 0
	for _, e := range edits {
		b.Write(src[last:e.start])
		b.WriteString(e.text)
		last = e.end
	}
	b.Write(src[last:])
	return []byte(b.String())
}

// addImport adds the mutant switch package, as mutantSwitch, after the file's package clause.
func addImport(text []byte, file *ast.File, fset *token.FileSet, path string) []byte {
	at := fset.Position(file.Name.End()).Offset
	line := fmt.Sprintf("\n\nimport mutantSwitch %q\n", path)
	out := append(append(append([]byte{}, text[:at]...), line...), text[at:]...)
	// The blank use keeps the import valid when every mutant of the file was skipped.
	return append(out, "\nvar _ = mutantSwitch.On\n"...)
}

func splitList(s string) []string {
	var out []string
	for _, p := range strings.Split(s, ",") {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

func check(err error) {
	if err != nil {
		fail(err.Error())
	}
}

func fail(message string) {
	fmt.Fprintln(os.Stderr, "go-mutant-schemata: "+message)
	os.Exit(1)
}
