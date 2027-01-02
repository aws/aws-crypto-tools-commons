// Fetches everything the dashboard shows straight from GitHub, in the browser.
//
// Declarations: commons main has each product's feature catalog and server
// list; each server's feature-config.json is read from the repo and ref the
// server list names, so the page shows what CI would load.
//
// Results: the newest successful <product>-test-server.yml run on commons
// main. Its report artifact is a zip; only the JUnit TEST-*.xml entries are
// inflated and scanned. Parsed results are cached in IndexedDB by run id, so a
// reload only refetches when a newer green run exists.

const COMMONS = "aws/aws-crypto-tools-commons";
// A library's test server folder in commons: Checks.LIBRARY's product, which Checks.productsReady finds for a library
// the list doesn't name. PRODUCTS is for a page that loads without checks.js.
const PRODUCTS = { "ESDK":"esdk", "MPL":"mpl", "DB-ESDK":"dbesdk", "Primitives":"primitives" };
const productOf = label => ((typeof window !== "undefined" && window.Checks && window.Checks.LIBRARY[label]) || {}).product || PRODUCTS[label];

// ---------- GitHub ----------
const token = () => localStorage.getItem("github-dashboard-token") || "";

// GitHub allows 5,000 calls an hour per user, and one page can make hundreds. So gh keeps each answer in
// IndexedDB with its ETag, and asks again with If-None-Match. When nothing changed, GitHub answers 304 Not
// Modified, which doesn't count against the limit, and gh returns the kept answer.
// An answer about one commit, like a file at a commit SHA, never changes, so gh doesn't ask again.
// An artifact's zip is left out: cachedArtifact keeps what is read from it.
const AT_COMMIT = /[?&]ref=[0-9a-f]{40}(&|$)|\/git\/trees\/[0-9a-f]{40}|\/commits\/[0-9a-f]{40}$/;
// GitHub's refusal as an Error. A used-up rate limit says so and carries resetAt, when it resets, in ms.
async function ghError(res, path) {
  // On a page, checks.js's readError says why in plain words.
  if (typeof window !== "undefined" && window.Checks && window.Checks.readError) return window.Checks.readError(res, path);
  const head = name => res.headers && res.headers.get ? res.headers.get(name) : null;
  if ((res.status === 403 || res.status === 429) && head("x-ratelimit-remaining") === "0")
    return Object.assign(new Error(`GitHub's rate limit ran out (GitHub ${res.status} for ${path})`), { status: res.status, rate: true, resetAt: +(head("x-ratelimit-reset") || 0) * 1000 });
  return Object.assign(new Error(`GitHub ${res.status} for ${path}: ${(await res.text()).slice(0, 200)}`), { status: res.status });
}
async function gh(path, accept = "application/vnd.github+json") {
  const key = `gh1:${accept} ${path}`, zip = /\/zip$/.test(path);
  const kept = zip ? undefined : await cacheGet(key).catch(() => undefined);
  const again = () => new Response(kept.body, { status: 200, headers: { "content-type": kept.type } });
  if (kept && AT_COMMIT.test(path)) return again();
  const headers = { Accept: accept, Authorization: "Bearer " + token() };
  if (kept && kept.etag) headers["If-None-Match"] = kept.etag;
  let res;
  try { res = await fetch("https://api.github.com/" + path, { headers }); }
  catch (e) { throw typeof window !== "undefined" && window.Checks && window.Checks.networkError ? window.Checks.networkError(e) : e; }
  if (res.status === 304 && kept) return again();
  if (!res.ok) throw await ghError(res, path);
  const etag = res.headers && res.headers.get("etag");
  if (!zip && res.clone && (etag || AT_COMMIT.test(path))) {
    const body = await res.clone().text();
    cachePut(key, { etag, body, type: res.headers.get("content-type") || "" }).catch(() => {});
  }
  return res;
}
const ghJson = async path => (await gh(path)).json();
const ghRaw = async (repo, path, ref) =>
  (await gh(`repos/${repo}/contents/${path}?ref=${encodeURIComponent(ref)}`, "application/vnd.github.raw")).text();
const repoSlug = url => url.match(/github\.com[:/](.+?)(?:\.git)?$/)[1];

