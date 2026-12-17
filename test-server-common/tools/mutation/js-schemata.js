#!/usr/bin/env node
// Copyright Amazon.com Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
'use strict'
/* Writes every mutant of some TypeScript source files into the files themselves, and compiles them.
 *
 * Each mutated spot runs its changed code only when the mutant switch says so, so one copy holds every
 * mutant and a running server switches between them:
 *
 *     a < b      becomes  (globalThis.__testserverMutant === 7 ? a <= b : a < b)
 *     if (cond)  becomes  if (globalThis.__testserverMutant === 8 || (!(globalThis.__testserverMutant === 9) && (cond)))
 *
 * The server sets globalThis.__testserverMutant when mutate.py posts a mutant id to its
 * /control/mutant endpoint, as the Node.js ESDK test server in aws-encryption-sdk-javascript does.
 * The files are rewritten in place: run this only on a throwaway copy. A rewritten file is the
 * TypeScript printer's output, so its line numbers differ from the original's; mutants.json gives
 * the original lines. The TypeScript compiler comes from the copy's node_modules.
 *
 * Usage:
 *   js-schemata.js --root <dir> --out <mutants.json> [--first-id N] [--skip <id,id,...>]
 *                  [--only <file or folder,...>] [--lines <lines.json>] <file.ts>...
 *       File paths are relative to --root, and so are the paths in mutants.json. Its "scope" lists
 *       the lines of the functions in scope, by file, and "rewritten" the files that got a mutant.
 *       --only keeps the files given, or the files under the folders given (ending in /).
 *       --lines names a JSON object {"<file>": [<line>, ...]}: only mutants on those lines are written.
 *       --skip names mutants that are not to be written; their ids stay taken.
 *   js-schemata.js --compile --repo <repo> --root <dir> --rewritten <mutants.json> <file.ts>...
 *       Compiles each rewritten file to the JavaScript file its package's tsconfig.json puts it in, under
 *       --root. Every other file gets back the JavaScript that the build of --repo wrote for it, so a
 *       mutant written by an earlier call is gone. Each file is compiled on its own, with no type check,
 *       because a mutant such as `a <= b` in place of `a < b` changes no type the build checked.
 */

const fs = require('fs')
const path = require('path')

const SWITCH = '__testserverMutant'

function parseArgs(argv) {
  const args = { files: [], skip: '', only: '', firstId: 1 }
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]
    const take = () => argv[++i]
    if (flag === '--root') args.root = take()
    else if (flag === '--out') args.out = take()
    else if (flag === '--first-id') args.firstId = Number(take())
    else if (flag === '--skip') args.skip = take()
    else if (flag === '--only') args.only = take()
    else if (flag === '--lines') args.lines = take()
    else if (flag === '--compile') args.compile = true
    else if (flag === '--repo') args.repo = take()
    else if (flag === '--rewritten') args.rewritten = take()
    else if (flag.startsWith('--')) throw new Error('unknown flag ' + flag)
    else args.files.push(flag)
  }
  return args
}

function split(text) {
  return (text || '').split(',').map((part) => part.trim()).filter(Boolean)
}

function typescript(root) {
  return require(require.resolve('typescript', { paths: [path.resolve(root)] }))
}

const SWAPS = {
  LessThanToken: ['LessThanEqualsToken', '<', '<='],
  LessThanEqualsToken: ['LessThanToken', '<=', '<'],
  GreaterThanToken: ['GreaterThanEqualsToken', '>', '>='],
  GreaterThanEqualsToken: ['GreaterThanToken', '>=', '>'],
  EqualsEqualsToken: ['ExclamationEqualsToken', '==', '!='],
  ExclamationEqualsToken: ['EqualsEqualsToken', '!=', '=='],
  EqualsEqualsEqualsToken: ['ExclamationEqualsEqualsToken', '===', '!=='],
  ExclamationEqualsEqualsToken: ['EqualsEqualsEqualsToken', '!==', '==='],
}

/* The name a function-like node goes by in mutants.json: Class.method, or the variable or property
 * that holds an arrow function. */
