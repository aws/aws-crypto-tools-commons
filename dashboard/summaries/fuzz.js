// dashboard/summaries/fuzz.js: the random cases in each library's <product>-test-server-fuzz-reports artifacts.
// Load it after ../test-servers/loader.js and ../checks.js.
(() => {
"use strict";

const FUZZ_WORKFLOW = "test-server-fuzz.yml";
// Fuzz puts the example's number and seed in each random example's name, as in "fuzz 12 seed=42: empty ARN part 3".
const MARK = /\bfuzz (\d+) seed=(-?\d+):/;

// ---------- parsing ----------
// One random testcase from JUnit XML, or null for a testcase that is not a random example.
function fuzzCase(attrs, body) {
  const name = attr(attrs, "name"), mark = name && name.match(MARK);
  if (!mark) return null;
  const t = name.match(TARGETS);
  const sk = body && body.match(/<skipped\b([^>]*)/), fl = body && body.match(/<(failure|error)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/);
  // A failure without a message attribute has its text, usually a stack trace, as the element body.
  const msg = sk ? attr(sk[1], "message") || "" : fl ? attr(fl[2], "message") || unxml(fl[3] || "").trim() : "";
  return { cls:attr(attrs, "classname"), name, method:name.slice(0, mark.index).trim(),
    labels:t ? [t[1], t[2]].filter(Boolean) : [], st:sk ? "skip" : fl ? "fail" : "pass", msg:msg.slice(0, 1500) };
}

// A fuzz report zip -> { log: the fuzz-log.jsonl lines, or null when the zip has none; cases: random testcases }.
async function parseFuzzZip(zip, entries) {
  const logEntry = entries.find(e => /test-results\/fuzz-log\.jsonl$/.test(e.name));
  const log = logEntry ? (await zipText(zip, logEntry)).split("\n").filter(Boolean).map(line => JSON.parse(line)) : null;
  const cases = [];
  for (const e of entries.filter(e => /test-results\/.*TEST-[^/]*\.xml$/.test(e.name)))
    await scanTestcases(entryStream(zip, e), (attrs, body) => { const c = fuzzCase(attrs, body); if (c) cases.push(c); });
  return { log, cases };
}

// The character after the example's name must not be a letter or digit,
// so "empty ARN part 3" does not match a testcase for "empty ARN part 31".
function namesExample(testName, exampleName) {
  const i = testName.indexOf(exampleName);
  return i >= 0 && !/\w/.test(testName[i + exampleName.length] || "");
}

// Every parsed zip of one library, newest first -> one entry per (list, index), each with the testcases that ran it.
// A test class can log the same list more than once, and several test classes can use one list.
// A testcase that a newer zip already has is a rerun, so it counts once.
function combine(label, parts) {
  const byKey = new Map();
  const logged = parts.some(p => p.log);
  for (const d of parts.flatMap(p => p.log || [])) {
    const k = d.list + "\u0000" + d.index;
    let e = byKey.get(k);
    // The seed is a Java long, which a JSON number can't hold exactly in JavaScript, so it is read from the name.
    if (!e) byKey.set(k, e = { lib:label, family:d.family || "(unknown)", list:d.list, index:d.index, what:d.what, name:d.name,
      seed:(d.name.match(MARK) || [])[2] ?? String(d.seed), length:d.length, value:d.value, tests:new Set(), cases:[] });
    if (d.test) e.tests.add(d.test);
  }
  const lookup = new Map();
  for (const e of byKey.values()) for (const t of e.tests) {
    const k = t + "\u0000" + `fuzz ${e.index} seed=${e.seed}:`;
    (lookup.get(k) || lookup.set(k, []).get(k)).push(e);
  }
  const cases = [];
  let before = new Set();
  for (const p of parts) {
    const now = new Set();
    for (const c of p.cases) {
      const id = c.cls + "\u0000" + c.name;
      if (before.has(id)) continue;
      now.add(id);
      cases.push(c);
    }
    before = new Set([...before, ...now]);
  }
  for (const c of cases) {
    const hits = (lookup.get(c.cls + "\u0000" + c.name.match(MARK)[0]) || []).filter(e => namesExample(c.name, e.name));
    hits.forEach(e => e.cases.push(c));
  }
  const entries = [...byKey.values()].map(e => ({ ...e, tests:[...e.tests].sort() }));
  const langs = sortLangs(new Set(cases.flatMap(c => c.labels.map(langOf))));
  return { lib:label, logged, entries, cases, langs };
}

// ---------- counting ----------
const servedBy = (c, lang) => c.labels.some(l => langOf(l) === lang);
// [passed, failed, skipped] over cases, or over the cases one server took part in.
function tally(cases, lang) {
  const t = [0, 0, 0];
  for (const c of cases) if (!lang || servedBy(c, lang)) t[c.st === "pass" ? 0 : c.st === "fail" ? 1 : 2]++;
  return t;
}

// ---------- finding the runs ----------
// Every page of a GitHub list; key names the array in each response.
async function ghAll(path, key) {
  const out = [];
  for (let page = 1; ; page++) {
    const items = (await ghJson(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`))[key];
    out.push(...items);
    if (items.length < 100) return out;
  }
}

// Newest first. A repository without the fuzz workflow answers 404, which means it has no fuzz runs.
async function fuzzRuns(repo, query) {
  try { return (await ghJson(`repos/${repo}/actions/workflows/${FUZZ_WORKFLOW}/runs?${query}&per_page=30`)).workflow_runs; }
  catch (err) { if (Checks.notFound(err)) return []; throw err; }
}

// Turns a PR box value that is not a pull request into a fuzz run:
//   empty -> commons main
//   a run -> that run if it is a fuzz run, else the fuzz run on its commit
//   a commit SHA or a branch name (commons)
// The newest finished run wins. A run still going is shown only when none has finished.
async function resolveFuzzRun(text) {
  text = text.trim();
  let m, repo = COMMONS, sha = null, branch = text ? null : "main";
  if ((m = text.match(/github\.com\/([^/]+\/[^/]+)\/actions\/runs\/(\d+)/)) || /^\d+$/.test(text)) {
    repo = m ? m[1] : COMMONS;
    const run = await ghJson(`repos/${repo}/actions/runs/${m ? m[2] : text}`);
    if ((run.path || "").includes(FUZZ_WORKFLOW)) return { ...runInfo(repo, run), going:run.status !== "completed" };
    sha = run.head_sha;
  } else if (/^[0-9a-f]{7,40}$/i.test(text)) {
    sha = text.length === 40 ? text : (await ghJson(`repos/${repo}/commits/${text}`)).sha;
  } else if (text) {
    branch = text;
  }
  const onSha = sha ? await fuzzRuns(repo, "head_sha=" + sha) : [];
  const runs = onSha.length ? onSha : branch ? await fuzzRuns(repo, "branch=" + encodeURIComponent(branch)) : [];
  if (!runs.length) return null;
  const run = runs.find(r => r.status === "completed") || runs[0];
  const info = { ...runInfo(repo, run), going:run.status !== "completed" };
  if (sha && !onSha.length) info.note = `older commit: ${sha.slice(0, 7)} has no fuzz run yet`;
  else if (runs[0] !== run) info.note = "a newer fuzz run is still going";
  return info;
}

// Where one PR box value's fuzz reports are, shared by every library:
//   {repo, arts, going, run}     run is the fuzz run (main, a run, a commit, a branch), or null for a PR
//   {repo, arts, running, pr}    pr is {repo, n, sha, url}: every run on the PR's head commit, from any workflow
//   null                         no fuzz run
// arts are the artifacts, each with its run's id as run; going says a run that may upload more is still going.
// running is the workflow paths of the PR's runs that are still going.
const places = new Map();
function placeOf(source) {
  if (places.has(source)) return places.get(source);
  const found = (async () => {
    const want = Checks.parsePR(source);
    if (want) {
      const [{ pr }] = await Checks.prsFor(source);
      const sha = pr.head.sha;
      const [arts, runs] = await Promise.all([Checks.artifactsOnCommit(want.repo, sha), Checks.runsOnCommit(want.repo, sha)]);
      return { repo:want.repo, arts, running:runs.filter(r => r.status !== "completed").map(r => r.path),
        pr:{ repo:want.repo, n:want.n, sha, url:pr.html_url } };
    }
    const run = await resolveFuzzRun(source);
    if (!run) return null;
    const arts = (await ghAll(`repos/${run.repo}/actions/runs/${run.databaseId}/artifacts`, "artifacts")).map(a => ({ ...a, run:run.databaseId }));
    return { repo:run.repo, arts, going:run.going, run };
  })();
  places.set(source, found);
  // A failed lookup is tried again on the next load.
  found.catch(() => places.delete(source));
  return found;
}

// The workflow that uploaded the repository's newest artifact of one name, as its path, or null.
const uploaders = new Map();
function uploaderOf(repo, name) {
  const key = repo + "|" + name;
  if (!uploaders.has(key)) uploaders.set(key, (async () => {
    const [art] = (await ghJson(`repos/${repo}/actions/artifacts?name=${encodeURIComponent(name)}&per_page=1`)).artifacts;
    return art ? (await ghJson(`repos/${repo}/actions/runs/${art.workflow_run.id}`)).path : null;
  })());
  return uploaders.get(key);
}

// Whether a run still going at the place may upload this artifact. On a PR, other workflows can run for
// a long time, like the customer code search, so only a run of the workflow that uploaded it last counts.
async function mayUpload(place, name) {
  if (!place.pr) return place.going;
  if (!place.running.length) return false;
  return place.running.includes(await uploaderOf(place.repo, name));
}

// ---------- the summary ----------
// data: {lib, phase, step, error, reason, place, fuzz}
//   phase   "loading", "running" (no report yet, a run is still going), "none" (no report: reason says why),
//           "error" (error says why) or "done"
//   step    what loading is doing now
//   place   placeOf(source) once it is known
//   fuzz    when done: {lib, logged, entries, cases, langs} from combine
//   run, commit   when done: the run that uploaded the reports, {url, at, name}, and the commit it ran, {repo, sha}
// S3EC has no test server, so its data is {lib, phase:"none", reason:"no test server"} at once.
const loads = new Map();
function load(lib, source = "", onUpdate = () => {}) {
  const key = lib + "|" + source;
  if (loads.has(key)) return loads.get(key);
  const product = Checks.LIBRARY[lib] && Checks.LIBRARY[lib].product;
  const data = { lib, phase:"loading", step:"finding the fuzz run…", error:null, reason:"", place:null, fuzz:null };
  const done = (async () => {
    if (!product) { data.phase = "none"; data.reason = "no test server"; onUpdate(data); return data; }
    try {
      const place = data.place = await placeOf(source);
      const name = `${product}-test-server-fuzz-reports`;
      const mine = place ? place.arts.filter(a => a.name === name) : [];
      const live = mine.filter(a => !a.expired);
      if (!live.length) {
        data.phase = place && await mayUpload(place, name) ? "running" : "none";
        data.reason = !place ? "no fuzz run yet" : mine.length ? "fuzz artifact expired" : `no ${name}`;
      } else {
        // A run can upload several artifacts under one name, one per job, and all of them are its results.
        // On a PR, the newest run that uploaded any is the one read.
        const run = Math.max(...live.map(a => a.run));
        const arts = live.filter(a => a.run === run).sort((a, b) => b.created_at.localeCompare(a.created_at));
        data.run = { url:place.run ? place.run.url : `https://github.com/${place.repo}/actions/runs/${run}`,
          at:place.run ? place.run.createdAt : arts[arts.length - 1].created_at, name:"fuzz run" };
        data.commit = { repo:place.repo, sha:place.run ? place.run.headSha : place.pr.sha };
        data.step = "listing the run's artifacts…";
        onUpdate(data);
        const note = msg => { data.step = msg; onUpdate(data); };
        const parts = await Promise.all(arts.map(art => cachedArtifact(place.repo, art, note, parseFuzzZip, "fuzz1")));
        data.fuzz = combine(lib, parts);
        data.phase = "done";
      }
    } catch (err) {
      data.phase = "error"; data.error = err.message || String(err);
    }
    onUpdate(data);
    return data;
  })();
  loads.set(key, done);
  // A failed load is tried again on the next call.
  done.then(d => { if (d.phase === "error") loads.delete(key); });
  return done;
}