async function fetchDeclarations(product, run) {
  const commonsRef = run.repo === COMMONS ? run.headSha : "main";
  const [catalog, servers] = await Promise.all([
    ghRaw(COMMONS, `${product}/test-server/config/feature-set.json`, commonsRef).then(JSON.parse),
    ghRaw(COMMONS, `${product}/test-server/config/server-config.json`, commonsRef).then(JSON.parse),
  ]);
  // A server of a language Checks doesn't name yet is that library's code too, under its raw name.
  const C = typeof window !== "undefined" ? window.Checks : null, lib = C && C.LIBRARIES.find(l => l.product === product);
  if (lib) C.discoverLanguages(lib.name, servers.entries);
  const bugList = await ghRaw(COMMONS, `${product}/test-server/config/bug-list.json`, commonsRef)
    .then(JSON.parse).catch(() => ({ bugs:{} }));
  const entries = await Promise.all(servers.entries.map(async e => {
    const repo = repoSlug(e.serverLocation.url);
    const ref = repo === run.repo ? run.headSha : e.serverLocation.ref;
    const path = `${e.configPath}/feature-config.json`, bugPath = `${e.configPath}/bug-config.json`;
    const s = { language:e.language, repo, ref, path, bugPath, supported:[], unsupported:[],
      paddings:null, bugs:[], error:null };
    try {
      const cfg = JSON.parse(await ghRaw(repo, path, ref));
      s.supported = cfg.supportedFeatures || [];
      s.unsupported = cfg.unsupportedFeatures || [];
      s.paddings = cfg.rawRsaPaddingSchemes || null;
    } catch (err) { s.error = String(err.message || err); }
    // No bug-config.json means the server declares no known bugs.
    s.bugs = await ghRaw(repo, bugPath, ref).then(JSON.parse).catch(() => []);
    return s;
  }));
  return { catalog:catalog.features, bugCatalog:bugList.bugs || {}, servers:entries };
}

const runInfo = (repo, run) => ({ repo, databaseId:run.id, headSha:run.head_sha, createdAt:run.created_at,
  url:run.html_url, branch:run.head_branch, conclusion:run.conclusion || run.status, name:run.name });

// The newest passing run on main. When a newer run on main failed, the run
// carries a note saying so, because the page is then showing older results.
async function latestGreenRun(product) {
  const runs = `repos/${COMMONS}/actions/workflows/${product}-test-server.yml/runs?branch=main&per_page=1`;
  const [green, newest] = await Promise.all([ghJson(runs + "&status=success"), ghJson(runs + "&status=completed")]);
  const run = green.workflow_runs[0] && runInfo(COMMONS, green.workflow_runs[0]);
  const last = newest.workflow_runs[0];
  if (run && last && last.id !== run.databaseId) {
    run.note = `newest main run: ${last.conclusion} (${last.head_sha.slice(0, 7)}), so this is the last passing one`;
    run.newer = { url: last.html_url, conclusion: last.conclusion, sha: last.head_sha.slice(0, 7) };
  }
  return run;
}

// The PR / commit box is shared by every test server page in this browser
// tab. The URL's ?run= wins; else the last value typed on any of the pages.
const SOURCE_KEY = "testServerSource";
function readSource() {
  const q = new URLSearchParams(location.search).get("run");
  return q !== null ? q : sessionStorage.getItem(SOURCE_KEY) || "";
}
function writeSource(value) {
  value ? sessionStorage.setItem(SOURCE_KEY, value) : sessionStorage.removeItem(SOURCE_KEY);
  const q = new URLSearchParams(location.search);
  value ? q.set("run", value) : q.delete("run");
  history.replaceState(null, "", "?" + q);
}

// Every page lists servers in the same order.
const sortLangs = langs => [...langs].sort();