function functionName(ts, node) {
  const nameOf = (n) => (n && n.name && ts.isIdentifier(n.name) ? n.name.text : '')
  let name = nameOf(node)
  if (!name && node.parent && (ts.isVariableDeclaration(node.parent) || ts.isPropertyAssignment(node.parent)
      || ts.isPropertyDeclaration(node.parent))) {
    name = nameOf(node.parent)
  }
  if (ts.isConstructorDeclaration(node)) name = 'constructor'
  const owner = node.parent && (ts.isClassDeclaration(node.parent) || ts.isClassExpression(node.parent))
    ? nameOf(node.parent) : ''
  return [owner, name || '<anonymous>'].filter(Boolean).join('.')
}

function isFunctionLike(ts, node) {
  return ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node)
    || ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node) || ts.isArrowFunction(node)
    || ts.isFunctionExpression(node)
}

function mutateFile(ts, file, text, lines, nextId, skip, mutants) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const lineOf = (node) => source.getLineAndCharacterOfPosition(ts.getOriginalNode(node).getStart(source)).line + 1
  const columnOf = (node) =>
    source.getLineAndCharacterOfPosition(ts.getOriginalNode(node).getStart(source)).character + 1
  const functions = []
  const scope = []
  const before = mutants.length

  const transformer = (context) => {
    const f = context.factory
    const on = (id) => f.createParenthesizedExpression(f.createBinaryExpression(
      f.createPropertyAccessExpression(f.createIdentifier('globalThis'), SWITCH),
      ts.SyntaxKind.EqualsEqualsEqualsToken, f.createNumericLiteral(id)))
    const wanted = (node) => !lines || lines.has(lineOf(node))
    const newId = (node, kind, description) => {
      const id = nextId[0]++
      if (skip.has(id)) return 0
      mutants.push({ id, file, line: lineOf(node), column: columnOf(node),
        function: functions.length ? functions[functions.length - 1] : '', kind, description })
      return id
    }
    const choose = (id, changed, original) =>
      f.createParenthesizedExpression(f.createConditionalExpression(on(id), undefined, changed, undefined, original))
    // The test may already be a rewritten node, so the statement's line names the spot.
    // Breaking a constant condition, such as `while (true)`, changes nothing worth a test.
    const condition = (node, test) => {
      if (!wanted(node) || test.kind === ts.SyntaxKind.TrueKeyword || test.kind === ts.SyntaxKind.FalseKeyword) {
        return test
      }
      const always = newId(node, 'condition', 'replace the condition with true')
      const never = newId(node, 'condition', 'replace the condition with false')
      let out = f.createParenthesizedExpression(test)
      if (never) out = f.createLogicalAnd(f.createLogicalNot(on(never)), out)
      if (always) out = f.createLogicalOr(on(always), out)
      return out
    }

    const visit = (node) => {
      const named = isFunctionLike(ts, node)
      if (named) {
        functions.push(functionName(ts, node))
        // The outermost functions' lines are the component's lines for its line and branch coverage.
        if (functions.length === 1) {
          const start = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
          const end = source.getLineAndCharacterOfPosition(node.getEnd()).line + 1
          for (let line = start; line <= end; line++) scope.push(line)
        }
      }
      const original = node
      node = ts.visitEachChild(node, visit, context)
      if (named) functions.pop()

      if (ts.isIfStatement(node)) {
        return f.updateIfStatement(node, condition(original, node.expression), node.thenStatement, node.elseStatement)
      }
      if (ts.isWhileStatement(node)) {
        return f.updateWhileStatement(node, condition(original, node.expression), node.statement)
      }
      if (ts.isDoStatement(node)) {
        return f.updateDoStatement(node, node.statement, condition(original, node.expression))
      }
      if (ts.isBinaryExpression(node) && wanted(original)) {
        const kind = ts.SyntaxKind[node.operatorToken.kind]
        if (SWAPS[kind]) {
          const [swapped, from, to] = SWAPS[kind]
          const id = newId(original, 'binary', `replace ${from} with ${to}`)
          if (!id) return node
          return choose(id, f.createBinaryExpression(node.left, ts.SyntaxKind[swapped], node.right), node)
        }
        if (node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
            || node.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
          const and = node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
          const id = newId(original, 'binary', and ? 'replace && with ||' : 'replace || with &&')
          if (!id) return node
          const other = and ? ts.SyntaxKind.BarBarToken : ts.SyntaxKind.AmpersandAmpersandToken
          return choose(id, f.createBinaryExpression(node.left, other, node.right), node)
        }
      }
      if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken && wanted(original)) {
        const id = newId(original, 'unary', 'delete !')
        if (!id) return node
        return choose(id, f.createParenthesizedExpression(node.operand), node)
      }
      return node
    }
    return (root) => ts.visitNode(root, visit)
  }

  const result = ts.transform(source, [transformer])
  const printed = ts.createPrinter({ newLine: ts.NewLineKind.LineFeed }).printFile(result.transformed[0])
  result.dispose()
  return { printed, scope: [...new Set(scope)].sort((a, b) => a - b), mutated: mutants.length > before }
}

