// Copyright Amazon.com Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0

// Writes every mutant of some C# source files into the files themselves.
//
// Each mutated spot runs its changed code only when the mutant switch says so, so one build holds
// every mutant and a running server switches between them:
//
//   a < b      becomes  (global::TestServerMutant.MutantSwitch.On(7) ? (a <= b) : (a < b))
//   if (cond)  becomes  if (On(8) || (!On(9) && (cond)))
//
// The files are rewritten in place: run this only on a throwaway copy. The switch class is
// net-control/MutantSwitch.cs, which mutate.py adds to the library's project.
//
// Usage:
//   net-mutant-schemata --root <dir> --out <mutants.json> [--first-id N] [--skip <id,id,...>]
//       [--only <namespace,...>] [--roots <roots>] [--skip-methods <regex>] [--lines <lines.json>] <file.cs>...
//
// File paths are relative to --root, and so are the paths in mutants.json, whose "scope" lists the
// lines of the methods in scope, by file. --only keeps the methods of those namespaces, such as
// AwsKmsKeyring_Compile. --roots keeps only the methods the roots can call through other methods in
// --only; a root is <namespace>.* or <namespace>.<class>.<method>, and may be outside --only.
// --skip-methods leaves out methods whose name matches the regex. --lines names a JSON object
// {"<file>": [<line>, ...]}: only mutants on those lines are written. --skip names mutants that are
// not to be written; their ids stay taken.

using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

var options = Options.Parse(args);
var trees = new Dictionary<string, SyntaxTree>();
var methods = new List<Method>();
foreach (var file in options.Files)
{
    var tree = CSharpSyntaxTree.ParseText(File.ReadAllText(Path.Combine(options.Root, file)), path: file);
    trees[file] = tree;
    foreach (var m in tree.GetRoot().DescendantNodes().OfType<MethodDeclarationSyntax>())
    {
        if (m.Body != null || m.ExpressionBody != null) methods.Add(new Method(file, m));
    }
}
var kept = Scope.Of(methods, options);
var mutants = new List<Dictionary<string, object>>();
var scopeLines = new Dictionary<string, List<int>>();
var nextId = options.FirstId;
foreach (var file in options.Files)
{
    var mine = kept.Where(m => m.File == file).Select(m => m.Node).ToHashSet();
    if (mine.Count == 0) continue;
    foreach (var m in kept.Where(m => m.File == file))
    {
        var span = m.Node.GetLocation().GetLineSpan();
        var list = scopeLines.TryGetValue(file, out var l) ? l : scopeLines[file] = new List<int>();
        for (var n = span.StartLinePosition.Line + 1; n <= span.EndLinePosition.Line + 1; n++) list.Add(n);
    }
    // With --lines, a file it doesn't name has no line to mutate.
    HashSet<int>? wanted = options.HasLines ? options.LinesByFile.GetValueOrDefault(file, new HashSet<int>()) : null;
    var rewriter = new Mutator(file, mine, wanted, options.Skip, mutants, () => nextId++);
    var root = rewriter.Visit(trees[file].GetRoot());
    File.WriteAllText(Path.Combine(options.Root, file), root.ToFullString());
}
File.WriteAllText(options.Out, JsonSerializer.Serialize(new Dictionary<string, object>
{
    ["mutants"] = mutants, ["skipped"] = new Dictionary<string, int>(), ["scope"] = scopeLines,
}));
Console.Error.WriteLine($"{kept.Count} methods, {mutants.Count} mutants");

sealed class Options
{
    public string Root = ".", Out = "mutants.json", SkipMethods = "";
    public int FirstId = 1;
    public HashSet<int> Skip = new();
    public List<string> Only = new(), Roots = new(), Files = new();
    public Dictionary<string, HashSet<int>> LinesByFile = new();
    public bool HasLines;

    public static Options Parse(string[] args)
    {
        var o = new Options();
        static List<string> Split(string s) => s.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).ToList();
        for (var i = 0; i < args.Length; i++)
        {
            switch (args[i])
            {
                case "--root": o.Root = args[++i]; break;
                case "--out": o.Out = args[++i]; break;
                case "--first-id": o.FirstId = int.Parse(args[++i]); break;
                case "--skip": o.Skip = Split(args[++i]).Select(int.Parse).ToHashSet(); break;
                case "--only": o.Only = Split(args[++i]); break;
                case "--roots": o.Roots = Split(args[++i]); break;
                case "--skip-methods": o.SkipMethods = args[++i]; break;
                case "--lines":
                    o.HasLines = true;
                    var raw = JsonSerializer.Deserialize<Dictionary<string, List<int>>>(File.ReadAllText(args[++i]))!;
                    o.LinesByFile = raw.ToDictionary(kv => kv.Key, kv => kv.Value.ToHashSet());
                    break;
                default: o.Files.Add(args[i]); break;
            }
        }
        return o;
    }
}

sealed class Method
{
    public readonly string File, Namespace, Class, Name;
    public readonly MethodDeclarationSyntax Node;
    public readonly List<(List<string> Path, string Name)> Calls = new();