const ago = iso => {
  const min = (Date.now() - Date.parse(iso)) / 6e4;
  return min < 60 ? `${Math.max(1, Math.round(min))} min ago` : min < 2880 ? `${Math.round(min / 60)} h ago` : `${Math.round(min / 1440)} days ago`;
};
const escHtml = s => String(s).replace(/[&<>"']/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[c]);

// A run in plain words, for a tooltip: where, what commit, how it ended, and its note.
const runTitle = r => `${r.repo.split("/")[1]}@${r.branch || ""} · ${r.headSha.slice(0, 7)} · ${r.conclusion}${r.note ? " · " + r.note : ""}`;

// One line naming the run a page shows: where, what commit, how it ended, when.
function runLine(r) {
  const ended = r.conclusion === "success" ? "passed" : `<b class="warn">${escHtml(r.conclusion)}</b>`;
  return `<a href="${r.url}" target="_blank" title="${escHtml(r.name || "run")} ${r.databaseId}">${escHtml(r.repo.split("/")[1])}@${escHtml(r.branch || "")} · ${r.headSha.slice(0, 7)}</a>`
    + ` · ${ended} · <span title="${r.createdAt.replace("T", " ").slice(0, 16)} UTC">${ago(r.createdAt)}</span>`
    + (r.note ? ` · <b class="warn">${escHtml(r.note)}</b>` : "");
}

// A run can upload one report artifact per job under the same name: the Rust
// repository runs the ESDK test server once with focus rust and once with
// focus rust-cpp. Every one of them is part of the run's results.
// The repository's newest 100 artifacts of the name say which runs uploaded it, read once for every run.
// When those 100 aren't all there are, a run they leave out reads its own list.
const namedLists = new Map();
const artifactsNamed = (repo, name) => {
  const k = repo + " " + name;
  if (!namedLists.has(k)) {
    const read = ghJson(`repos/${repo}/actions/artifacts?name=${encodeURIComponent(name)}&per_page=100`).then(j => j.artifacts);
    namedLists.set(k, read);
    read.catch(() => namedLists.delete(k));
  }
  return namedLists.get(k);
};
async function reportArtifacts(repo, runId, product) {
  const name = `${product}-test-server-reports`;
  const all = await artifactsNamed(repo, name).catch(() => null);
  let arts = all && all.filter(a => a.workflow_run && a.workflow_run.id === runId);
  if (!arts || (!arts.length && all.length >= 100)) arts = (await ghJson(`repos/${repo}/actions/runs/${runId}/artifacts?per_page=100`)).artifacts;
  return arts.filter(a => a.name === name && !a.expired).sort((a, b) => b.created_at.localeCompare(a.created_at));
}
const reportArtifact = async (repo, runId, product) => (await reportArtifacts(repo, runId, product))[0];

// Turns what the user typed into the newest finished run (passed or failed)
// that uploaded this product's reports:
//   a pull request: https://github.com/<owner>/<repo>/pull/<n>, <owner>/<repo>#<n>, or #<n> (commons)
//     -> its head commit; if nothing has finished there yet, the newest on its branch
//   a run: https://github.com/<owner>/<repo>/actions/runs/<id>, or <id> (commons)
//     -> that run if it is this product's; otherwise this product's run on the same commit
//   a commit SHA or a branch name (commons)
// How a finished run that wrote no reports ended, in words, by its conclusion.
const ENDED = { startup_failure: "failed to start", failure: "failed before it wrote its reports", cancelled: "was cancelled",
  timed_out: "timed out", action_required: "is waiting for a maintainer to approve it", skipped: "was skipped" };

// Each product's TestServer is its own workflow run, so one PR or commit gives
// every product its own run. A run is this product's when its workflow file is <product>-test-server*.yml
// or its name is "<product> TestServer". In a language's repository, it is also the workflow that its
// implementations name in Checks' testServerRun, like rust's ci.yml. Mutation, fuzz and duvet runs, and other
// products' runs, are not.
const testServerRuns = (product, repo) => ((window.Checks || {}).IMPLEMENTATIONS || [])
  .filter(i => i.testServerRun && i.repo === repo && (window.Checks.LIBRARY[i.lib] || {}).product === product).map(i => i.testServerRun);
const ownRun = (product, run, repo = "") => new RegExp(`(^|/)${product}-test-server[\\w-]*\\.ya?ml$`).test(run.path || "")
  || (run.name || "").toLowerCase().replace(/[^a-z]/g, "") === `${product}testserver`
  || testServerRuns(product, repo).some(f => String(run.path || "").split("/").pop() === f);

async function resolveRun(product, text) {
  text = text.trim();
  let m, repo = COMMONS, sha = null, branch = null;
  if ((m = text.match(/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)/) || text.match(/^(?:([\w.-]+\/[\w.-]+))?#(\d+)$/))) {
    repo = m[1] || COMMONS;
    const pr = await ghJson(`repos/${repo}/pulls/${m[2]}`);
    sha = pr.head.sha; branch = pr.head.ref;
  } else if ((m = text.match(/github\.com\/([^/]+\/[^/]+)\/actions\/runs\/(\d+)/)) || /^\d+$/.test(text)) {
    repo = m ? m[1] : COMMONS;
    const run = await ghJson(`repos/${repo}/actions/runs/${m ? m[2] : text}`);
    if (await reportArtifact(repo, run.id, product)) return runInfo(repo, run);
    sha = run.head_sha;
  } else if (/^[0-9a-f]{7,40}$/i.test(text)) {
    sha = text.length === 40 ? text : (await ghJson(`repos/${repo}/commits/${text}`)).sha;
  } else {
    branch = text;
  }
  // The finished test server runs that wrote no reports, newest first, so the error can say how the newest ended.
  const empty = [];
  const newest = async query => {
    const runs = (await ghJson(`repos/${repo}/actions/runs?${query}&status=completed&per_page=50`)).workflow_runs;
    for (const run of runs) {
      if (await reportArtifact(repo, run.id, product)) return runInfo(repo, run);
      if (ownRun(product, run, repo)) empty.push(run);
    }
    return null;
  };
  const found = (sha && await newest("head_sha=" + sha)) || (branch && await newest("branch=" + encodeURIComponent(branch)));
  if (!found) {
    const last = empty[0];
    const e = new Error(last ? `the test server run for "${text}" in ${repo} ${ENDED[last.conclusion] || `ended as ${last.conclusion}`}, so it wrote no ${product}-test-server-reports`
      : `no finished run with ${product}-test-server-reports for "${text}" in ${repo}`);
    // none says that no run wrote reports, which is not a read that failed; ended says how the newest test server run ended.
    Object.assign(e, { none: true, ended: last ? { conclusion: last.conclusion, words: ENDED[last.conclusion] || `ended as ${last.conclusion}`, url: last.html_url } : null });
    throw e;
  }
  // When the shown run is from an older commit on the branch, say why in plain words: CI is still running
  // on the latest commit, or it has no test server run.
  if (sha && found.headSha !== sha) {
    const going = (await ghJson(`repos/${repo}/actions/runs?head_sha=${sha}&per_page=50`)).workflow_runs
      .some(r => r.status !== "completed");
    found.note = going ? "CI is still running on the latest commit" : "the latest commit has no test server run";
  }
  return found;
}

// ---------- cache ----------
// The database is opened once a page: gh reads it before every call to GitHub.
let dbOnce = null;
function idb() {
  return dbOnce ||= new Promise((ok, bad) => {
    const req = indexedDB.open("test-server-dashboard", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("results");
    req.onsuccess = () => ok(req.result);
    req.onerror = () => bad(req.error);
  });
}
async function cacheGet(key) {
  const db = await idb();
  return new Promise(ok => { const q = db.transaction("results").objectStore("results").get(key); q.onsuccess = () => ok(q.result); q.onerror = () => ok(undefined); });
}
async function cachePut(key, value) {
  const db = await idb();
  return new Promise(ok => { const t = db.transaction("results", "readwrite"); t.objectStore("results").put(value, key); t.oncomplete = ok; t.onerror = ok; });
}

// ---------- zip ----------
// Reads the central directory, then inflates the wanted entries one at a time
// as text streams. Report zips are far below 4 GB, so zip64 is not handled.
function zipEntries(buf) {
  const v = new DataView(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--)
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("not a zip file");
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const dec = new TextDecoder(), out = [];
  for (let i = 0; i < count; i++) {
    const method = v.getUint16(p + 10, true), csize = v.getUint32(p + 20, true);
    const nlen = v.getUint16(p + 28, true), xlen = v.getUint16(p + 30, true), clen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nlen));
    out.push({ name, method, csize, local });
    p += 46 + nlen + xlen + clen;
  }
  return out;
}
function entryStream(buf, e) {
  const v = new DataView(buf);
  const start = e.local + 30 + v.getUint16(e.local + 26, true) + v.getUint16(e.local + 28, true);
  let s = new Blob([new Uint8Array(buf, start, e.csize)]).stream();
  if (e.method === 8) s = s.pipeThrough(new DecompressionStream("deflate-raw"));
  else if (e.method !== 0) throw new Error(`zip method ${e.method} not supported for ${e.name}`);
  return s.pipeThrough(new TextDecoderStream());
}

// ---------- JUnit ----------
// One target label ("rust-v1") or a pair ("java-v3->rust-v1") ends each name.
// Decrypt-side tests against a reference encryptor prefix the pair with "ref:".
const TARGETS = /\s+(?:ref:)?([a-z][a-z-]*?-v\d+)(?:->([a-z][a-z-]*?-v\d+))?$/;
const LABEL = /[a-z][a-z-]*?-v\d+/g;
const FEATURE = /feature=([^\s,\]]+)/g;
const TESTCASE = /<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g;
const unxml = s => s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_, e) =>
  ({ lt:"<", gt:">", amp:"&", quot:'"', apos:"'" })[e] ?? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : +e.slice(1)));