// A skip that a known bug caused starts with the bug's id, as in
// "KNOWN BUG aws-kms-keyring-skips-alias-arn-provider-info — declared for rust-v1".
const KNOWN_BUG = /^KNOWN BUG (\S+?)(?::|\s|$)/;
// The id of the known bug that skipped a case, or null.
const bugOf = c => (c.st === "skip" && (c.msg.match(KNOWN_BUG) || [])[1]) || null;

// Why a skipped case didn't run, from its skip message: {kind, why}. kind is "bug" for a known bug,
// "unsupported" when a server in the pair doesn't support a feature the case needs (the feature gate), or
// "other". why says it in words, like "rust doesn't support multi" or "the python encryptor doesn't allow
// frame length 84". null for a case that ran.
function skipOf(c) {
  if (c.st !== "skip") return null;
  const bug = bugOf(c);
  if (bug) return { kind:"bug", why:`known bug ${bug}` };
  let m = c.msg.match(/^(?:feature|padding)-gated skip: (.*?) unsupported by \[([^\]]*)\]/);
  if (m) {
    const what = [...m[1].matchAll(/[\w]+=([^\s,\]]+)/g)].map(x => x[1]).join(", ") || m[1];
    return { kind:"unsupported", why:`${m[2].split(/,\s*/).map(langOf).sort().join(" and ")} ${m[2].includes(",") ? "don't" : "doesn't"} support ${what}` };
  }
  // A server that turns a value down before the case can test it, like a frame length it doesn't allow.
  m = c.msg.match(/^(encryptor|decryptor) restricts (.*?) \(([a-z][a-z-]*?-v\d+)\)/);
  if (m) return { kind:"other", why:`the ${langOf(m[3])} ${m[1]} doesn't allow this ${m[2].replace(/\s*-?\d+$/, "")}` };
  return { kind:"other", why:c.msg.replace(/^Assumption failed: /, "").split("\n")[0].slice(0, 200) || "skipped with no message" };
}