    public Method(string file, MethodDeclarationSyntax node)
    {
        File = file;
        Node = node;
        Name = node.Identifier.Text;
        Class = node.Ancestors().OfType<TypeDeclarationSyntax>().FirstOrDefault()?.Identifier.Text ?? "";
        Namespace = node.Ancestors().OfType<BaseNamespaceDeclarationSyntax>().FirstOrDefault()?.Name.ToString() ?? "";
        foreach (var call in node.DescendantNodes().OfType<InvocationExpressionSyntax>())
        {
            var (path, name) = Callee(call.Expression);
            if (name != null) Calls.Add((path, name));
        }
    }

    public string Id => $"{Namespace}.{Class}.{Name}";

    // The dotted path before the name, and the name, of `a.b.F(` or `F<T>(`.
    static (List<string>, string?) Callee(ExpressionSyntax e)
    {
        switch (e)
        {
            case IdentifierNameSyntax id: return (new List<string>(), id.Identifier.Text);
            case GenericNameSyntax g: return (new List<string>(), g.Identifier.Text);
            case MemberAccessExpressionSyntax ma:
                var path = ma.Expression.ToString().Replace("global::", "").Split('.').Select(p => p.Trim('(', ')', ' ')).ToList();
                return (path, ma.Name.Identifier.Text);
            default: return (new List<string>(), null);
        }
    }
}

static class Scope
{
    public static List<Method> Of(List<Method> all, Options o)
    {
        bool InOnly(Method m) => o.Only.Count == 0 || o.Only.Contains(m.Namespace);
        var skip = o.SkipMethods == "" ? null : new Regex($"^({o.SkipMethods})$");
        bool Keep(Method m) => InOnly(m) && (skip == null || !skip.IsMatch(m.Name)) && !Getter(m.Node);
        if (o.Roots.Count == 0) return all.Where(Keep).ToList();
        var universe = all.Where(InOnly).ToList();
        var namespaces = all.Select(m => m.Namespace).ToHashSet();
        var classes = all.Select(m => m.Class).ToHashSet();
        var queue = new Stack<Method>();
        foreach (var root in o.Roots)
        {
            var parts = root.Split('.');
            var ns = string.Join('.', parts.Take(parts.Length - (parts[^1] == "*" ? 1 : 2)));
            foreach (var m in all)
            {
                if (parts[^1] == "*" ? m.Namespace == ns
                    : m.Namespace == ns && m.Class == parts[^2] && m.Name == parts[^1]) queue.Push(m);
            }
        }
        var reached = new HashSet<Method>();
        while (queue.Count > 0)
        {
            var m = queue.Pop();
            if (!reached.Add(m)) continue;
            foreach (var (path, name) in m.Calls)
            {
                var ns = path.FirstOrDefault(p => namespaces.Contains(p));
                // `UTF8.ValidUTF8Bytes._Is(` calls a namespace or class outside these files. Dafny's
                // locals, the other receivers, start with `_` or a lower-case letter.
                if (ns == null && path.Count > 0 && path[0].Length > 0 && char.IsUpper(path[0][0])
                    && !classes.Contains(path[0])) continue;
                var targets = universe.Where(t => t.Name == name).ToList();
                if (ns != null) targets = targets.Where(t => t.Namespace == ns).ToList();
                else if (targets.Any(t => t.Namespace == m.Namespace)) targets = targets.Where(t => t.Namespace == m.Namespace).ToList();
                var owner = path.Count > 0 ? path[^1] : null;
                if (owner != null && targets.Any(t => t.Class == owner)) targets = targets.Where(t => t.Class == owner).ToList();
                foreach (var t in targets) queue.Push(t);
            }
        }
        return all.Where(m => reached.Contains(m) && Keep(m)).ToList();
    }

    // A method that only returns one of its object's fields, like Dafny's `get { return this._client; }`.
    static bool Getter(MethodDeclarationSyntax m)
    {
        var statements = m.Body?.Statements;
        var value = m.ExpressionBody?.Expression ?? (statements is { Count: 1 } && statements.Value[0] is ReturnStatementSyntax r ? r.Expression : null);
        return value is MemberAccessExpressionSyntax { Expression: ThisExpressionSyntax };
    }
}

sealed class Mutator : CSharpSyntaxRewriter
{
    const string Switch = "global::TestServerMutant.MutantSwitch.On";
    static readonly Dictionary<SyntaxKind, (SyntaxKind Kind, string Before, string After)> Swaps = new()
    {
        [SyntaxKind.LessThanExpression] = (SyntaxKind.LessThanOrEqualExpression, "<", "<="),
        [SyntaxKind.LessThanOrEqualExpression] = (SyntaxKind.LessThanExpression, "<=", "<"),
        [SyntaxKind.GreaterThanExpression] = (SyntaxKind.GreaterThanOrEqualExpression, ">", ">="),
        [SyntaxKind.GreaterThanOrEqualExpression] = (SyntaxKind.GreaterThanExpression, ">=", ">"),
        [SyntaxKind.EqualsExpression] = (SyntaxKind.NotEqualsExpression, "==", "!="),
        [SyntaxKind.NotEqualsExpression] = (SyntaxKind.EqualsExpression, "!=", "=="),
        [SyntaxKind.LogicalAndExpression] = (SyntaxKind.LogicalOrExpression, "&&", "||"),
        [SyntaxKind.LogicalOrExpression] = (SyntaxKind.LogicalAndExpression, "||", "&&"),
    };