const attr = (s, n) => { const m = s.match(new RegExp(`\\b${n}="([^"]*)"`)); return m ? unxml(m[1]) : null; };
const langOf = l => l.replace(/-v\d+$/, "");
const featuresIn = msg => [...msg.split("unsupported by")[0].matchAll(FEATURE)].map(m => m[1]);

function reasonOf(msg) {
  if (msg.startsWith("feature-gated skip")) return "feature-gated: " + featuresIn(msg).join(", ");
  const bug = msg.match(/^KNOWN BUG (\S+?)(?::|\s|$)/);
  if (bug) return "KNOWN BUG " + bug[1];
  // A contract test that a component's override turns off, with the reason it gives.
  // Older runs wrote "keyring contract exception: <reason>". The reason is kept whole: the page shows it.
  if (/^(?:CONTRACT EXCEPTION|[\w -]*\bcontract exception): /i.test(msg)) return msg;
  if (msg.startsWith("padding-gated skip")) return "padding-gated: " + [...msg.matchAll(/rawRsaPadding=(\S+)/g)].map(m => m[1]).join(", ");
  // Drop what varies per run (server labels, pairs, counts) so one cause is one row.
  return msg.replace(/^Assumption failed: /, "")
    .replace(/\s*\([^)]*-v\d+[^)]*\)/g, "")
    .replace(/^\d+ \S+ (raw RSA )?vectors/, "$1vectors")
    .replace(LABEL, "this server")
    .replace(/\[[^\]]*\]/g, "[…]").slice(0, 160);
}

// The gate log (feature-gate-log.jsonl, written by FeatureGateLog in
// commons tests-support): one line per FeatureGate.require call. Keyed by
// test class + display name, which is how the JUnit XML names a test run.
async function readGateLog(stream) {
  const log = new Map();
  let buf = "";
  const reader = stream.getReader();
  const take = line => {
    if (!line) return;
    const d = JSON.parse(line), cls = d.id.match(/\[class:([^\]]+)\]/);
    if (!cls) return;
    const k = cls[1] + "\u0000" + d.name;
    if (!log.has(k)) log.set(k, []);
    log.get(k).push({ t:d.targets, f:d.features });
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buf += value;
    const lines = buf.split("\n");
    buf = done ? "" : lines.pop();
    lines.forEach(take);
    if (done) { take(buf); return log; }
  }
}