// What the cases one server took part in add up to: [passed, failed, skipped], the skips a known bug
// caused, the skips for a feature a server doesn't support, and the distinct ids of those known bugs. A
// skipped pair counts for both of its servers.
// A run's cases don't change once read, and the page draws each cell again many times while it loads, so
// each server's counts over one list of cases are worked out once.
const counted = new WeakMap();
function countsOf(cases, lang) {
  if (!counted.has(cases)) counted.set(cases, new Map());
  const by = counted.get(cases);
  if (!by.has(lang)) by.set(lang, countOf(cases, lang));
  return by.get(lang);
}
function countOf(cases, lang) {
  const mine = cases.filter(c => servedBy(c, lang)), ids = new Set();
  let bugRuns = 0, unsupported = 0;
  for (const c of mine) {
    const s = skipOf(c);
    if (s && s.kind === "bug") { ids.add(bugOf(c)); bugRuns++; }
    if (s && s.kind === "unsupported") unsupported++;
  }
  return { t: tally(mine), bugRuns, unsupported, bugs: [...ids].sort() };
}

// Why the cases one server took part in were skipped, grouped by reason, most first: [{kind, why, n}].
function skipsOf(cases, lang) {
  const groups = new Map();
  for (const c of cases) {
    if (!servedBy(c, lang)) continue;
    const s = skipOf(c);
    if (!s) continue;
    const why = s.why, k = s.kind + "|" + why;
    if (!groups.has(k)) groups.set(k, { kind:s.kind, why, n:0 });
    groups.get(k).n++;
  }
  return [...groups.values()].sort((a, b) => b.n - a.n);
}