function write(args) {
  const ts = typescript(args.root)
  const skip = new Set(split(args.skip).map(Number))
  const only = split(args.only)
  const inOnly = (file) => !only.length || only.some((p) => file === p || (p.endsWith('/') && file.startsWith(p)))
  let lines = null
  if (args.lines) {
    const byFile = JSON.parse(fs.readFileSync(args.lines, 'utf8'))
    lines = new Map(Object.entries(byFile).map(([file, numbers]) => [file, new Set(numbers)]))
  }
  const mutants = []
  const nextId = [args.firstId]
  const scope = {}
  const rewritten = []
  for (const file of args.files) {
    if (!inOnly(file)) continue
    const full = path.join(args.root, file)
    const text = fs.readFileSync(full, 'utf8')
    const fileLines = lines ? lines.get(file) || new Set() : null
    const out = mutateFile(ts, file, text, fileLines, nextId, skip, mutants)
    if (out.scope.length) scope[file] = out.scope
    if (out.mutated) {
      fs.writeFileSync(full, out.printed)
      rewritten.push(file)
    }
  }
  fs.writeFileSync(args.out, JSON.stringify({ mutants, skipped: {}, scope, rewritten }, null, 1))
  process.stderr.write(`${Object.keys(scope).length} files, ${mutants.length} mutants\n`)
}

/* {package directory: its parsed tsconfig.json}, for the package each file is in. */
function configs(ts, root, files) {
  const found = new Map()
  for (const file of files) {
    let directory = path.dirname(path.resolve(root, file))
    while (!fs.existsSync(path.join(directory, 'tsconfig.json'))) {
      const parent = path.dirname(directory)
      if (parent === directory) throw new Error('no tsconfig.json above ' + file)
      directory = parent
    }
    if (!found.has(directory)) {
      const host = Object.assign({}, ts.sys, {
        onUnRecoverableConfigFileDiagnostic: (d) => { throw new Error(ts.flattenDiagnosticMessageText(d.messageText, '\n')) },
      })
      found.set(directory, ts.getParsedCommandLineOfConfigFile(path.join(directory, 'tsconfig.json'), {}, host))
    }
  }
  return found
}

function outputOf(config, directory, full) {
  const options = config.options
  const rootDir = options.rootDir || directory
  return path.join(options.outDir || directory, path.relative(rootDir, full)).replace(/\.tsx?$/, '.js')
}

function compile(args) {
  const ts = typescript(args.root)
  const rewritten = new Set(JSON.parse(fs.readFileSync(args.rewritten, 'utf8')).rewritten)
  const packages = configs(ts, args.root, args.files)
  for (const file of args.files) {
    const full = path.resolve(args.root, file)
    const directory = [...packages.keys()].find((d) => full.startsWith(d + path.sep))
    const config = packages.get(directory)
    const target = outputOf(config, directory, full)
    if (!rewritten.has(file)) {
      const built = path.join(path.resolve(args.repo), path.relative(path.resolve(args.root), target))
      if (fs.existsSync(built)) fs.copyFileSync(built, target)
      continue
    }
    const out = ts.transpileModule(fs.readFileSync(full, 'utf8'), {
      compilerOptions: Object.assign({}, config.options, { declaration: false, declarationMap: false, composite: false }),
      fileName: full,
      reportDiagnostics: true,
    })
    const errors = (out.diagnostics || []).filter((d) => d.category === ts.DiagnosticCategory.Error)
    if (errors.length) {
      throw new Error(file + ' does not compile after its mutants were written:\n'
        + errors.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')).join('\n'))
    }
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, out.outputText)
  }
}

const args = parseArgs(process.argv.slice(2))
if (args.compile) compile(args)
else write(args)