// Counts per language: [pass, fail, gate skip, partner skip, other skip].
// "gate skip": the feature gate skipped it for this language's own
// unsupported feature (expected). "partner skip": the skip names only the
// other target in the pair. "other skip": known bug, padding gate, etc.
//
// With a gate log, the same counts are also kept per language per feature
// set (lf), where the feature set is what the gate required of THAT
// language in THAT run. An encryptor and a decryptor in one run can need
// different features, so this is what a feature x server cell must count.
function addTestcase(cases, attrs, body, gateLog) {
  const fqcn = attr(attrs, "classname"), name = attr(attrs, "name"), cls = fqcn.split(".").pop();
  const m = name.match(TARGETS);
  const caseName = m ? name.slice(0, m.index) : name;
  const labels = m ? [m[1], m[2]].filter(Boolean) : [];
  const vec = caseName.match(/^[0-9a-f-]{36} \((.*)\)$/);
  const method = vec ? vec[1] : caseName.split(/[\s[(/]/)[0];
  const key = cls + "\u0000" + caseName;
  let c = cases.get(key);
  if (!c) cases.set(key, c = { c:cls, m:method, n:caseName, pair:labels.length === 2, f:new Set(), langs:{}, pairs:{}, why:{}, err:{}, lf:null, logged:false });
  const calls = gateLog && gateLog.get(fqcn + "\u0000" + name);
  if (calls) c.logged = true;
  const sk = body && body.match(/<skipped\b([^>]*)/), fl = body && body.match(/<(?:failure|error)\b([^>]*)/);
  const status = sk ? 2 : fl ? 1 : 0;
  const msg = sk ? attr(sk[1], "message") || "" : "";
  const blamed = new Set(msg.match(LABEL) || []);
  // A padding gate skip is a missing capability too, like a feature gate skip.
  const gated = msg.startsWith("feature-gated") || msg.startsWith("padding-gated");
  if (msg.startsWith("feature-gated")) featuresIn(msg).forEach(f => c.f.add(f));
  // A run of one language against itself, like rust-v1->rust-v1, is one run of that language, not two.
  for (const lab of labels.length ? [...new Set(labels)] : ["(none)"]) {
    const l = langOf(lab), r = c.langs[l] ??= [0, 0, 0, 0, 0];
    const idx = status !== 2 ? status : blamed.size && !blamed.has(lab) ? 3 : gated ? 2 : 4;
    r[idx]++;
    if (gateLog) {
      const feats = new Set();
      for (const call of calls || []) if (call.t.includes(lab)) call.f.forEach(f => feats.add(f));
      feats.forEach(f => c.f.add(f));
      // Key: role (E encryptor, D decryptor, S single server) | feature set.
      const role = labels.length === 2 ? (lab === labels[0] && labels[0] !== labels[1] ? "E" : lab === labels[1] && labels[0] !== labels[1] ? "D" : "S") : "S";
      const fk = role + "|" + [...feats].sort().join("+");
      ((c.lf ??= {})[l] ??= {})[fk] ??= [0, 0, 0, 0, 0];
      c.lf[l][fk][idx]++;
    }
  }
  // Per encryptor>decryptor pair: [pass, fail, gate skip, other skip].
  if (labels.length === 2) {
    const p = c.pairs[langOf(labels[0]) + ">" + langOf(labels[1])] ??= [0, 0, 0, 0];
    p[status !== 2 ? status : gated ? 2 : 3]++;
  }
  // why: skip reason -> language -> runs. A reason is charged to the
  // languages its message names; a message naming none is charged to all.
  if (sk) {
    const w = c.why[reasonOf(msg)] ??= {};
    // A summary skip with no target in its name is charged to the servers it names.
    // "decryptor ..." and "encryptor ..." assumptions are about one side of the pair.
    const side = labels.length === 2 && /^(Assumption failed: )?(en|de)cryptor\b/.exec(msg);
    const charged = side ? [labels[side[2] === "en" ? 0 : 1]]
      : labels.length ? labels.filter(l => !blamed.size || blamed.has(l)) : [...blamed];
    for (const l of charged) w[langOf(l)] = (w[langOf(l)] || 0) + 1;
  }
  if (fl) {
    const fmsg = attr(fl[1], "message") || "";
    labels.forEach(l => c.err[langOf(l)] ??= fmsg.slice(0, 400));
    // KnownBugGate fails a run whose declared bug no longer reproduces.
    const stale = fmsg.match(/known bug did not reproduce — remove '([^']+)' for (\S+)/);
    if (stale) (c.stale ??= {})[stale[1]] = langOf(stale[2].replace(/[^a-z0-9-]+$/i, ""));
  }
}

// Calls each(attributes, body) for every <testcase> in a JUnit XML stream.
async function scanTestcases(stream, each) {
  let buf = "";
  const reader = stream.getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buf += value;
    TESTCASE.lastIndex = 0;
    let m, end = 0;
    while ((m = TESTCASE.exec(buf))) { each(m[1], m[2]); end = TESTCASE.lastIndex; }
    buf = buf.slice(end);
    if (done) return;
  }
}
const scanXml = (stream, cases, gateLog) => scanTestcases(stream, (attrs, body) => addTestcase(cases, attrs, body, gateLog));

