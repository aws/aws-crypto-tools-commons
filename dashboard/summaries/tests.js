// dashboard/summaries/tests.js: the cases each test server ran in a library's test server run on commons.
(() => {
"use strict";
const C = typeof Checks !== "undefined" ? Checks : require("../checks.js");

// data for one library and PR box value:
//   lib, source      what was asked for
//   state            "load" while reading, "done", "none" (no test server, or no run yet), or "err"
//   step             what loadProduct is reading now, while state is "load"
//   reason, error    why state is "none" or "err"
//   run              the run that was read (loader.js's runInfo)
//   decl, results    loadProduct's answer, for the page's own views
//   servers          per server in the run: t is [passed, failed, not supported, skipped by the other
//                    server, skipped], bugRuns the runs skipped for a known bug, and bugs the distinct
//                    known bug ids that skipped a test on it, or that a run said no longer reproduce
const loads = new Map();

const KNOWN_BUG = "KNOWN BUG ";
// The runs one server skipped for a known bug in some cases, and the distinct bug ids of those skips.
function bugSkips(cases, l) {
  let runs = 0;
  const ids = new Set();
  for (const c of cases) for (const [why, by] of Object.entries(c.why)) {
    if (!why.startsWith(KNOWN_BUG) || !by[l]) continue;
    runs += by[l];
    ids.add(why.slice(KNOWN_BUG.length));
  }
  return { runs, ids };
}

// Per server, its totals over every case of the run. A server's known bugs are the ones that skipped a
// test on it, and the declared ones a run said no longer reproduce, so no feature's count is above them.
function serversOf(decl, results) {
  const stale = {};
  for (const c of results.cases) for (const [id, l] of Object.entries(c.stale || {})) (stale[id] ??= new Set()).add(l);
  return Object.fromEntries(results.langs.filter(l => l !== "(none)").map(l => {
    const t = [0, 0, 0, 0, 0], li = results.langs.indexOf(l);
    for (const c of results.cases) for (let k = 0; k < 5; k++) t[k] += c.r[li][k];
    const { runs, ids } = bugSkips(results.cases, l);
    for (const [id, ls] of Object.entries(stale)) if (ls.has(l)) ids.add(id);
    return [l, { t, bugRuns: runs, bugs: [...ids].sort() }];
  }));
}

// ---------- features ----------
// The row of the tests that need no feature.
const NONE = "core (no feature needed)";
// The features a library's grid has a row for: the no-feature row, then the commons feature catalog, then
// every feature the run's cases name that the catalog lacks (a PR can add one before commons knows it).
// byFeature maps each feature to its cases. A case is under the no-feature row when it names no feature,
// or when the feature-gate log shows a server ran it without the gate requiring anything of that server.
function featuresOf(decl, results) {
  const byFeature = { [NONE]: [] };
  for (const f of decl.catalog || []) byFeature[f] = [];
  const extra = new Set();
  for (const c of results.cases) {
    const none = !c.f.length || (c.lf && Object.values(c.lf).some(m => Object.keys(m).some(k => k.endsWith("|"))));
    for (const f of [...c.f, ...(none ? [NONE] : [])]) {
      if (!byFeature[f]) { byFeature[f] = []; extra.add(f); }
      byFeature[f].push(c);
    }
  }
  return { features: [NONE, ...(decl.catalog || []), ...[...extra].sort()], byFeature };
}

// One server's counts in one case: [passed, failed, not supported, skipped by the other server, skipped].
// With the feature-gate log (lf) and a feature, only the runs where the gate required that feature of
// the server count, and role ("E" encryptor, "D" decryptor) keeps one side of a pair; a run on one
// server counts for both. Without the log, every run of the case counts.
function caseCounts(results, c, l, f = null, role = null) {
  const li = results.langs.indexOf(l);
  if (!f || !c.lf) return li < 0 ? [0, 0, 0, 0, 0] : c.r[li];
  const t = [0, 0, 0, 0, 0];
  for (const [k, x] of Object.entries(c.lf[l] || {})) {
    const [r, fs] = k.split("|");
    if (role && r !== role && r !== "S") continue;
    if (f === NONE ? fs !== "" : !fs.split("+").includes(f)) continue;
    for (let i = 0; i < 5; i++) t[i] += x[i];
  }
  return t;
}

// One feature's totals on one server, in the shape casesCell takes. Its known bugs are the distinct ids
// whose skips fall in the feature's cases on that server.
function featureTotals(results, cases, f, l) {
  const t = [0, 0, 0, 0, 0];
  for (const c of cases) { const x = caseCounts(results, c, l, f); for (let i = 0; i < 5; i++) t[i] += x[i]; }
  const { runs, ids } = bugSkips(cases, l);
  return { t, bugRuns: runs, bugs: [...ids].sort() };
}

async function read(data, tell) {
  await C.productsReady(data.source);
  const product = C.LIBRARY[data.lib] && C.LIBRARY[data.lib].product;
  if (!product) return Object.assign(data, { state: "none", reason: "no test server" });
  try {
    const got = await loadProduct(data.lib, step => { data.step = step; tell(); }, data.source);
    return Object.assign(data, { state: "done", step: "", run: got.results.run, decl: got.decl, results: got.results,
      servers: serversOf(got.decl, got.results) });
  } catch (err) {
    const error = err.message || String(err);
    return err.none ? Object.assign(data, { state: "none", reason: "no run yet", error })
      : Object.assign(data, { state: "err", error });
  }
}

// One cell for a server's totals, in the check's row and in each feature's row. what names the cell in
// its tooltip, like "rust in MPL" or "raw-aes-keyring on rust".
function casesCell(x, lang, lib, what = x.names ? `${x.names.join(" and ")} in ${lib}` : `${lang} in ${lib}`) {
  const [p, f, gated, , k] = x.t, other = Math.max(k - x.bugRuns, 0);
  const title = `${what}\n${C.countsText([[p, "passed"], [f, "failed"], [x.bugRuns, "skipped for a known bug"],
    [other, "skipped for another reason"], [gated, "not supported"]])}` + (x.bugs.length ? `\nKnown bugs: ${x.bugs.join(", ")}` : "");
  // A cell with known bugs says how many its server has.
  const sub = x.bugs.length ? { sub: C.plural(x.bugs.length, "known bug") } : x.names ? { sub: `${x.names.length} servers` } : {};
  // The same counts as data, which Kiro's side bar reads (checks.js cellHtml writes them on the cell).
  const facts = { passed: p, failed: f, bugSkips: x.bugRuns, bugs: x.bugs, unsupported: gated, other };
  // No run passed or failed, and most were skipped because the server doesn't support the feature: the feature is
  // off there, as its feature-config.json says. It needs a look, since none of the component's tests run there. A
  // known bug skip makes it a known bug's cell instead.
  if (!p && !f && gated && !x.bugRuns && other < gated) return { state: "warn", text: "off", off: true, title: `${title}\nThis test server turns the feature off in its feature-config.json.`, facts };
  if (!p && !f) return { state: "zero", text: "none ran", title, facts };
  if (f) return C.subKind(C.valued({ state: "fail", text: `${C.fmt(f)} failed`, ...sub, title, facts }, f, "failed"), "known bugs");
  if (x.bugs.length) return C.subKind(C.valued({ state: "warn", text: `${C.fmt(p)} passed`, ...sub, title, facts }, p, "passed"), "known bugs");
  return C.valued({ state: "pass", text: `${C.fmt(p)} passed`, ...sub, title, facts }, p, "passed");
}

// A language's servers in a run, summed into one: its own, and those named for it that are no column of their own,
// like go-transition beside go. Their cell names each server, so no server of the run is hidden. null when none.
function serversFor(data, lang) {
  const all = (data && data.servers) || {}, names = Object.keys(all).filter(k => k === lang || (k.startsWith(`${lang}-`) && !C.implementationOf(data.lib, k))).sort();
  if (names.length < 2) return all[lang] || (names.length ? all[names[0]] : null);
  const t = [0, 0, 0, 0, 0];
  for (const k of names) all[k].t.forEach((v, i) => { t[i] += v; });
  return { t, bugRuns: names.reduce((n, k) => n + all[k].bugRuns, 0), bugs: [...new Set(names.flatMap(k => all[k].bugs))].sort(), names };
}

// ---------- what each server was built from ----------
// The run's resolution-record.json (loader.js keeps its components as results.built) as language ->
// {library, server}, each {repo, ref, commit, path}. A record names repositories without their owner,
// and they are all in aws. null when the run has no record.
function builtFrom(results) {
  if (!results.built) return null;
  const out = {};
  for (const c of results.built) {
    const [part, lang] = c.component.split(":");
    if (!lang || !["library", "server"].includes(part)) continue;
    const repo = c.repository.includes("/") ? c.repository : "aws/" + c.repository;
    (out[lang] ??= {})[part] = { repo, ref: c.reference, commit: c.commit, path: c.path || "" };
  }
  return out;
}
// Whether one part was built from its repository's default branch; branches maps a repository to it.
// "HEAD" is the run's own checkout, the code under test, so it counts as main.
const onMain = (p, branches) => p.ref === "HEAD" || p.ref === branches[p.repo];
// A part as a reader says where it is from, like "aws-crypto-tools-rust branch k (08efcff)".
const whereText = p => `${p.repo.split("/")[1]} ${p.ref === "HEAD" ? "this run's checkout" : "branch " + p.ref} (${String(p.commit).slice(0, 7)})`;
// The words of the ⚠ for one language whose library or server is not on main, or "" when both are, or
// when a default branch is not read yet. built is builtFrom's entry for the language.
function offMainText(lang, built, branches) {
  const off = ["library", "server"].filter(k => built[k] && built[k].repo in branches && !onMain(built[k], branches));
  if (!off.length) return "";
  const [a, b] = off.map(k => built[k]);
  if (b && a.repo === b.repo && a.ref === b.ref && a.commit === b.commit) return `${lang}'s library and server are built from ${whereText(a)}, not main.`;
  return off.map((k, i) => `${i ? "its" : lang + "'s"} ${k} is built from ${whereText(built[k])}`).join(", and ") + ", not main.";
}

// ---------- duvet test annotations ----------
// A test cites the spec when a duvet test annotation sits in its method in the commons test source:
//   @KeyringTest(feature = "aws-kms", name = "the KMS client must be provided {0}")
//   void kmsClientMustBeProvided(Mpl mpl, MockKms mockKms) {
//       //= spec/framework/aws-kms/aws-kms-keyring.md#initialization
//       //= type=test
// javaTests reads each test method of one Java file, citesOf matches the run's cases to those methods by
// their display name, and readCitations reads the files from commons.

// The annotations that make a method a test.
const TEST_ANNOTATION = /^@(\w*Test|TestFactory|TestTemplate|Property)\b/;
// A line with its strings and its // comment taken out, so its braces can be counted.
const codeOf = line => line.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, "").replace(/\/\/.*$/, "");
const braces = line => { const s = codeOf(line); return (s.match(/{/g) || []).length - (s.match(/}/g) || []).length; };

// The test methods of one Java file: [{method, name, cites, quotes}]. name is the display name the
// annotations give (name = "..." or @DisplayName), or "" when they give none. cites are the spec sections
// of the duvet test annotations in the method's body, like
// "spec/framework/aws-kms/aws-kms-keyring.md#initialization". quotes maps each of those sections to the
// requirement text its annotation quotes on its //# lines, joined into one line.
function javaTests(text) {
  const lines = text.split("\n"), out = [];
  let annotations = [];
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (t.startsWith("@")) { annotations.push(t); continue; }
    if (!annotations.length) continue;
    if (!/^[\w<>\[\],.?\s]*\b(\w+)\s*\(/.test(t) || /^(return|new)\b/.test(t)) {
      // A class or a field ends what its annotations are about. Any other line goes on an annotation's
      // arguments, like the name of a test on the line after @ParameterizedTest(.
      if (/[{;]$/.test(t)) annotations = [];
      else if (t && !t.startsWith("//") && !t.startsWith("*") && !t.startsWith("/*")) annotations[annotations.length - 1] += " " + t;
      continue;
    }
    const list = annotations;
    annotations = [];
    if (!list.some(a => TEST_ANNOTATION.test(a))) continue;
    const all = list.join(" ");
    const method = t.match(/\b(\w+)\s*\(/)[1];
    const named = all.match(/\bname\s*=\s*"((?:[^"\\]|\\.)*)"/) || all.match(/@DisplayName\(\s*"((?:[^"\\]|\\.)*)"/);
    // The body runs from the method's first { to the } that closes it.
    // target is the section the annotation being read names; quoting is set once its type=test line
    // makes it a test annotation, so the //# lines after it are its quote.
    const cites = [], quotes = {};
    let depth = 0, opened = false, target = null, quoting = false;
    for (let j = i; j < lines.length; j++) {
      const s = lines[j].trim(), duvet = s.match(/^\/\/=\s*(\S.*)$/);
      if (duvet) {
        if (duvet[1] === "type=test") { if (target && !cites.includes(target)) cites.push(target); quoting = !!target; }
        else if (!duvet[1].startsWith("type=") && !duvet[1].startsWith("reason=")) { target = duvet[1]; quoting = false; }
      } else if (s.startsWith("//#")) {
        const text = s.slice(3).trim();
        if (quoting && text) quotes[target] = quotes[target] ? quotes[target] + " " + text : text;
      } else { target = null; quoting = false; }
      depth += braces(lines[j]);
      if (codeOf(lines[j]).includes("{")) opened = true;
      if (opened && depth <= 0) { i = j; break; }
    }
    out.push({ method, name: named ? named[1].replace(/\\(.)/g, "$1") : "", cites, quotes });
  }
  return out;
}

// How well one test method's display name fits a case's name n, the name with the servers taken off its
// end, as loader.js keys a case: the length of the method's fixed words, or -1 when it doesn't fit. A
// placeholder like {0} stands for any words, so "the KMS client must be provided {0}" fits "the KMS client
// must be provided". A method with no display name fits a name that starts with its method name.
function nameFit(t, n) {
  if (!t.name) return n === t.method || n.startsWith(t.method + "(") ? t.method.length : -1;
  const parts = t.name.trim().split(/\s*\{[^}]*\}\s*/);
  const re = new RegExp("^" + parts.map(p => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s\\S]*?") + "$");
  return re.test(n.trim()) ? parts.join("").length : -1;
}

// The spec sections each case cites: Map(case id -> [section]), for the cases whose test method has a
// duvet test annotation. classes maps a test class's name to javaTests of its file. Of the methods that
// fit a case's name, the one with the most fixed words is its method.
function citesOf(cases, classes) {
  const out = new Map();
  for (const c of cases) {
    const best = methodOf(c, classes);
    if (best && best.cites.length) out.set(c.id, best.cites);
  }
  return out;
}
// The requirement text each case's duvet test annotations quote: Map(case id -> {section: quote}), for
// the cases citesOf gives sections to whose annotations quote something.
function quotesOf(cases, classes) {
  const out = new Map();
  for (const c of cases) {
    const best = methodOf(c, classes);
    if (best && best.quotes && Object.keys(best.quotes).length) out.set(c.id, best.quotes);
  }
  return out;
}
// The test method of a case: of the methods of its class that fit its name, the one with the most fixed words.
function methodOf(c, classes) {
  let best = null, fit = -1;
  for (const t of classes[c.c] || []) { const k = nameFit(t, c.n); if (k > fit) { fit = k; best = t; } }
  return best;
}

// The commons commit a run's tests came from: the run's own commit when it ran in commons; for a run in a
// library's repository on a PR box value, the head of the commons PR its Test-Server-Override line names;
// else commons main.
async function commonsRef(run, source) {
  if (run.repo === C.COMMONS_REPO) return run.headSha;
  const pr = C.parsePR(source);
  if (!pr || pr.repo !== run.repo) return "main";
  const over = C.overridesOf((await ghJson(`repos/${pr.repo}/pulls/${pr.n}`)).body).find(p => p.repo === C.COMMONS_REPO);
  return over ? (await ghJson(`repos/${C.COMMONS_REPO}/pulls/${over.n}`)).head.sha : "main";
}

// The test methods of a library's test server tests at the commons commit a run's tests came from:
// {sha, classes}, where classes maps each test class's name to javaTests of its file. Cached by commit.
async function readCitations(lib, run, source) {
  const product = C.LIBRARY[lib].product, dir = `${product}/test-server/tests/src/test/java`;
  const ref = await commonsRef(run, source);
  const sha = /^[0-9a-f]{40}$/.test(ref) ? ref : (await ghJson(`repos/${C.COMMONS_REPO}/commits/${encodeURIComponent(ref)}`)).sha;
  const key = `tests-cite2:${product}:${sha}`;
  const hit = await cacheGet(key);
  if (hit) return hit;
  const tree = await ghJson(`repos/${C.COMMONS_REPO}/git/trees/${sha}:${dir}?recursive=1`);
  const classes = {};
  await Promise.all(tree.tree.filter(x => x.type === "blob" && x.path.endsWith(".java")).map(async x => {
    const tests = javaTests(await ghRaw(C.COMMONS_REPO, `${dir}/${x.path}`, sha));
    if (tests.length) classes[x.path.split("/").pop().replace(/\.java$/, "")] = tests;
  }));
  const value = { sha, classes };
  await cachePut(key, value);
  return value;
}

C.summaries.tests = {
  // Every caller of one (library, source) shares one read, and each caller's onUpdate hears of its parts.
  // A read that failed is forgotten once it ends, so the next call tries again.
  load(lib, source = "", onUpdate = () => {}) {
    const key = lib + "|" + source;
    let entry = loads.get(key);
    if (!entry) {
      const data = { lib, source, state: "load", step: "" };
      entry = { data, listeners: new Set() };
      const tell = () => entry.listeners.forEach(fn => fn(data));
      entry.promise = read(data, tell).then(d => {
        if (d.state === "err") loads.delete(key);
        tell();
        return d;
      });
      loads.set(key, entry);
    }
    entry.listeners.add(onUpdate);
    return entry.promise;
  },
  // The test server cell of one language: a server in the run gets its cell even when
  // IMPLEMENTATIONS does not list it; a language with code but no server in the run gets stripes.
  cells(data, lang) {
    const x = serversFor(data, lang);
    // When main's newest run failed, the cell is the last passing run's, and says so: its tooltip, and facts.newer
    // for Kiro's All checks, which says it once over the table.
    const newer = data && data.run && data.run.newer;
    if (x) { const c = casesCell(x, lang, data.lib);
      return { tests: newer ? { ...c, title: `${c.title}\n${data.run.note}`, facts: { ...c.facts, newer } } : c }; }
    if (!data || !C.implementationOf(data.lib, lang)) return { tests: { state: "empty" } };
    if (data.state === "load") return { tests: { state: "load", text: "", title: data.step || "loading" } };
    if (data.state === "err") return { tests: { state: "err", text: "couldn't read", title: data.error, error: data.error } };
    if (data.state === "none") return { tests: { state: "none", text: "", title: data.reason } };
    return { tests: { state: "none", text: "", title: "not in this run" } };
  },
  serversOf, serversFor, casesCell, NONE, featuresOf, caseCounts, featureTotals, bugSkips, builtFrom, onMain, whereText, offMainText,
  javaTests, nameFit, citesOf, quotesOf, commonsRef, readCitations,
};
})();