    readonly string file;
    readonly HashSet<MethodDeclarationSyntax> methods;
    readonly HashSet<int>? lines;
    readonly HashSet<int> skip;
    readonly List<Dictionary<string, object>> mutants;
    readonly Func<int> next;
    string? method;

    public Mutator(string file, HashSet<MethodDeclarationSyntax> methods, HashSet<int>? lines, HashSet<int> skip,
        List<Dictionary<string, object>> mutants, Func<int> next)
    {
        this.file = file; this.methods = methods; this.lines = lines; this.skip = skip; this.mutants = mutants; this.next = next;
    }

    public override SyntaxNode? VisitMethodDeclaration(MethodDeclarationSyntax node)
    {
        if (!methods.Contains(node)) return node;
        var cls = node.Ancestors().OfType<TypeDeclarationSyntax>().FirstOrDefault()?.Identifier.Text ?? "";
        method = $"{cls}.{node.Identifier.Text}";
        var result = base.VisitMethodDeclaration(node);
        method = null;
        return result;
    }

    // The line a node of the original tree starts on.
    int LineOf(SyntaxNode original) => original.GetLocation().GetLineSpan().StartLinePosition.Line + 1;
    bool Wanted(SyntaxNode original) => lines == null || lines.Contains(LineOf(original));

    int NewId(SyntaxNode original, string kind, string description)
    {
        var id = next();
        if (skip.Contains(id)) return 0;
        var pos = original.GetLocation().GetLineSpan().StartLinePosition;
        mutants.Add(new Dictionary<string, object>
        {
            ["id"] = id, ["file"] = file, ["line"] = pos.Line + 1, ["column"] = pos.Character + 1,
            ["function"] = method ?? "", ["kind"] = kind, ["description"] = description,
        });
        return id;
    }

    static ExpressionSyntax On(int id) => SyntaxFactory.ParseExpression($"{Switch}({id})");

    static ExpressionSyntax Choose(int id, ExpressionSyntax changed, ExpressionSyntax original) =>
        SyntaxFactory.ParenthesizedExpression(SyntaxFactory.ConditionalExpression(On(id),
            SyntaxFactory.ParenthesizedExpression(changed), SyntaxFactory.ParenthesizedExpression(original)));

    public override SyntaxNode? VisitIfStatement(IfStatementSyntax node)
    {
        var visited = (IfStatementSyntax)base.VisitIfStatement(node)!;
        if (method == null || !Wanted(node.Condition)) return visited;
        var t = NewId(node.Condition, "condition", "replace the condition with true");
        var f = NewId(node.Condition, "condition", "replace the condition with false");
        var cond = SyntaxFactory.ParseExpression(
            $"{Switch}({t}) || (!{Switch}({f}) && ({visited.Condition.WithoutTrivia().ToFullString()}))");
        return visited.WithCondition(cond);
    }

    public override SyntaxNode? VisitBinaryExpression(BinaryExpressionSyntax node)
    {
        var visited = (BinaryExpressionSyntax)base.VisitBinaryExpression(node)!;
        if (method == null || !Swaps.TryGetValue(node.Kind(), out var swap) || !Wanted(node)) return visited;
        var id = NewId(node, "binary", $"replace {swap.Before} with {swap.After}");
        if (id == 0) return visited;
        var changed = SyntaxFactory.BinaryExpression(swap.Kind,
            SyntaxFactory.ParenthesizedExpression(visited.Left.WithoutTrivia()),
            SyntaxFactory.ParenthesizedExpression(visited.Right.WithoutTrivia()));
        var original = SyntaxFactory.BinaryExpression(node.Kind(),
            SyntaxFactory.ParenthesizedExpression(visited.Left.WithoutTrivia()),
            SyntaxFactory.ParenthesizedExpression(visited.Right.WithoutTrivia()));
        return Choose(id, changed, original).WithTriviaFrom(node);
    }

    public override SyntaxNode? VisitPrefixUnaryExpression(PrefixUnaryExpressionSyntax node)
    {
        var visited = (PrefixUnaryExpressionSyntax)base.VisitPrefixUnaryExpression(node)!;
        if (method == null || !node.IsKind(SyntaxKind.LogicalNotExpression) || !Wanted(node)) return visited;
        var id = NewId(node, "unary", "delete !");
        if (id == 0) return visited;
        return Choose(id, visited.Operand.WithoutTrivia(), visited.WithoutTrivia()).WithTriviaFrom(node);
    }
}