// The downloads and parses of reports that are on their way, by cache key. In Kiro the side bar and the
// checks page it draws run in two sandboxes that share this map (window.ctReads), so a report both ask for
// at once is read once. A read leaves the map when it ends, and its result is in the cache by then. When
// another sandbox's read fails, as when that page stops, this one reads it itself.
const readsOnTheirWay = (typeof window !== "undefined" && window.ctReads) || new Map();
function readOnce(key, read) {
  if (readsOnTheirWay.has(key)) return readsOnTheirWay.get(key).catch(() => readOnce(key, read));
  const mine = read().finally(() => readsOnTheirWay.delete(key));
  readsOnTheirWay.set(key, mine);
  return mine;
}

async function fetchResults(product, run, progress) {
  // Bump the prefix when the stored shape changes, so old caches are ignored.
  const key = `v6:${run.repo}:${product}:${run.databaseId}`;
  const hit = await cacheGet(key);
  // The cached run would carry the note from when it was cached.
  if (hit) return { ...hit, run };
  return { ...await readOnce(key, () => readResults(product, run, progress, key)), run };
}
async function readResults(product, run, progress, key) {
  const arts = await reportArtifacts(run.repo, run.databaseId, product);
  if (!arts.length) throw new Error(`run ${run.databaseId} has no ${product}-test-server-reports artifact`);
  const cases = new Map();
  // built: component ("library:java", "server:java", ...) -> what resolution-record.json says it was
  // built from. The newest artifact comes first, so it wins when two name one component.
  let gateLog = null, built = null;
  progress(`Downloading ${product} reports (${(arts.reduce((n, a) => n + a.size_in_bytes, 0) / 1e6).toFixed(1)} MB)…`);
  const zips = await Promise.all(arts.map(async art => (await gh(`repos/${run.repo}/actions/artifacts/${art.id}/zip`)).arrayBuffer()));
  for (const [n, zip] of zips.entries()) {
    const of = arts.length > 1 ? ` ${n + 1}/${arts.length}` : "";
    const entries = zipEntries(zip);
    const xmls = entries.filter(e => /test-results\/.*TEST-[^/]*\.xml$/.test(e.name));
    const logEntry = entries.find(e => /test-results\/feature-gate-log\.jsonl$/.test(e.name));
    const record = entries.find(e => /(^|\/)resolution-record\.json$/.test(e.name));
    if (record) {
      built ??= {};
      for (const c of JSON.parse(await zipText(zip, record)).components || []) built[c.component] ??= c;
    }
    // Each artifact's gate log names the runs in that artifact's XML.
    let log = null;
    if (logEntry) {
      progress(`Reading ${product} feature-gate log${of}…`);
      log = gateLog = await readGateLog(entryStream(zip, logEntry));
    }
    for (const [i, e] of xmls.entries()) {
      progress(`Reading ${product} results${of}, file ${i + 1}/${xmls.length}: ${e.name.split("/").pop()}`);
      await scanXml(entryStream(zip, e), cases, log);
    }
  }
  const langs = [...new Set([...cases.values()].flatMap(c => Object.keys(c.langs)))].sort();
  // src: "log" = features from the gate log; "g" = only from gate skip
  // messages (a run without the log); "" = the test never called the gate.
  const out = [...cases.values()].sort((a, b) => a.c.localeCompare(b.c) || a.n.localeCompare(b.n)).map(c => ({
    c:c.c, m:c.m, n:c.n, pair:c.pair, f:[...c.f].sort(),
    src: c.logged ? "log" : !gateLog && c.f.size ? "g" : "",
    r: langs.map(l => c.langs[l] || [0, 0, 0, 0, 0]), p:c.pairs, lf:c.lf,
    why:c.why, err:c.err, stale:c.stale }));
  const result = { run, langs, cases:out, gateLog:!!gateLog, built:built && Object.values(built) };
  await cachePut(key, result);
  return result;
}

// ---------- line coverage ----------
// A test server run's report zip holds coverage/<language>.lcov (paths
// relative to the library's repository) and coverage/<language>.json, which
// names that repository and commit. The repository's own CI uploads its local
// test coverage as local-coverage-<project> artifacts, each one lcov file.

// lcov text -> Map(file -> Map(line -> hits)) from the DA records, and into
// `branches` Map(file -> Map(line -> Map(branch id -> times taken))) from the
// BRDA records. A branch on a line that never ran ("-") was taken 0 times.
function parseLcov(text, into = new Map(), branches = new Map()) {
  let f = null, lines = null;
  for (const row of text.split("\n")) {
    if (row.startsWith("SF:")) {
      f = row.slice(3).trim();
      lines = into.get(f) || new Map();
      into.set(f, lines);
    } else if (lines && row.startsWith("DA:")) {
      const [n, hits] = row.slice(3).split(",");
      lines.set(+n, Math.max(lines.get(+n) || 0, +hits));
    } else if (lines && row.startsWith("BRDA:")) {
      const [n, block, branch, taken] = row.slice(5).split(",");
      if (!branches.has(f)) branches.set(f, new Map());
      const byLine = branches.get(f);
      if (!byLine.has(+n)) byLine.set(+n, new Map());
      const id = block + "," + branch, times = taken.trim() === "-" ? 0 : +taken;
      byLine.get(+n).set(id, Math.max(byLine.get(+n).get(id) || 0, times));
    } else if (row.startsWith("end_of_record")) { f = null; lines = null; }
  }
  return into;
}

