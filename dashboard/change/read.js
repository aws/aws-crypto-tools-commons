// dashboard/change/read.js: reads one change from GitHub, with the readers every check page uses, and hands
// links.js what they read as plain data (links.js says its shape). It runs in the browser and in the Kiro
// extension's sandbox, which both have loader.js's ghJson, ghRaw and cachedArtifact, and Checks with its
// summaries. Load it after ../checks.js, ../summaries/*.js and links.js.
//
// A change is a commons PR and the language PRs that its Test-Server-Override line names. A language PR whose
// own Override line names a commons PR is in that commons PR's change, last when the commons PR doesn't name
// it. A PR with neither is a change of one.
// Each language's results come from the change's PR in that language's repository. When the change has no PR
// there, they come from main, and the links say "main" for them.
(() => {
"use strict";
const node = typeof module !== "undefined";
const C = node ? require("../checks.js") : window.Checks;
const L = node ? require("./links.js") : window.ChangeLinks;

// The open commons PR that a language PR's Override line names, as a PR box value like "#127", or "".
async function commonsOf(text) {
  const p = C.parsePR(text);
  if (!p || p.repo === C.COMMONS_REPO) return "";
  const pr = await ghJson(`repos/${p.repo}/pulls/${p.n}`);
  const named = C.overridesOf(pr.body).find(x => x.repo === C.COMMONS_REPO);
  if (!named) return "";
  const commons = await ghJson(`repos/${named.repo}/pulls/${named.n}`);
  return commons.state === "open" ? `#${named.n}` : "";
}
// The PRs of the change that the PR box value is in, commons PR first: [{repo, n, pr}], and the source that
// the change's checks read with: the commons PR when there is one.
async function prsOf(text) {
  const p = C.parsePR(text);
  if (!p) return { source: "", prs: [] };
  const commons = await commonsOf(text);
  const source = commons || text;
  const prs = [...await C.prsFor(source)];
  if (!prs.some(x => x.repo.toLowerCase() === p.repo.toLowerCase() && x.n === p.n)) prs.push(...await C.prsFor(text));
  return { source, prs };
}

// The findings in a PR's pr-findings artifact on its head, or null when its CI uploaded none.
async function findingsOf(p) {
  const arts = await C.artifactsOnCommit(p.repo, p.pr.head.sha);
  const art = arts.find(a => a.name === "pr-findings");
  if (!art) return null;
  return cachedArtifact(p.repo, art, () => {}, async (zip, entries) => {
    const e = entries.find(x => x.name.endsWith("findings.json"));
    return e ? JSON.parse(await zipText(zip, e)).findings || [] : [];
  }, "findings1");
}

// The libraries the change is about: the ones whose code its language PRs change or test, and the ones
// whose test server tests its commons PR changes.
async function libsOf(source, prs, files) {
  const libs = new Set();
  for (const k of L.editedOf(files)) libs.add(k.split("|")[0]);
  for (const f of files.filter(f => f.repo === C.COMMONS_REPO)) {
    const lib = C.LIBRARIES.find(l => l.product && f.path.startsWith(l.product + "/"));
    if (lib) libs.add(lib.name);
  }
  // A change of only tests or config in a language's repository is about the code whose folders hold them.
  if (!libs.size) {
    const scope = await C.prScope(source).catch(() => null);
    for (const k of (scope && scope.changed) || []) libs.add(k.split("|")[0]);
  }
  // A commons PR that names no PR changes every library's tests: All checks shows them all, and so would this.
  if (!libs.size) for (const p of prs) for (const i of C.IMPLEMENTATIONS) if (i.repo === p.repo) libs.add(i.lib);
  return [...libs].filter(l => C.LIBRARY[l]);
}

// The commons test files of a run's tests: the files of the classes that ran, the interfaces they
// implement, and the test files the change adds or edits. [{repo, sha, path, text}]
async function sourcesOf(product, sha, classes, changed) {
  let tree;
  try { tree = (await ghJson(`repos/${C.COMMONS_REPO}/git/trees/${encodeURIComponent(sha)}?recursive=1`)).tree.map(x => x.path); }
  catch { return []; }
  const javas = tree.filter(p => p.startsWith(product + "/test-server/tests/") && p.endsWith(".java"));
  const byName = new Map(javas.map(p => [p.split("/").pop().replace(/\.java$/, ""), p]));
  const want = new Set([...classes].map(c => byName.get(c)).filter(Boolean));
  for (const p of changed) if (javas.includes(p)) want.add(p);
  const out = [], seen = new Set();
  const take = async path => {
    if (seen.has(path)) return;
    seen.add(path);
    const text = await ghRaw(C.COMMONS_REPO, path, sha).catch(() => null);
    if (text === null) return;
    out.push({ repo: C.COMMONS_REPO, sha, path, text });
    const impl = text.match(/\bimplements\s+([\w\s,<>]+?)\s*\{/);
    for (const name of impl ? impl[1].split(",").map(s => s.replace(/<.*$/, "").trim()) : []) if (byName.has(name)) await take(byName.get(name));
  };
  await Promise.all([...want].map(take));
  return out;
}

// The lines each test of a test server run ran, from its per-test coverage: [{cls, name, lang, repo, sha,
// files}]. name is the test's run name without its language server, as the run's results name it.
async function coverageOf(product, run) {
  const rows = await perTestCoverage(product, run);
  return rows.filter(r => r.source !== "fuzz" && r.files).map(r => {
    const hash = String(r.test).indexOf("#"), words = hash >= 0 ? r.test.slice(hash + 1) : r.test;
    const m = words.match(/^(.*\S)\s+(?:ref:)?[a-z][\w-]*?-v\d+(?:->[a-z][\w-]*?-v\d+)?$/i);
    return { cls: hash >= 0 ? r.test.slice(0, hash).split(".").pop() : "", name: m ? m[1] : words, lang: r.language, repo: r.repository, sha: r.commit, files: r.files };
  });
}

// What a summary's data says, in the links' words: done, ci (CI still running), none or err.
function stateOf(st, wait) {
  if (st === "done") return "done";
  if (st === "err" || st === "error") return "err";
  return wait && !wait.done && !wait.never ? "ci" : "none";
}

// Reads the change that the PR box value text is in: links.js's inputs. progress(words) says what is read.
async function read(text, progress = () => {}) {
  progress("Finding the PRs of the change…");
  const { source, prs: raw } = await prsOf(text);
  if (!raw.length) return null;
  const stale = await C.staleOverridesFor(source).catch(() => []);
  progress("Reading each PR's files and checks…");
  const wait = await C.ciWaitFor(source).catch(() => new Map());
  const prs = await Promise.all(raw.map(async p => {
    const [files, cis, findings, branch] = await Promise.all([
      C.prFiles(p), C.ciFor(`${p.repo}#${p.n}`).catch(() => null), p.repo === C.COMMONS_REPO ? null : findingsOf(p).catch(() => null),
      C.defaultBranch(p.repo).catch(() => "")]);
    let waitsOn = null;
    if (p.pr.base.ref !== branch) {
      const [under] = await ghJson(`repos/${p.repo}/pulls?head=${p.repo.split("/")[0]}:${encodeURIComponent(p.pr.base.ref)}&state=open&per_page=5`).catch(() => []);
      if (under) waitsOn = { repo: p.repo, n: under.number, title: under.title };
    }
    const ci = cis && cis[0] ? cis[0].ci : null;
    return { repo: p.repo, n: p.n, title: p.pr.title, url: p.pr.html_url, state: p.pr.merged_at ? "merged" : p.pr.state,
      draft: !!p.pr.draft, mergeableState: p.pr.mergeable_state || "", base: p.pr.base.ref, head: p.pr.head.ref, sha: p.pr.head.sha,
      defaultBranch: branch, waitsOn, files: files.map(f => ({ path: f.filename, status: f.status, patch: f.patch })),
      ci: ci && { failed: ci.failed.map(c => ({ name: c.name, url: c.html_url })), running: ci.running, total: ci.total },
      wait: (wait.get && wait.get(p.repo)) || null, findings };
  }));
  const files = L.filesOf(prs);
  const libs = await libsOf(source, raw, files);
  const inputs = { source, prs, stale: stale.map(p => ({ repo: p.repo, n: p.n, merged: !!p.pr.merged_at })), codebases: [], runs: {}, sources: [], fuzz: {}, coverage: {} };
  for (const lib of libs) {
    progress(`Reading ${lib}'s duvet reports, test server and fuzz runs…`);
    const product = C.LIBRARY[lib].product;
    const [duvet, onMain, tests, fuzz] = await Promise.all([
      C.summaries.duvet.load(lib, source), C.summaries.duvet.load(lib, ""),
      product ? C.summaries.tests.load(lib, source) : null, product && C.summaries.fuzz ? C.summaries.fuzz.load(lib, source).catch(() => null) : null]);
    for (const col of duvet.columns) {
      const inPr = raw.some(p => p.repo === col.repo);
      const c = inPr ? col : onMain.columns.find(x => x.key === col.key) || col;
      inputs.codebases.push({ key: c.key, label: c.label, lib, langs: c.langs, repo: c.repo, dir: c.dir, from: inPr ? "pr" : "main",
        state: stateOf(c.state, wait.get && wait.get(c.repo)), why: c.why || "", ref: c.ref || "", specs: c.specs || null,
        base: c.base ? { specs: c.base.specs } : null, reach: c.reach || null });
    }
    if (tests) {
      const w = wait.get && wait.get(tests.run ? tests.run.repo : C.COMMONS_REPO);
      const run = { state: stateOf(tests.state, w), why: tests.reason || tests.error || "", url: tests.run ? tests.run.url : "" };
      if (tests.state === "done") {
        Object.assign(run, { repo: tests.run.repo, sha: tests.run.headSha, note: tests.run.note || "", langs: tests.results.langs, cases: tests.results.cases,
          bugCatalog: tests.decl.bugCatalog, servers: await Promise.all(tests.decl.servers.map(async s => {
            // A server in a repository the change has a PR in declares the bugs of that PR's head, which the
            // run's Override line built it from.
            const pr = raw.find(p => p.repo === s.repo);
            const bugs = pr ? await ghRaw(s.repo, s.bugPath, pr.pr.head.sha).then(JSON.parse).catch(() => s.bugs || []) : s.bugs || [];
            return { language: s.language, repo: s.repo, bugPath: s.bugPath, bugs, unsupported: s.unsupported || [], supported: s.supported || [] };
          })) });
        const sha = tests.run.repo === C.COMMONS_REPO ? tests.run.headSha : "main";
        const changed = files.filter(f => f.repo === C.COMMONS_REPO).map(f => f.path);
        inputs.sources.push(...await sourcesOf(product, sha, new Set(tests.results.cases.map(c => c.c)), changed));
        // A language's own CI runs the test server too, and only there does its server write per-test coverage,
        // so each language PR's run adds its rows.
        const runs = [tests.run, ...(await Promise.all(raw.filter(p => p.repo !== tests.run.repo && C.IMPLEMENTATIONS.some(i => i.repo === p.repo && i.lib === lib))
          .map(p => resolveRun(product, `${p.repo}#${p.n}`).catch(() => null)))).filter(Boolean)];
        const rows = (await Promise.all(runs.map(r => coverageOf(product, r).catch(() => [])))).flat();
        inputs.coverage[lib] = { rows };
      }
      inputs.runs[lib] = run;
    }
    if (fuzz) {
      inputs.fuzz[lib] = fuzz.phase === "done"
        ? { state: "done", url: fuzz.run ? fuzz.run.url : "", cases: fuzz.fuzz.cases.flatMap(c => [...new Set(c.labels.map(l => l.replace(/-v\d+$/, "")))]
          .map(lang => ({ cls: c.cls, method: c.method, lang, st: c.st, msg: c.msg }))) }
        : { state: fuzz.phase === "running" ? "ci" : fuzz.phase === "error" ? "err" : "none", why: fuzz.reason || fuzz.error || "" };
    }
  }
  return inputs;
}

// Reads a change and joins it up: links.js's links, or null for main.
const links = async (text, progress) => { const inputs = await read(text, progress); return inputs && L.build(inputs); };

const api = { read, links, prsOf, commonsOf, findingsOf, sourcesOf, stateOf };
if (node) module.exports = api;
else window.ChangeRead = api;
})();