// The cell for the cases one server took part in, with the same lines as the test servers cell
// (summaries/tests.js casesCell). where names the cell in its tooltip, like "rust in MPL".
function casesCell(cases, lang, where) {
  const { t: [p, f, k], bugRuns, unsupported, bugs } = countsOf(cases, lang);
  const title = `${where}\n${Checks.countsText([[p, "passed"], [f, "failed"], [bugRuns, "skipped for a known bug"],
    [unsupported, "not supported"], [k - bugRuns - unsupported, "skipped for another reason"]])}` + (bugs.length ? `\nKnown bugs: ${bugs.join(", ")}` : "");
  // A cell with known bugs says how many skipped its cases.
  const sub = bugs.length ? { sub: Checks.plural(bugs.length, "known bug") } : {};
  const facts = { passed: p, failed: f, bugSkips: bugRuns, bugs, unsupported, other: k - bugRuns - unsupported };
  if (!p && !f) return { state:"zero", text:"none ran", title, facts };
  if (f) return Checks.subKind(Checks.valued({ state:"fail", text:`${Checks.fmt(f)} failed`, ...sub, title, facts }, f, "failed"), "known bugs");
  if (bugs.length) return Checks.subKind(Checks.valued({ state:"warn", text:`${Checks.fmt(p)} passed`, ...sub, title, facts }, p, "passed"), "known bugs");
  return Checks.valued({ state:"pass", text:`${Checks.fmt(p)} passed`, ...sub, title, facts }, p, "passed");
}