// Adds every file and line of `from` into `into`, keeping the higher count.
function mergeLines(into, from) {
  for (const [f, lines] of from) {
    const to = into.get(f) || new Map();
    into.set(f, to);
    for (const [n, h] of lines) to.set(n, Math.max(to.get(n) || 0, h));
  }
  return into;
}

// Adds every file, line and branch of `from` into `into`, keeping the higher count.
function mergeBranches(into, from) {
  for (const [f, byLine] of from) {
    if (!into.has(f)) into.set(f, new Map());
    for (const [n, ids] of byLine) {
      const to = into.get(f).get(n) || new Map();
      for (const [id, t] of ids) to.set(id, Math.max(to.get(id) || 0, t));
      into.get(f).set(n, to);
    }
  }
  return into;
}

async function zipText(zip, e) {
  let text = "";
  const reader = entryStream(zip, e).getReader();
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return text;
    text += value;
  }
}

// A downloaded artifact never changes, so its parsed contents are cached by
// artifact id and a reload only downloads artifacts it has not seen.
// A page that parses the zip into a different shape passes its own prefix.
async function cachedArtifact(repo, art, progress, parse, prefix = "cov2") {
  const key = `${prefix}:${repo}:${art.id}`;
  const hit = await cacheGet(key);
  if (hit) return hit;
  return readOnce(key, async () => {
    progress(`Downloading ${art.name} (${(art.size_in_bytes / 1e6).toFixed(1)} MB)…`);
    const zip = await (await gh(`repos/${repo}/actions/artifacts/${art.id}/zip`)).arrayBuffer();
    const value = await parse(zip, zipEntries(zip));
    await cachePut(key, value);
    return value;
  });
}

// Local coverage for a commit: the given run's own artifacts (a test server
// run inside the library's CI) plus every other run on that commit, since a
// repository can upload each language's coverage from a different workflow.
// The newest artifact of each name wins.
async function localCoverage(repo, commit, run, progress) {
  const named = async runId => (await ghJson(`repos/${repo}/actions/runs/${runId}/artifacts?per_page=100`))
    .artifacts.filter(a => a.name.startsWith("local-coverage-") && !a.expired);
  const C = typeof window !== "undefined" ? window.Checks : null;
  const runs = C ? await C.runsOnCommit(repo, commit) : (await ghJson(`repos/${repo}/actions/runs?head_sha=${commit}&per_page=100`)).workflow_runs;
  const ids = [...new Set([...(run.repo === repo ? [run.databaseId] : []), ...runs.map(r => r.id)])];
  const newest = new Map();
  // The commit's artifacts come from Checks' one read of them, which the other checks share. A run that isn't
  // on the commit reads its own list.
  const onCommit = C ? await C.artifactsOnCommit(repo, commit) : null;
  const lists = await Promise.all(ids.map(async id => [id, onCommit && runs.some(r => r.id === id)
    ? onCommit.filter(a => a.run === id && a.name.startsWith("local-coverage-")) : await named(id)]));
  for (const [id, arts] of lists) for (const a of arts) {
    const seen = newest.get(a.name);
    if (!seen || a.created_at > seen.created_at) newest.set(a.name, { ...a, runUrl:`https://github.com/${repo}/actions/runs/${id}` });
  }
  if (!newest.size) return null;
  const files = new Map(), branches = new Map();
  const parts = await Promise.all([...newest.values()].map(a => cachedArtifact(repo, a, progress, async (zip, entries) => {
    const m = new Map(), b = new Map();
    for (const e of entries.filter(e => e.name.endsWith(".lcov"))) parseLcov(await zipText(zip, e), m, b);
    return { files:m, branches:b };
  }, "cov3")));
  for (const part of parts) {
    for (const [f, lines] of part.files) {
      const into = files.get(f) || new Map();
      for (const [n, h] of lines) into.set(n, Math.max(into.get(n) || 0, h));
      files.set(f, into);
    }
    mergeBranches(branches, part.branches);
  }
  const from = [...new Set([...newest.values()].map(a => a.runUrl))];
  return { files, branches, from:from[0], runs:from, artifacts:[...newest.keys()].sort() };
}

// Each server's coverage in a report zip: [{ meta, server, serverBranches }],
// where meta is coverage/<language>.json and server and serverBranches are
// parsed from coverage/<language>.lcov.
async function reportCoverage(zip, entries) {
  const out = [];
  for (const e of entries.filter(e => /(^|\/)coverage\/[^/]+\.json$/.test(e.name))) {
    const lcov = entries.find(x => x.name === e.name.replace(/\.json$/, ".lcov"));
    if (!lcov) continue;
    const serverBranches = new Map();
    const server = parseLcov(await zipText(zip, lcov), new Map(), serverBranches);
    out.push({ meta:JSON.parse(await zipText(zip, e)), server, serverBranches });
  }
  return out;
}

