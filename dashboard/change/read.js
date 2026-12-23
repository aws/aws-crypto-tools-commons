// dashboard/change/read.js: reads one change from GitHub, with the readers every check page uses, and hands
// links.js what they read as plain data (links.js says its shape). It runs in the browser and in the Kiro
// extension's sandbox, which both have loader.js's ghJson, ghRaw and cachedArtifact, and Checks with its
// summaries. Load it after ../checks.js, ../summaries/*.js and links.js.
//
// A change is a commons PR, the language PRs that its Test-Server-Override line names, and every open PR whose
// own Override line names that commons PR. Whichever of them is picked, the change is the same.
// A PR with no Override line, outside any change, is a change of one.
// Each language's results come from the change's PR in that language's repository. When the change has no PR
// there, they come from main, and the links say "main" for them.
(() => {
"use strict";
const node = typeof module !== "undefined";
const C = node ? require("../checks.js") : window.Checks;
const L = node ? require("./links.js") : window.ChangeLinks;
// cases.js and audit.js load after this file in a page, so they are looked up when they are used.
const Cases = () => node ? require("./cases.js") : window.ChangeCases;
const Audit = () => node ? require("./audit.js") : window.ChangeAudit;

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
// the change's checks read with: the commons PR when there is one. joined are PRs that the reader's tools opened
// for the change, like a spec PR the extension opened on Push ([{repo, n}]): they are in the change at once, before
// GitHub's search finds the Override line in their description. One that is merged or closed is left out.
async function prsOf(text, joined = []) {
  const p = C.parsePR(text);
  if (!p) return { source: "", prs: [] };
  const commons = await commonsOf(text);
  const source = commons || text;
  const prs = [...await C.prsFor(source)];
  const has = (repo, n) => prs.some(x => x.repo.toLowerCase() === repo.toLowerCase() && x.n === n);
  const top = C.parsePR(source);
  // The PRs the commons PR's Override line names are the ones its test server run builds.
  for (const x of prs) x.named = x.repo !== C.COMMONS_REPO;
  const errors = [];
  if (top.repo === C.COMMONS_REPO) {
    const naming = await namingOf(top.n).catch(e => { errors.push({ what: "the PRs that name this change", why: plainError(e), raw: rawOf(e), feeds: "problems" }); return []; });
    for (const q of naming) if (!has(q.repo, q.n)) prs.push(q);
  }
  if (!has(p.repo, p.n)) prs.push(...await C.prsFor(text));
  for (const j of joined) {
    if (has(j.repo, j.n)) { prs.find(x => x.repo.toLowerCase() === j.repo.toLowerCase() && x.n === j.n).named = true; continue; }
    const pr = await ghJson(`repos/${j.repo}/pulls/${j.n}`).catch(e => { errors.push({ what: `${j.repo}#${j.n}`, why: plainError(e), raw: rawOf(e), feeds: "problems" }); return null; });
    if (pr && pr.state === "open") prs.push({ repo: j.repo, n: j.n, pr, named: true });
  }
  // A PR that names the change but isn't on its Override line, and is stacked on a PR of the change, is later work
  // built on top, like rust#180 on rust#179: it isn't in the change. The PR picked always is.
  const onTop = x => !x.named && x.repo !== C.COMMONS_REPO && !(x.repo === p.repo && x.n === p.n) && x.pr && x.pr.base
    && prs.find(y => y !== x && y.repo === x.repo && y.pr && y.pr.head && y.pr.head.ref === x.pr.base.ref);
  const above = prs.filter(onTop).map(x => ({ repo: x.repo, n: x.n, on: { repo: onTop(x).repo, n: onTop(x).n } }));
  const kept = prs.filter(x => !onTop(x));
  // The open PRs under a PR of the change in its stack merge with it, so they are in the change too, like rust#180
  // and rust#179 under rust#211, or commons #72 under commons #101. over names the PRs of the change each lands with; the test server run builds them
  // from the top PR's branch, which holds their code.
  // Each repository's default branch and the PR under each PR are asked for at once; the walk below then reads
  // them in the PRs' order, so the change's PRs keep their order.
  const unders = new Map();
  const underOf = (repo, base) => {
    const k = `${repo}:${base}`;
    if (!unders.has(k)) unders.set(k, ghJson(`repos/${repo}/pulls?head=${repo.split("/")[0]}:${encodeURIComponent(base)}&state=open&per_page=5`));
    return unders.get(k);
  };
  for (const x of kept) if (x.pr && x.pr.base) {
    C.defaultBranch(x.repo).catch(() => {});
    underOf(x.repo, x.pr.base.ref).catch(() => {});
  }
  for (const x of [...kept]) {
    if (!x.pr || !x.pr.base) continue;
    const branch = await C.defaultBranch(x.repo)
      .catch(e => { errors.push({ what: `${x.repo}'s default branch`, why: plainError(e), raw: rawOf(e), feeds: "problems" }); return null; });
    let base = x.pr.base.ref;
    for (let depth = 0; branch && base !== branch && depth < 6; depth++) {
      const [under] = await underOf(x.repo, base)
        .catch(e => { errors.push({ what: `which PR ${x.repo}'s ${base} is`, why: plainError(e), raw: rawOf(e), feeds: "problems" }); return []; });
      if (!under) break;
      let y = kept.find(z => z.repo === x.repo && z.n === under.number);
      if (!y) {
        const pr = await ghJson(`repos/${x.repo}/pulls/${under.number}`)
          .catch(e => { errors.push({ what: `${x.repo}#${under.number}, under ${x.repo}#${x.n}`, why: plainError(e), raw: rawOf(e), feeds: "problems" }); return null; });
        if (!pr) break;
        kept.push(y = { repo: x.repo, n: under.number, pr, named: false });
      }
      y.over = [...new Set([...(y.over || []), `${x.repo}#${x.n}`])];
      base = y.pr.base.ref;
    }
  }
  return { source, prs: kept, errors, above };
}
// The open PRs whose Override line names commons PR n: [{repo, n, pr}], found with GitHub's search and kept
// only when their own line names it.
// A failed search throws, so the change is never read smaller than it is.
// A spec PR is in its spec repository's organization, like awslabs, so the search covers those too.
async function namingOf(n) {
  const orgs = [...new Set([C.COMMONS_REPO, ...C.SPEC_REPOS].map(r => r.split("/")[0]))].map(o => `org:${o}`).join(" ");
  const q = encodeURIComponent(`"${C.COMMONS_REPO.split("/")[1]}#${n}" is:pr is:open ${orgs}`);
  const found = await C.pages(`search/issues?q=${q}`, "items", 3);
  // A full third page may have left results out, so the change isn't known in full.
  if (found.length >= 300) throw new Error("GitHub's search found more than 300 PRs that name it");
  const out = [];
  for (const item of found) {
    const repo = item.repository_url.split("/repos/")[1];
    if (repo === C.COMMONS_REPO || !C.overridesOf(item.body).some(x => x.repo === C.COMMONS_REPO && x.n === n)) continue;
    out.push({ repo, n: item.number, pr: await ghJson(`repos/${repo}/pulls/${item.number}`) });
  }
  return out.sort((a, b) => a.repo.localeCompare(b.repo) || a.n - b.n);
}

// What GitHub requires before a PR merges, from GraphQL: its review decision and every check of its head, each
// with whether a rule requires it. -> {review, checks: [{name, url, conclusion, required}], running}.
const CHECKS = `query($owner: String!, $name: String!, $n: Int!, $after: String) {
  repository(owner: $owner, name: $name) { pullRequest(number: $n) { reviewDecision
    commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 100, after: $after) { pageInfo { hasNextPage endCursor }
      nodes { __typename
        ... on CheckRun { name conclusion status detailsUrl isRequired(pullRequestNumber: $n) checkSuite { id workflowRun { workflow { name } } } }
        ... on StatusContext { context state targetUrl isRequired(pullRequestNumber: $n) } } } } } } } } } }`;
async function graphql(body) {
  const res = await C.ghFetch("https://api.github.com/graphql", { method: "POST",
    headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" }, body: JSON.stringify(body) }, "GraphQL");
  const j = await res.json();
  if (j.errors) throw new Error(j.errors[0].message);
  return j.data;
}
// The paths of a PR's files the reader marked viewed on GitHub: a Set, or null when GraphQL couldn't say.
const VIEWED = `query($owner: String!, $name: String!, $n: Int!, $after: String) {
  repository(owner: $owner, name: $name) { pullRequest(number: $n) { files(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { path viewerViewedState } } } } }`;
async function viewedOf(repo, n) {
  const [owner, name] = repo.split("/"), out = new Set();
  let after = null;
  for (let page = 0; page < 30; page++) {
    const files = (await graphql({ query: VIEWED, variables: { owner, name, n, after } })).repository.pullRequest.files;
    for (const f of files.nodes || []) if (f.viewerViewedState === "VIEWED") out.add(f.path);
    if (!files.pageInfo.hasNextPage) break;
    after = files.pageInfo.endCursor;
  }
  return out;
}
async function requiredOf(repo, n) {
  const [owner, name] = repo.split("/");
  let after = null, review = "";
  const checks = [];
  let running = 0;
  for (let page = 0; page < 30; page++) {
    const pr = (await graphql({ query: CHECKS, variables: { owner, name, n, after } })).repository.pullRequest;
    review = pr.reviewDecision || "";
    const roll = ((pr.commits.nodes[0] || {}).commit || {}).statusCheckRollup;
    if (!roll) break;
    for (const c of roll.contexts.nodes) {
      const run = c.__typename === "CheckRun";
      const conclusion = run ? (c.status === "COMPLETED" ? c.conclusion : "RUNNING") : c.state === "PENDING" ? "RUNNING" : c.state;
      if (conclusion === "RUNNING") running++;
      checks.push({ name: run ? c.name : c.context, url: run ? c.detailsUrl : c.targetUrl, conclusion, required: !!c.isRequired,
        suite: run && c.checkSuite ? c.checkSuite.id : "status", workflow: run && c.checkSuite && c.checkSuite.workflowRun && c.checkSuite.workflowRun.workflow ? c.checkSuite.workflowRun.workflow.name || "" : "" });
    }
    if (!roll.contexts.pageInfo.hasNextPage) break;
    after = roll.contexts.pageInfo.endCursor;
  }
  // A rerun adds a check with the same name to its suite, and the newest, which GitHub lists last, counts. Two
  // workflows can each have a check of one name, so a name counts once per suite.
  const latest = new Map();
  for (const c of checks) latest.set(`${c.suite}\u0000${c.name}`, c);
  return { review, checks: [...latest.values()], running };
}
// The checks a branch requires (checks, a Set), and whether it asks an approving review (review). Both come from its
// active rules, page by page, and from its classic branch protection, which the rules list leaves out. A ruleset
// that only evaluates requires nothing, and GitHub's branch rules list leaves it out. review is undefined when the
// classic protection's review rule couldn't be read.
async function landsOnRequired(repo, branch) {
  const b = encodeURIComponent(branch), rules = [];
  for (let page = 1; ; page++) {
    const got = await ghJson(`repos/${repo}/rules/branches/${b}?per_page=100&page=${page}`);
    rules.push(...got);
    if (got.length < 100) break;
  }
  const info = await ghJson(`repos/${repo}/branches/${b}`);
  const protection = (info.protection || {}).required_status_checks || {};
  const checks = new Set([...rules.filter(r => r.type === "required_status_checks")
    .flatMap(r => ((r.parameters || {}).required_status_checks || []).map(c => c.context)), ...(protection.contexts || [])]);
  const asks = n => (n || 0) > 0;
  if (rules.some(r => r.type === "pull_request" && asks((r.parameters || {}).required_approving_review_count))) return { checks, review: true };
  if (!info.protected) return { checks, review: false };
  // A 404 means the classic protection asks no review.
  const review = await ghJson(`repos/${repo}/branches/${b}/protection/required_pull_request_reviews`)
    .then(x => asks(x.required_approving_review_count), e => /\b404\b/.test(String(e && e.message)) ? false : undefined);
  return { checks, review };
}
// A check's conclusion that means it failed. A cancelled run didn't fail, it was stopped, but GitHub still
// blocks a merge on a required check that was cancelled (BLOCKING).
const FAILED = new Set(L.CHECK_FAILED);
const CANCELLED = new Set(L.CHECK_CANCELLED), SKIPPED = new Set(["SKIPPED", "NEUTRAL"]), PASSED = new Set(["SUCCESS"]);
const BLOCKING = new Set([...FAILED, ...CANCELLED]);

// A PR's pr-findings artifact on its head: {findings, checked, measured}, where checked names the project folders whose
// results each check read, like {lines: ["mpl"], mutation: ["mpl"]}, and measured counts what they hold of the PR's
// added code lines, {lines, branches, mutants}, or is null when the artifact is older than that. null when its CI uploaded none.
async function findingsOf(p) {
  const arts = await C.artifactsOnCommit(p.repo, p.pr.head.sha);
  const art = arts.find(a => a.name === "pr-findings");
  if (!art) return null;
  return cachedArtifact(p.repo, art, () => {}, async (zip, entries) => {
    const e = entries.find(x => x.name.endsWith("findings.json"));
    const j = e ? JSON.parse(await zipText(zip, e)) : {};
    return { findings: j.findings || [], checked: j.checked || {}, measured: j.measured || null };
  }, "findings3");
}

// The libraries the change is about: the ones whose code its language PRs change or test, and the ones
// whose test server tests its commons PR changes.
async function libsOf(source, prs, files, errors = []) {
  const libs = new Set();
  for (const k of L.editedOf(files)) libs.add(k.split("|")[0]);
  for (const f of files.filter(f => f.repo === C.COMMONS_REPO)) {
    const lib = C.LIBRARIES.find(l => l.product && f.path.startsWith(l.product + "/"));
    if (lib) libs.add(lib.name);
  }
  // A change of only tests or config in a language's repository is about the code whose folders hold them.
  if (!libs.size) {
    const scope = await C.prScope(source).catch(e => { errors.push({ what: "which code the PR changes", why: plainError(e), feeds: "problems" }); return null; });
    for (const k of (scope && scope.changed) || []) libs.add(k.split("|")[0]);
  }
  // A commons PR that names no PR changes every library's tests: All checks shows them all, and so would this.
  if (!libs.size) for (const p of prs) for (const i of C.IMPLEMENTATIONS) if (i.repo === p.repo) libs.add(i.lib);
  return [...libs].filter(l => C.LIBRARY[l]);
}

// The commons test files of a run's tests: the files of the classes that ran, the interfaces they
// implement, and the test files the change adds or edits. [{repo, sha, path, text}]
async function sourcesOf(product, sha, classes, changed, errors = []) {
  let tree;
  try {
    const whole = await ghJson(`repos/${C.COMMONS_REPO}/git/trees/${encodeURIComponent(sha)}?recursive=1`);
    tree = whole.tree.map(x => x.path);
    // GitHub cuts a big tree short and says so; then the product's tests folder is read as a tree of its own.
    if (whole.truncated) {
      const tests = await ghJson(`repos/${C.COMMONS_REPO}/git/trees/${encodeURIComponent(`${sha}:${product}/test-server/tests`)}?recursive=1`);
      tree = tests.tree.map(x => `${product}/test-server/tests/${x.path}`);
    }
  }
  catch (e) { errors.push({ what: `the ${product} test sources`, why: plainError(e), raw: rawOf(e), feeds: "problems" }); return []; }
  const javas = tree.filter(p => p.startsWith(product + "/test-server/tests/") && p.endsWith(".java"));
  const byName = new Map(javas.map(p => [p.split("/").pop().replace(/\.java$/, ""), p]));
  const want = new Set([...classes].map(c => byName.get(c)).filter(Boolean));
  for (const p of changed) if (javas.includes(p)) want.add(p);
  const out = [], seen = new Set();
  const take = async path => {
    if (seen.has(path)) return;
    seen.add(path);
    const text = await ghRaw(C.COMMONS_REPO, path, sha).catch(e => { errors.push({ what: path.split("/").pop(), why: plainError(e), raw: rawOf(e), feeds: "problems" }); return null; });
    if (text === null) return;
    out.push({ repo: C.COMMONS_REPO, sha, path, text });
    const impl = text.match(/\bimplements\s+([\w\s,<>]+?)\s*\{/);
    for (const name of impl ? impl[1].split(",").map(s => s.replace(/<.*$/, "").trim()) : []) if (byName.has(name)) await take(byName.get(name));
  };
  await Promise.all([...want].map(take));
  return out;
}

// The transition maps and stateful run files of a test server run, for the tests whose cases are a map's cells and
// the tests that send random calls checked against a model (cases.js): {maps: {component: map}, rules: {component:
// {id: rule}}, runs: [cases.js compactRun], randoms: [cases.js compactRandom], groups: {class: cases.js groupsOf}},
// and every test's run files, each test's calls and what came back: testRuns: [audit.js compactRun].
// The maps are read at the run's commit, as the run read them. tests are the test files.
async function statefulOf(product, run, tests) {
  const arts = await reportArtifacts(run.repo, run.databaseId, product);
  const parts = await Promise.all(arts.map(art => cachedArtifact(run.repo, art, () => {}, async (zip, entries) => {
    const runs = [], randoms = [], rules = {}, testRuns = [];
    for (const e of entries) {
      const f = e.name.match(/(?:^|\/)test-runs\/([^/]+\/[^/]+\.json)$/);
      if (f) {
        const t = Audit().compactRun(JSON.parse(await zipText(zip, e)), product, f[1]);
        if (t) testRuns.push(t);
        continue;
      }
      const m = e.name.match(/(?:^|\/)stateful-runs\/([^/]+)\/([^/]+\.json)$/);
      if (!m) continue;
      const json = JSON.parse(await zipText(zip, e));
      const lang = m[1].replace(/-v\d+$/, ""), file = `${m[1]}/${m[2]}`, r = Cases().compactRun(json, lang, file), x = r ? null : Cases().compactRandom(json, lang, file);
      if (r) runs.push(r);
      if (x) randoms.push(x);
      if (r || x) Cases().rulesOf(json, rules);
    }
    return { runs, randoms, rules, testRuns };
  }, "cases4")));
  // The newest artifact comes first, so it wins when two hold the same run.
  const seen = new Set(), runs = [], randoms = [], rules = {}, testRuns = [];
  for (const p of parts) {
    for (const r of p.testRuns || []) { const k = `test|${r.cls}|${r.display}`; if (!seen.has(k)) { seen.add(k); testRuns.push(r); } }
    for (const r of p.runs) { const k = `${r.component}|${r.cell}|${r.lang}`; if (!seen.has(k)) { seen.add(k); runs.push(r); } }
    for (const r of p.randoms || []) { const k = `random|${r.cls}|${r.test}|${r.mode}|${r.lang}`; if (!seen.has(k)) { seen.add(k); randoms.push(r); } }
    for (const [c, rs] of Object.entries(p.rules)) rules[c] = { ...rs, ...(rules[c] || {}) };
  }
  const maps = {};
  // A random run's model has a map too when a fixed run used it: its walk's grid takes the map's order of states.
  // A model with no map, like a test's own, still steps through.
  await Promise.all([...new Set([...runs, ...randoms].map(r => r.component))].map(async c => {
    const text = await ghRaw(run.repo, `${product}/test-server/tests/src/test/resources/transition-maps/${c}.json`, run.headSha).catch(() => null);
    if (text) maps[c] = JSON.parse(text);
    else if (runs.some(r => r.component === c)) throw new Error(`no transition map for ${c}`);
  }));
  const groups = Object.fromEntries(tests.map(f => [f.path.split("/").pop().replace(/\.java$/, ""), Cases().groupsOf(f.text)]));
  return { maps, rules, runs, randoms, groups, testRuns };
}

// The lines each test of a test server run ran, from its per-test coverage: [{cls, name, lang, repo, sha,
// files}]. name is the test's run name without its language server, as the run's results name it.
// A name that left an argument unfilled, like "… rust-v1->rust-v1 {1}", loses that too, as links.js ownLanguages
// does for the run's results, so the two join. unread passes on the report artifacts that didn't read.
async function coverageOf(product, run) {
  const rows = await perTestCoverage(product, run);
  const out = rows.filter(r => r.source !== "fuzz" && r.files).map(r => {
    const hash = String(r.test).indexOf("#"), words = hash >= 0 ? r.test.slice(hash + 1) : r.test;
    const m = words.match(/^(.*\S)\s+(?:ref:)?[a-z][\w-]*?-v\d+(?:->[a-z][\w-]*?-v\d+)?(?:\s+\{\d+\})*$/i);
    return { cls: hash >= 0 ? r.test.slice(0, hash).split(".").pop() : "", name: m ? m[1] : words, lang: r.language, repo: r.repository, sha: r.commit, files: r.files };
  });
  out.unread = rows.unread || [];
  // The lines the run's line coverage counts, in the files a test ran, so a view can tell a line no test ran from a
  // line the coverage can't see. A failed read leaves it out, and a view then says what per-test coverage says.
  const ran = new Set(out.flatMap(r => Object.keys(r.files).map(f => `${r.lang}|${f}`)));
  const counted = typeof countedLines === "function" ? await countedLines(product, run, (lang, path) => ran.has(`${lang}|${path}`)).catch(() => null) : null;
  out.counted = counted ? Object.entries(counted).map(([lang, files]) => ({ lang, repo: (out.find(r => r.lang === lang) || {}).repo || "", files })).filter(c => c.repo) : [];
  return out;
}

// A read's error in plain words (Checks.whyOf), like "GitHub had an error (500); try again". The raw text
// (rawOf) goes to the line's tooltip.
const plainError = e => C.whyOf(e);
const rawOf = e => (e && (e.raw || e.message)) || String(e);
// A bug-config.json's bug ids: a list of ids, or of {id} objects.
const bugIds = j => !j ? [] : (Array.isArray(j) ? j : j.bugs || []).map(x => typeof x === "string" ? x : x && x.id).filter(Boolean);
// The languages a repository builds for a library, like ["rust"] for rust's MPL.
const langsOf = (repo, lib) => C.IMPLEMENTATIONS.filter(i => i.repo === repo && i.lib === lib).map(i => i.lang);

// What a summary's data says, in the links' words: done, ci (CI still running), none or err.
function stateOf(st, wait) {
  if (st === "done") return "done";
  if (st === "err" || st === "error") return "err";
  return wait && !wait.done && !wait.never ? "ci" : "none";
}

// Reads the change that the PR box value text is in: links.js's inputs. progress(words) says what is read.
// components, when given, are the components (components.json entries) whose mutation results to read with
// Compare, for the Problems panel's mutants: inputs.mutation is [{comp, data}]. componentsOf, when given instead,
// reads them (Compare.componentsForChange); when it fails, the change says it couldn't read them. partial, when
// given, gets the inputs read so far while the checks are read, with reading: {left}, the checks not read yet.
// The last read of each change that no rate limit cut short, {inputs, at}, for the page's life.
const kept = new Map();
// A time like "4:11 PM", in the reader's time zone.
const clock = ms => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
// The files that mutants no test catches are in, each at the commit its mutation run tested, so a check's page can
// show each such line in its file, with the duvet annotations above it: [{repo, sha, path, text}]. m is
// inputs.mutation.
const MUTANT_NOT_CAUGHT = new Set(["survived", "not_covered"]);
async function mutantSourcesOf(m, errors) {
  const wanted = new Map();
  for (const { data } of m) for (const r of Object.values((data || {}).mutation || {})) {
    if (!r || r.status !== "done") continue;
    for (const p of r.parts || []) {
      const at = (p.results || {}).summary || {}, repo = at.repository, sha = at.commit;
      if (!repo || !sha) continue;
      for (const x of (p.results || {}).mutants || []) if (MUTANT_NOT_CAUGHT.has(x.status) && x.file) wanted.set(`${repo}|${sha}|${x.file}`, { repo, sha, path: x.file });
    }
  }
  const texts = await Promise.all([...wanted.values()].map(w => ghRaw(w.repo, w.path, w.sha).then(text => ({ ...w, text }),
    // A generated file isn't in git, so many can't be read; their lines show alone, and no count is wrong for it.
    e => (errors.push({ what: w.path.split("/").pop(), why: plainError(e), raw: rawOf(e), feeds: "none" }), null))));
  return texts.filter(Boolean);
}
// The files a check's page shows code of, each at the commit its check read (links.js checkSources): the code
// under the duvet annotations of the change's components (specs, their spec files), the code duvet test reach
// looks at, the files the PRs' findings are on, like scripts/smithy-conformance/config.toml, and the first files of
// code each PR changes, which a node's page shows (PR_VIEWS a PR). A file the read already has at that commit isn't
// read again. At most CHECK_FILES files are read, so a big change stays quick.
const CHECK_FILES = 90, PR_VIEWS = 6, PR_CODE = /\.(rs|java|kt|py|js|mjs|ts|go|cs|c|h|cc|cpp|hpp|dfy)$/;
async function checkSourcesOf(all, specs, errors) {
  const have = new Set([...(all.libSources || []), ...(all.mutantSources || [])].map(f => `${f.repo}|${f.sha}|${f.path}`)), wanted = new Map();
  const want = (repo, sha, path) => { const k = `${repo}|${sha}|${path}`; if (repo && sha && path && !have.has(k)) wanted.set(k, { repo, sha, path }); };
  for (const cb of all.codebases) {
    if (cb.state !== "done" || !cb.ref) continue;
    for (const [spec, sp] of Object.entries(cb.specs || {})) if (specs.has(spec)) for (const r of sp.reqs || [])
      for (const [kind, src] of r.ann || []) if (kind !== "T" && !L.generatedTest(src)) want(cb.repo, cb.ref, L.repoPath(cb.dir, src));
    if (cb.reach && cb.reach.state === "done") for (const x of cb.reach.findings || []) for (const i of x.implementations || []) want(cb.repo, cb.reach.commit || cb.ref, i.path);
  }
  for (const p of all.prs) for (const f of p.findings || []) want(p.repo, p.sha, f.file);
  // A node's page shows the first files of code each PR changes (things.js prCode), library code before tests.
  for (const p of all.prs) for (const f of (p.files || []).filter(f => PR_CODE.test(f.path) && f.status !== "removed").sort((a, b) => (/test/i.test(a.path) ? 1 : 0) - (/test/i.test(b.path) ? 1 : 0)).slice(0, PR_VIEWS)) want(p.repo, p.sha, f.path);
  const texts = await Promise.all([...wanted.values()].slice(0, CHECK_FILES).map(w => ghRaw(w.repo, w.path, w.sha).then(text => ({ ...w, text }),
    // A file that can't be read shows its lines alone on the page, and no count is wrong for it.
    e => (errors.push({ what: w.path.split("/").pop(), why: plainError(e), raw: rawOf(e), feeds: "none" }), null))));
  return texts.filter(Boolean);
}
// Reads a change. When GitHub's rate limit runs out, the view keeps what it read last, with its time: the
// answer is that read, with a read error that says so, so every count still says it isn't the whole story.
async function read(text, progress = () => {}, opts = {}) {
  const errorsOf = x => (x && x.readErrors) || [];
  const rate = e => !!(e && (e.rate || /rate limit/i.test(String(e.message || e.why || e.raw || ""))));
  let inputs, err = null;
  try { inputs = await readOnce(text, progress, opts); } catch (e) { if (!rate(e)) throw e; err = e; }
  const cut = err || errorsOf(inputs).find(rate);
  const last = kept.get(text);
  if (!cut) { if (inputs) kept.set(text, { inputs, at: Date.now() }); return inputs; }
  if (!last) { if (err) throw err; return inputs; }
  const resetAt = (err && err.resetAt) || 0;
  const why = `GitHub's rate limit ran out: showing what was read at ${clock(last.at)}${resetAt ? `; it resets at ${clock(resetAt)}` : ""}`;
  return { ...last.inputs, readErrors: [...errorsOf(last.inputs), { what: "the change again", why, raw: String((err && err.message) || why), feeds: "problems", rate: true, at: last.at, resetAt }] };
}
async function readOnce(text, progress = () => {}, { components: given = [], componentsOf = null, Compare = null, joined = [], partial = null } = {}) {
  progress("Finding the PRs of the change…");
  // The test servers in commons, found before any library's tests are read (checks.js productsReady).
  const [{ source, prs: raw, errors = [], above = [] }] = await Promise.all([prsOf(text, joined), C.productsReady(text)]);
  if (!raw.length) return null;
  // Each read that fails is a "couldn't read" line, never a smaller change.
  // feeds says whether a problem kind reads the data ("problems") or only view 2 does ("views").
  const failed = (what, extra = {}) => e => { errors.push({ what, why: plainError(e), raw: rawOf(e), feeds: "problems", ...extra }); return null; };
  // The change's components, which the mutants with no reason and the components' gaps need.
  const components = componentsOf ? (await componentsOf().catch(failed("the change's components"))) || [] : given;
  const stale = (await C.staleOverridesFor(source).catch(failed("which PRs the Override line names are merged"))) || [];
  progress("Reading each PR's files and checks…");
  const wait = (await C.ciWaitFor(source).catch(failed("whether CI is still running"))) || new Map();
  // Whether CI is still running on one PR. ciWaitFor knows one PR per repository, so a second PR there is read on its own.
  const waitOf = async p => {
    const w = wait.get && wait.get(p.repo);
    if (w && String(w.url || "").endsWith(`/pull/${p.n}/checks`)) return w;
    if (!w) return null;
    const runs = await C.pages(`repos/${p.repo}/actions/runs?head_sha=${p.pr.head.sha}`, "workflow_runs", 10).catch(failed(`whether CI is still running on ${L.prName(p)}`, { pr: `${p.repo}#${p.n}` }));
    return runs ? { ...C.ciDone(runs, p.repo), url: `https://github.com/${p.repo}/pull/${p.n}/checks` } : null;
  };
  const prs = await Promise.all(raw.map(async p => {
    // The PR's conversation: its reviews and its comments, oldest first, for its tab.
    const talk = Promise.all([C.pages(`repos/${p.repo}/pulls/${p.n}/reviews`, null, 3), C.pages(`repos/${p.repo}/issues/${p.n}/comments`, null, 3)])
      .then(([reviews, comments]) => [
        ...(reviews || []).filter(r => r.state !== "PENDING").map(r => ({ who: (r.user || {}).login || "", kind: "review", state: r.state || "", body: r.body || "", url: r.html_url || "", at: r.submitted_at || "" })),
        ...(comments || []).map(c => ({ who: (c.user || {}).login || "", kind: "comment", state: "", body: c.body || "", url: c.html_url || "", at: c.created_at || "" }))]
        .sort((a, b) => String(a.at).localeCompare(String(b.at))))
      .catch(() => null);
    const viewed = viewedOf(p.repo, p.n).catch(() => null);
    const [files, req, findings, branch] = await Promise.all([
      C.prFiles(p), requiredOf(p.repo, p.n).catch(e => ({ error: e.message || String(e) })),
      p.repo === C.COMMONS_REPO ? null : findingsOf(p).catch(failed(`${L.prName(p)}'s pr-findings`, { pr: `${p.repo}#${p.n}` })),
      C.defaultBranch(p.repo).catch(failed(`${p.repo}'s default branch`, { pr: `${p.repo}#${p.n}` }))]);
    let waitsOn = null;
    // Walk down the stack to the default branch. Conflicts in any PR below hold this one back, not only the next one.
    // conflicted is the first PR below with merge conflicts, or null. chain is every PR walked, nearest first.
    let base = p.pr.base.ref;
    for (let depth = 0; branch && base !== branch && depth < 6; depth++) {
      const [under] = (await ghJson(`repos/${p.repo}/pulls?head=${p.repo.split("/")[0]}:${encodeURIComponent(base)}&state=open&per_page=5`)
        .catch(failed(`which PR ${depth ? `${p.repo}'s ${base}` : L.prName(p)} is stacked on`, { pr: `${p.repo}#${p.n}` }))) || [];
      if (!under) break;
      // The list GitHub answers has no merge state, so the PR below is read on its own.
      const below = await ghJson(`repos/${p.repo}/pulls/${under.number}`).catch(failed(`whether ${p.repo}#${under.number} has merge conflicts`, { pr: `${p.repo}#${p.n}` }));
      if (!waitsOn) waitsOn = { repo: p.repo, n: under.number, title: under.title, conflicted: null, chain: [] };
      waitsOn.chain.push({ repo: p.repo, n: under.number });
      if (below && below.mergeable_state === "dirty") { waitsOn.conflicted = { repo: p.repo, n: under.number, title: under.title }; break; }
      if (!below || !below.base) break;
      base = below.base.ref;
    }
    // A stacked PR lands on the default branch once the PR under it merges, so the checks that branch's rules
    // require count for it now. GitHub's isRequired reads only the PR's current base, a feature branch.
    const later = branch && p.pr.base.ref !== branch && !req.error
      ? await landsOnRequired(p.repo, branch).catch(failed(`which checks ${branch} of ${p.repo} requires`, { pr: `${p.repo}#${p.n}` })) : null;
    const checks = (req.checks || []).map(c => !c.required && later && later.checks.has(c.name) ? { ...c, required: true, on: branch } : c);
    return { repo: p.repo, n: p.n, title: p.pr.title, body: p.pr.body || "", url: p.pr.html_url, state: p.pr.merged_at ? "merged" : p.pr.state,
      named: !!p.named, over: p.over || [], nodeId: p.pr.node_id || "", author: (p.pr.user || {}).login || "", draft: !!p.pr.draft, mergeableState: p.pr.mergeable_state || "", review: req.review || "", ...(later ? { reviewLater: later.review } : {}), base: p.pr.base.ref, head: p.pr.head.ref, sha: p.pr.head.sha,
      defaultBranch: branch, waitsOn, files: await viewed.then(v => files.map(f => ({ path: f.filename, status: f.status, patch: f.patch, additions: f.additions, deletions: f.deletions, viewed: v ? v.has(f.filename) : null }))),
      ci: req.error ? { error: req.error, failed: [], required: [], running: 0, total: 0 } : {
        failed: checks.filter(c => FAILED.has(c.conclusion)).map(c => ({ name: c.name, url: c.url, required: c.required, ...(c.workflow ? { workflow: c.workflow } : {}), ...(c.on ? { on: c.on } : {}) })),
        cancelled: checks.filter(c => CANCELLED.has(c.conclusion)).length, running: req.running, total: checks.length,
        skipped: checks.filter(c => SKIPPED.has(c.conclusion)).length, passed: checks.filter(c => PASSED.has(c.conclusion)).length,
        required: checks.filter(c => c.required).map(c => ({ name: c.name, url: c.url, conclusion: c.conclusion, ...(c.on ? { on: c.on } : {}) })) },
      wait: await waitOf(p), talk: await talk, findings: findings ? findings.findings : null, checked: findings ? findings.checked : null, measured: findings ? findings.measured : null,
      baseSha: p.pr.base.sha || "" };
  }));
  const files = L.filesOf(prs);
  const libs = await libsOf(source, raw, files, errors);
  const inputs = { source, prs, stale: stale.map(p => ({ repo: p.repo, n: p.n, merged: !!p.pr.merged_at })), above, codebases: [], runs: {}, sources: [], fuzz: {}, coverage: {},
    configs: [], readErrors: errors };
  // The checks still being read: each library's duvet reports, test server run and fuzz run, and the mutation
  // results. partial, when given, gets what is read so far each time one ends: the PRs, and each library whose
  // checks have all ended, with reading.left the checks not ended yet. A library still being read is left out
  // whole, so no problem is found from part of its checks.
  const mutating = !!(Compare && components.length);
  let left = libs.reduce((n, lib) => n + 1 + (C.LIBRARY[lib].product ? 1 + (C.summaries.fuzz ? 1 : 0) : 0), 0) + (mutating ? 1 : 0);
  const outs = new Map();
  let mutation, mutantSources;
  const join = () => {
    const into = { ...inputs, codebases: [], runs: {}, sources: [], fuzz: {}, coverage: {}, configs: [], proofs: {}, examples: {}, stateful: {}, testRuns: {}, readErrors: errors.slice() };
    for (const lib of libs) {
      const out = outs.get(lib);
      if (!out) continue;
      for (const k of ["codebases", "sources", "configs"]) into[k].push(...out[k]);
      for (const k of ["runs", "fuzz", "coverage", "proofs", "examples", "stateful", "testRuns"]) Object.assign(into[k], out[k] || {});
      for (const k of ["localSources", "libSources"]) if (out[k]) (into[k] ??= []).push(...out[k]);
    }
    if (mutation) into.mutation = mutation;
    if (mutantSources) into.mutantSources = mutantSources;
    return into;
  };
  const emit = () => { if (partial && left > 0) partial({ ...join(), reading: { left } }); };
  const ended = () => { left--; emit(); };
  emit();
  progress(libs.length ? `Reading ${libs.join(" and ")}'s duvet reports, test server and fuzz runs…` : "Reading the change…");
  const readMutation = mutating ? Promise.all(components.filter(c => !c.fromSpec)
    .map(async comp => ({ comp, data: await Compare.load(comp, source, () => {}, { mutationOnly: true }) })))
    .then(async m => { mutantSources = await mutantSourcesOf(m, errors); mutation = m; ended(); }) : null;
  // One library's checks, into out. Its test server part ends after its per-test coverage and sources are read.
  const readLib = async lib => {
    const out = { codebases: [], runs: {}, sources: [], fuzz: {}, coverage: {}, configs: [], proofs: {}, examples: {} };
    const product = C.LIBRARY[lib].product;
    // The Proofs and Examples checks, for their pages: what proves each language's code, and each keyring's
    // example files. Their cells come from the side bar's own read, so these don't hold up the first line.
    const proving = C.summaries.proofs ? C.summaries.proofs.load(lib, source).catch(e => ({ error: plainError(e) })) : null;
    const exampling = C.summaries.examples ? C.summaries.examples.load(lib, source).catch(e => ({ state: "err", error: plainError(e) })) : null;
    const duvets = Promise.all([C.summaries.duvet.load(lib, source), C.summaries.duvet.load(lib, "")]);
    duvets.then(ended, () => {});
    const fuzzing = product && C.summaries.fuzz ? C.summaries.fuzz.load(lib, source).catch(failed(`the ${lib} fuzz results`, { lib })) : null;
    if (fuzzing) fuzzing.then(ended);
    const [[duvet, onMain], tests, fuzz] = await Promise.all([duvets, product ? C.summaries.tests.load(lib, source) : null, fuzzing]);
    for (const col of duvet.columns) {
      const inPr = raw.some(p => p.repo === col.repo);
      const c = inPr ? col : onMain.columns.find(x => x.key === col.key) || col;
      // The MPL's and the ESDK's rust reports are both "rust", so a codebase's key names its library.
      out.codebases.push({ key: `${lib}|${c.key}`, label: c.label, lib, langs: c.langs, repo: c.repo, dir: c.dir, from: inPr ? "pr" : "main",
        state: stateOf(c.state, wait.get && wait.get(c.repo)), why: c.why || "", ref: c.ref || "", specs: c.specs || null, textless: c.textless || {}, sections: c.sections || {},
        base: c.base ? { specs: c.base.specs } : null, reach: c.reach || null });
    }
    // Each file that a language's own test annotations sit in, so a view can name the test method each one is in.
    const local = new Map();
    for (const cb of out.codebases) if (cb.lib === lib && cb.state === "done" && cb.ref)
      for (const sp of Object.values(cb.specs || {})) for (const r of sp.reqs) for (const [kind, src] of r.ann) {
        const path = L.repoPath(cb.dir, src);
        if (kind === "T" && !L.generatedTest(src)) local.set(`${cb.repo}|${cb.ref}|${path}`, { repo: cb.repo, sha: cb.ref, path });
      }
    const texts = await Promise.all([...local.values()].map(w => ghRaw(w.repo, w.path, w.sha)
      .then(text => ({ ...w, text }), e => (errors.push({ what: w.path.split("/").pop(), why: plainError(e), raw: rawOf(e), feeds: "views", lib }), null))));
    (out.localSources ??= []).push(...texts.filter(Boolean));
    if (tests) {
      const w = wait.get && wait.get(tests.run ? tests.run.repo : C.COMMONS_REPO);
      const run = { state: stateOf(tests.state, w), why: tests.reason || tests.error || "", url: tests.run ? tests.run.url : "" };
      if (tests.state === "done") {
        // What each language's library was built from, from the run's resolution record.
        const built = (tests.results.built || []).filter(b => String(b.component).startsWith("library:")).map(b => ({ lang: b.component.split(":")[1],
          repo: b.repository.includes("/") ? b.repository : `aws/${b.repository}`, ref: b.reference, commit: b.commit }));
        Object.assign(run, { repo: tests.run.repo, sha: tests.run.headSha, id: tests.run.databaseId || 0, at: tests.run.createdAt || "", conclusion: tests.run.conclusion || "",
          branch: tests.run.branch || "", note: tests.run.note || "", langs: tests.results.langs, cases: tests.results.cases, built,
          bugCatalog: tests.decl.bugCatalog, servers: tests.decl.servers.map(s => ({ language: s.language, repo: s.repo, bugPath: s.bugPath,
            featurePath: String(s.bugPath || "").replace(/bug-config\.json$/, "feature-config.json"), bugs: s.bugs || [], unsupported: s.unsupported || [], supported: s.supported || [] })) });
        // Each server's bug-config.json and feature-config.json at the head and base of each PR of the change in
        // its repository: which bugs and unsupported features each PR puts in or takes out.
        for (const s of run.servers) for (const p of raw.filter(x => x.repo === s.repo)) {
          const at = async (path, sha) => sha ? JSON.parse(await ghRaw(s.repo, path, sha)) : null;
          const both = async path => {
            const [head, base] = await Promise.all([at(path, p.pr.head.sha).catch(e => e), at(path, p.pr.base.sha).catch(() => null)]);
            if (head instanceof Error) { if (!/404/.test(head.message)) failed(`${path.split("/").pop()} of ${L.prName(p)}`, { pr: `${p.repo}#${p.n}` })(head); return null; }
            return { head, base };
          };
          const [bugs, features] = await Promise.all([both(s.bugPath), both(s.featurePath)]);
          out.configs.push({ lib, lang: s.language, repo: s.repo, pr: `${p.repo}#${p.n}`,
            bugs: bugs && { head: bugIds(bugs.head), base: bugIds(bugs.base) },
            unsupported: features && { head: (features.head || {}).unsupportedFeatures || [], base: ((features.base || {}).unsupportedFeatures) || [] } });
          // The run built the server from this PR when the Override line names it: its declared bugs are the head's.
          if (bugs && p.named) s.bugs = bugIds(bugs.head);
        }
        const sha = tests.run.repo === C.COMMONS_REPO ? tests.run.headSha : "main";
        const changed = files.filter(f => f.repo === C.COMMONS_REPO).map(f => f.path);
        out.sources.push(...await sourcesOf(product, sha, new Set(tests.results.cases.map(c => c.c)), changed, errors));
        // A test that sends one cell of a transition map per case, like CmcTransitionTest, or random calls checked
        // against a model through a Driver, like CmcStatefulTest: the maps and its run files. Every test's run
        // files, its calls and what came back, are in the same reports.
        const mine = out.sources.filter(f => Cases().groupsOf(f.text).length || /\bDriver\s+\w+\s*[,)]/.test(f.text));
        const cases = await statefulOf(product, tests.run, mine).catch(failed(`the ${lib} run files`, { lib, feeds: "views" }));
        if (cases && mine.length) out.stateful = { [lib]: cases };
        if (cases) out.testRuns = { [lib]: cases.testRuns };
        // A language's own CI runs the test server too, and only there does its server write per-test coverage,
        // so each language PR's run adds its rows.
        const runs = [tests.run, ...(await Promise.all(raw.filter(p => p.repo !== tests.run.repo && C.IMPLEMENTATIONS.some(i => i.repo === p.repo && i.lib === lib))
          .map(p => resolveRun(product, `${p.repo}#${p.n}`).catch(e => e && e.none
            // A PR whose own CI has no test server run with reports has no per-test coverage to read: not a failed read.
            // When its run ended without them, the words say how; else none has finished yet.
            ? (errors.push({ what: `${L.prName(p)}'s own test server run`, why: `${e.ended ? e.ended.words : "none has finished yet"}, so its per-test coverage isn't read`,
              raw: rawOf(e), feeds: "views", none: true, lib, pr: `${p.repo}#${p.n}`, url: e.ended ? e.ended.url : "" }), null)
            : failed(`the ${lib} test server run of ${L.prName(p)}`, { lib, pr: `${p.repo}#${p.n}` })(e))))).filter(Boolean)];
        // Per-test coverage feeds only view 2, so a read that fails doesn't stop the first line's count.
        const covered = await Promise.all(runs.map(async r => {
          const who = r.repo === C.COMMONS_REPO ? "the commons test server run" : L.prName(raw.find(p => p.repo === r.repo) || { repo: r.repo, n: "" });
          const rows = await coverageOf(product, r).catch(e => (failed(`${who}'s per-test coverage`, { lib, feeds: "views", url: r.url || "", langs: langsOf(r.repo, lib) })(e), null));
          if (!rows) return { rows: [], unread: langsOf(r.repo, lib) };
          // A report that GitHub won't give can hold a language the reports it gave don't, like a run's first
          // attempt that wrote rust's per-test coverage when the second didn't. Such a language is unread, not empty.
          const missing = rows.unread.length ? langsOf(r.repo, lib).filter(l => !rows.some(x => x.lang === l)) : [];
          if (missing.length) failed(`${who}'s ${missing.length < langsOf(r.repo, lib).length ? `${missing.join(" and ")} ` : ""}per-test coverage`, { lib, feeds: "views", url: r.url || "", langs: missing })(new Error(rows.unread[0].why));
          else for (const u of rows.unread) errors.push({ what: `an older report of ${who}`, why: plainError({ message: u.why }), raw: u.why, feeds: "none", lib, url: r.url || "" });
          return { rows, unread: missing };
        }));
        out.coverage[lib] = { rows: covered.flatMap(c => c.rows), unread: [...new Set(covered.flatMap(c => c.unread))], counted: covered.flatMap(c => c.rows.counted || []) };
        // The library files that the change edits and a test ran, at the commit the tests ran, so a view can find
        // the code under an annotation: its first line of code below the comments.
        const wanted = new Map();
        for (const r of out.coverage[lib].rows) for (const path of Object.keys(r.files))
          if (files.some(f => f.repo === r.repo && f.path === path)) wanted.set(`${r.repo}|${r.sha}|${path}`, { repo: r.repo, sha: r.sha, path });
        for (const w of wanted.values()) {
          const text = await ghRaw(w.repo, w.path, w.sha).catch(e => { errors.push({ what: w.path.split("/").pop(), why: plainError(e), raw: rawOf(e), feeds: "views", lib }); return null; });
          if (text !== null) (out.libSources ??= []).push({ ...w, text });
        }
      }
      out.runs[lib] = run;
    }
    if (fuzz) {
      out.fuzz[lib] = fuzz.phase === "done"
        ? { state: "done", url: fuzz.run ? fuzz.run.url : "", cases: fuzz.fuzz.cases.flatMap(c => [...new Set(c.labels.map(l => l.replace(/-v\d+$/, "")))]
          .map(lang => ({ cls: c.cls, method: c.method, lang, st: c.st, msg: c.msg, bug: ((c.msg || "").match(/^KNOWN BUG (\S+?)(?::|\s|$)/) || [])[1] || "" }))) }
        : { state: fuzz.phase === "running" ? "ci" : fuzz.phase === "error" ? "err" : "none", why: fuzz.reason || fuzz.error || "" };
    }
    const [proofs, examples] = await Promise.all([proving, exampling]);
    if (proofs) out.proofs[lib] = { error: proofs.error || null, ref: proofs.ref || null, status: proofs.status || null, dafny: proofs.dafny || {} };
    if (examples) out.examples[lib] = { state: examples.state, error: examples.error || null, keyrings: examples.keyrings || [],
      cols: Object.fromEntries(Object.entries(examples.cols || {}).map(([lang, c]) => [lang, { repo: c.repo, ref: c.ref, found: c.found, added: c.added, error: c.error }])) };
    outs.set(lib, out);
    if (product) ended(); else emit();
  };
  await Promise.all([...libs.map(readLib), readMutation]);
  const all = join();
  all.checkSources = await checkSourcesOf(all, new Set(components.map(c => c.spec).filter(Boolean)), errors);
  // The same array the reads pushed their errors to, so a caller's later push is seen.
  all.readErrors = errors;
  return all;
}

// Reads a change and joins it up: links.js's links, or null for main.
const links = async (text, progress) => { const inputs = await read(text, progress); return inputs && L.build(inputs); };

const api = { read, links, statefulOf, checkSourcesOf, plainError, bugIds, prsOf, commonsOf, namingOf, requiredOf, landsOnRequired, findingsOf, sourcesOf, stateOf, FAILED, CANCELLED, BLOCKING };
if (node) module.exports = api;
else window.ChangeRead = api;
})();