// The fuzz cases one server took part in, as a grid cell.
function fuzzCell(data, lang) {
  const impl = data && Checks.implementationOf(data.lib, lang);
  const ran = data && data.fuzz && data.fuzz.langs.includes(lang);
  if (data && !impl && !ran) return { state:"empty" };
  if (!data || data.phase === "loading") return { state:"load", text:"" };
  // Fuzzing runs on the test servers, so a library without one has fuzz to set up too.
  if (data.reason === "no test server") return { state:"none", text:"", title:"not set up: no test server" };
  if (data.phase === "running") return { state:"ci", text:"", title:"The CI run that uploads fuzz results is still going." };
  if (data.phase === "error") return { state:"err", text:"couldn't read", title:data.error, error:data.error };
  if (data.phase !== "done") return { state:"none", text:"", title:data.reason || "not set up" };
  if (!data.fuzz.logged && !data.fuzz.cases.length) return { state:"none", text:"", title:"fuzzing was off" };
  if (!ran) return { state:"none", text:"", title:"not set up" };
  return casesCell(data.fuzz.cases, lang, `${lang} in ${data.lib}`);
}

const cells = (data, lang) => ({ fuzz:fuzzCell(data, lang) });

// The families of values a library's run logged, by name.
const familiesOf = data => data && data.fuzz ? [...new Set(data.fuzz.entries.map(e => e.family))].sort() : [];
// The cases that ran a value of entries, each once.
const casesOf = entries => [...new Set(entries.flatMap(e => e.cases))];
// One family's row of the grid, for one language: the same cell as the Fuzz row, over the cases that ran
// the family's values. Until the Fuzz row's cell says what ran, the family's cell says what it says.
function familyCell(data, family, lang) {
  const whole = fuzzCell(data, lang);
  if (!["pass", "fail", "warn", "zero"].includes(whole.state)) return whole;
  return casesCell(casesOf(data.fuzz.entries.filter(e => e.family === family)), lang, `${lang} in ${data.lib}, ${family}`);
}

const summary = { load, cells, familyCell, familiesOf, casesOf, casesCell, countsOf, skipOf, skipsOf, bugOf, tally, servedBy, combine, fuzzCase, FUZZ_WORKFLOW, MARK };
if (typeof module !== "undefined") module.exports = summary;
else Checks.summaries.fuzz = summary;
})();