// -> [{ language, repository, commit, server: Map, serverBranches: Map, local: {files, branches, from} | null }]
// update(list), when given, sees the list as it fills in: first with every
// server's report and local undefined (still loading), then after each local fetch.
async function fetchCoverage(product, run, progress, update = () => {}) {
  const arts = await reportArtifacts(run.repo, run.databaseId, product);
  if (!arts.length) throw new Error(`run ${run.databaseId} has no ${product}-test-server-reports artifact`);
  // An older attempt's artifact that doesn't read is passed over, as perTestCoverage does.
  const settled = await Promise.allSettled(arts.map(art => cachedArtifact(run.repo, art, progress, reportCoverage, "cov3")));
  if (settled.every(p => p.status !== "fulfilled")) throw settled[0].reason;
  const parts = settled.filter(p => p.status === "fulfilled").map(p => p.value);
  // The newest artifact comes first, so it wins when two report one language.
  const reports = [];
  for (const part of parts) for (const r of part) if (!reports.some(x => x.meta.language === r.meta.language)) reports.push(r);
  const out = reports.map(({ meta, server, serverBranches }) => ({ ...meta, server, serverBranches, local:undefined }));
  update(out);
  // Servers built from one repository and commit share its local coverage,
  // so it is fetched once for all of them, and every repository at once.
  progress("Finding each library's local test coverage…");
  const local = {};
  await Promise.all(out.map(async c => {
    c.local = await (local[c.repository + "@" + c.commit] ??= localCoverage(c.repository, c.commit, run, progress));
    update(out);
  }));
  return out;
}

// ---------- per-test coverage ----------
// A test server run's report zip holds per-test-coverage/<language>.jsonl for each server built to write
// it: one JSON per line, {test, junit_id, source, language, repository, commit, status, files}, where
// files maps a path in repository to the lines that one test ran at commit. -> every line of every
// such file in the run's report artifacts, as written. A run with none gives [].
// A run that ran twice has a report artifact per attempt. The newest that reads gives each language's rows,
// so an older attempt's artifact that GitHub can't serve is passed over; rows.unread lists the artifacts that
// didn't read, and the call throws only when none did.
async function perTestCoverage(product, run) {
  const arts = await reportArtifacts(run.repo, run.databaseId, product);
  const parts = await Promise.allSettled(arts.map(art => cachedArtifact(run.repo, art, () => {}, async (zip, entries) => {
    const out = [];
    for (const e of entries.filter(x => /(^|\/)per-test-coverage\/[^/]+\.jsonl$/.test(x.name)))
      for (const row of (await zipText(zip, e)).split("\n")) if (row.trim()) out.push(JSON.parse(row));
    return out;
  }, "ptrec1")));
  const rows = [], langs = new Set(), unread = [];
  parts.forEach((p, i) => {
    if (p.status !== "fulfilled") return void unread.push({ artifact: arts[i].name, id: arts[i].id, why: (p.reason && p.reason.message) || String(p.reason) });
    const mine = new Set(p.value.map(r => r.language));
    rows.push(...p.value.filter(r => !langs.has(r.language)));
    mine.forEach(l => langs.add(l));
  });
  if (arts.length && unread.length === arts.length) throw new Error(unread[0].why);
  rows.unread = unread;
  return rows;
}

// The lines a run's line coverage counts, code or not run, by language: {language: {path: [line]}}, from the newest
// report artifact that has the language. A line it doesn't count is no code to its coverage tool: a comment, or code
// the tool can't see, like the body of a Rust #[async_trait] method. only(language, path) keeps a file when given.
async function countedLines(product, run, only = () => true) {
  const arts = await reportArtifacts(run.repo, run.databaseId, product);
  const settled = await Promise.allSettled(arts.map(art => cachedArtifact(run.repo, art, () => {}, reportCoverage, "cov3")));
  const out = {};
  for (const p of settled) if (p.status === "fulfilled") for (const r of p.value) {
    const lang = r.meta.language;
    if (out[lang]) continue;
    out[lang] = {};
    for (const [path, lines] of r.server) if (only(lang, path)) out[lang][path] = [...lines.keys()].sort((a, b) => a - b);
  }
  return out;
}

// The test server folders Checks.productsReady found that PRODUCTS doesn't name, like s3ec's, for the library box.
async function discoverProducts() {
  const C = typeof window !== "undefined" ? window.Checks : null;
  if (!C) return [];
  await C.productsReady("");
  return C.LIBRARIES.filter(l => l.product && !PRODUCTS[l.name]).map(l => l.product);
}

// source: "" for the newest green run on commons main, else anything resolveRun takes.
async function loadProduct(label, progress, source = "") {
  const product = productOf(label);
  progress(`Finding the ${label} run…`);
  const run = source ? await resolveRun(product, source) : await latestGreenRun(product);
  if (!run) throw Object.assign(new Error(`no successful ${product}-test-server.yml run on main`), { none: true });
  progress(`Reading ${label} declarations…`);
  // A server built from the run's own repo is read at the run's commit, so a
  // feature-config.json change on a branch shows up with that branch's run.
  const decl = await fetchDeclarations(product, run);
  const results = await fetchResults(product, run, progress);
  return { decl, results };
}
