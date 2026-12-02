// What every check page shares: the libraries, where each language's results for each library are,
// the Library box, the cells of the grid, and the links from one check page to another.
// Load it after ../test-servers/loader.js, whose escHtml it uses. Its names are on one global, Checks, so
// they can't clash with a page's own names.
(() => {
"use strict";
const escHtml = typeof window !== "undefined" && window.escHtml ? window.escHtml
  : s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const REPO_RUST = "aws/aws-crypto-tools-rust";
const REPO_ESDK = "aws/aws-encryption-sdk";
const REPO_MPL = "aws/aws-cryptographic-material-providers-library";
const REPO_DBESDK = "aws/aws-database-encryption-sdk-dynamodb";
const SPEC_REPORT = "specification_compliance_report";

// The libraries, in the order every page shows them. product names the library's test server in
// commons; S3EC has none. specs are the spec folders the library's duvet reports cover.
const LIBRARIES = [
  { name: "ESDK", product: "esdk", specs: ["client-apis", "data-format"] },
  { name: "MPL", product: "mpl", specs: ["framework"] },
  { name: "DB-ESDK", product: "dbesdk", specs: ["dynamodb-encryption-client", "searchable-encryption", "structured-encryption"] },
  { name: "Primitives", product: "primitives", specs: [] },
  { name: "S3EC", product: null, specs: ["s3-encryption"] },
];
const LIBRARY = Object.fromEntries(LIBRARIES.map(l => [l.name, l]));

// Each language's code for each library. lang is the language's name on the test servers.
//   dafny        built from the library's Dafny code, so its duvet report is the Dafny code's report
//   dirs, not    the folders its files are in, for a repository with more than one library
//   coverage     its own tests' line coverage: local-coverage-* artifacts of .lcov files
//   mutation, reach, perTest, conformance   the artifact names of those checks
//   duvet        the duvet report artifact; duvetDir is the folder its paths start from, and duvetSpecs
//                the spec folders it covers when they are not the library's
//   proofs       the crate in docs/verification-status.json (Verus checks native Rust only)
// A check whose key is missing does not apply to that code. A key with no artifact applies, but has
// nothing to read yet.
const dafnyLangs = (lib, repo, prefix, langs) => langs.map(lang => ({ lib, lang, repo, dafny: true,
  coverage: [`local-coverage-${prefix}-${lang}`], mutation: [], reach: [], duvet: SPEC_REPORT }));
const IMPLEMENTATIONS = [
  { lib: "ESDK", lang: "c", repo: "aws/aws-encryption-sdk-c", coverage: ["local-coverage-c"], mutation: [], reach: [] },
  { lib: "ESDK", lang: "java", repo: "aws/aws-encryption-sdk-java", coverage: ["local-coverage-esdk"], mutation: [], reach: [] },
  { lib: "ESDK", lang: "javascript", repo: "aws/aws-encryption-sdk-javascript", coverage: ["local-coverage-node", "local-coverage-browser"], mutation: [], reach: [] },
  { lib: "ESDK", lang: "python", repo: "aws/aws-encryption-sdk-python", coverage: ["local-coverage-esdk", "local-coverage-esdk-mpl"], mutation: [], reach: [] },
  { lib: "ESDK", lang: "rust", repo: REPO_RUST, dirs: ["esdk/"], not: ["esdk/shims/"], coverage: ["local-coverage-esdk"],
    mutation: ["mutation-results-esdk"], duvet: "esdk-duvet-report", duvetDir: "esdk", reach: ["duvet-test-reach-esdk-rust"],
    conformance: ["smithy-conformance-esdk"], proofs: "esdk" },
  { lib: "ESDK", lang: "rust-cpp", repo: REPO_RUST, dirs: ["esdk/shims/aws-esdk-cpp/"], coverage: ["local-coverage-cpp-shim"], mutation: [],
    duvet: "aws-esdk-cpp-duvet-report", duvetDir: "esdk/shims/aws-esdk-cpp", duvetSpecs: ["shim"], reach: [],
    conformance: ["smithy-conformance-esdk-shims-aws-esdk-cpp"] },
  ...dafnyLangs("ESDK", REPO_ESDK, "esdk", ["go", "net", "rust-dafny"]),
  { lib: "MPL", lang: "java-native", repo: "aws/aws-crypto-tools-java", dirs: ["mpl/"], coverage: ["local-coverage-mpl"],
    mutation: ["mutation-results-mpl"], duvet: "mpl-duvet-report", duvetDir: "mpl", reach: ["duvet-test-reach-mpl-java"],
    perTest: ["per-test-coverage-mpl"], conformance: [] },
  { lib: "MPL", lang: "rust", repo: REPO_RUST, dirs: ["mpl/"], coverage: ["local-coverage-mpl"], mutation: ["mutation-results-mpl"],
    duvet: "mpl-duvet-report", duvetDir: "mpl", reach: ["duvet-test-reach-mpl-rust"], conformance: ["smithy-conformance-mpl"], proofs: "mpl" },
  ...dafnyLangs("MPL", REPO_MPL, "mpl", ["go", "java", "net", "python", "rust-dafny"]),
  ...dafnyLangs("DB-ESDK", REPO_DBESDK, "dbesdk", ["java", "net", "rust"]),
  { lib: "Primitives", lang: "rust", repo: REPO_RUST, dirs: ["prim/"], coverage: ["local-coverage-prim"], mutation: ["mutation-results-prim"],
    reach: [], conformance: ["smithy-conformance-prim"], proofs: "prim" },
  ...dafnyLangs("Primitives", REPO_MPL, "primitives", ["go", "java", "net", "python", "rust-dafny"]).map(i => ({ ...i, duvet: undefined })),
  { lib: "S3EC", lang: "go", repo: "aws/amazon-s3-encryption-client-go", coverage: [], mutation: [], reach: [] },
  { lib: "S3EC", lang: "java", repo: "aws/amazon-s3-encryption-client-java", coverage: [], mutation: [], reach: [] },
  { lib: "S3EC", lang: "net", repo: "aws/amazon-s3-encryption-client-dotnet", coverage: [], mutation: [], reach: [] },
  { lib: "S3EC", lang: "python", repo: "aws/amazon-s3-encryption-client-python", coverage: [], mutation: [], reach: [] },
].sort((a, b) => a.lang.localeCompare(b.lang));

// One library's code, by language.
const implementationsOf = lib => IMPLEMENTATIONS.filter(i => i.lib === lib);
const implementationOf = (lib, lang) => IMPLEMENTATIONS.find(i => i.lib === lib && i.lang === lang) || null;
// Whether a file of the repository is this code's, and not a test or another library's.
const ownsFile = (impl, file) => (!impl.dirs || impl.dirs.some(d => file.startsWith(d))) && !(impl.not || []).some(d => file.startsWith(d));

// ---------- the Library box ----------
// The library every check page shows: ?lib= in the URL, else the one picked last on any page in this
// tab, else all of them ("").
const LIBRARY_KEY = "checksLibrary";
function readLibrary() {
  const q = new URLSearchParams(location.search).get("lib");
  const v = q !== null ? q : sessionStorage.getItem(LIBRARY_KEY) || "";
  return LIBRARY[v] ? v : "";
}
function writeLibrary(v) {
  v ? sessionStorage.setItem(LIBRARY_KEY, v) : sessionStorage.removeItem(LIBRARY_KEY);
  const q = new URLSearchParams(location.search);
  v ? q.set("lib", v) : q.delete("lib");
  history.replaceState(null, "", "?" + q + location.hash);
}
// Fills a <select> with every library and calls onChange(library) when the reader picks one.
// only, when given, limits the box to those libraries.
function libraryBox(select, onChange, only = null) {
  const names = LIBRARIES.map(l => l.name).filter(n => !only || only.includes(n));
  select.innerHTML = `<option value="">All libraries</option>` + names.map(n => `<option>${n}</option>`).join("");
  select.value = names.includes(readLibrary()) ? readLibrary() : "";
  select.addEventListener("change", () => { writeLibrary(select.value); onChange(select.value); });
  return select.value;
}

// ---------- the Language box ----------
// The same as the Library box, for one language: ?lang= in the URL, else the one picked last in this tab,
// else all of them ("").
const LANGUAGES = [...new Set(IMPLEMENTATIONS.map(i => i.lang))].sort();
const LANGUAGE_KEY = "checksLanguage";
function readLanguage() {
  const q = new URLSearchParams(location.search).get("lang");
  const v = q !== null ? q : sessionStorage.getItem(LANGUAGE_KEY) || "";
  return LANGUAGES.includes(v) ? v : "";
}
function writeLanguage(v) {
  v ? sessionStorage.setItem(LANGUAGE_KEY, v) : sessionStorage.removeItem(LANGUAGE_KEY);
  const q = new URLSearchParams(location.search);
  v ? q.set("lang", v) : q.delete("lang");
  history.replaceState(null, "", "?" + q + location.hash);
}
function languageBox(select, onChange, only = null) {
  const names = LANGUAGES.filter(n => !only || only.includes(n));
  select.innerHTML = `<option value="">All languages</option>` + names.map(n => `<option>${n}</option>`).join("");
  select.value = names.includes(readLanguage()) ? readLanguage() : "";
  select.addEventListener("change", () => { writeLanguage(select.value); onChange(select.value); });
  return select.value;
}

// ---------- what a grid shows ----------
// The libraries and languages a grid shows: the ones the Library and Language boxes pick and, for a PR,
// only the code in its scope (scopeFor). A library with none of its code shown is left out.
function gridOf(scope, lib = "", lang = "") {
  const impls = IMPLEMENTATIONS.filter(i => (!lib || i.lib === lib) && (!lang || i.lang === lang) && (!scope || scope.has(i.lib + "|" + i.lang)));
  return { libs: LIBRARIES.map(l => l.name).filter(n => impls.some(i => i.lib === n)), langs: [...new Set(impls.map(i => i.lang))].sort(), impls };
}

// ---------- links between check pages ----------
// Opens another check page in the dashboard: section is its sidebar section, like "line-coverage", and
// params go in its URL, like {lib: "MPL", lang: "rust"}, which its Library and Language boxes start at.
// The boxes of other pages stay as they were. The PR box is shared already.
function openCheck(section, params = {}) {
  if (window.parent !== window) {
    window.parent.postMessage({ type: "open-check", section, params }, location.origin);
    return;
  }
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v));
  location.href = `../index.html${q.toString() ? "?" + q : ""}#${section}`;
}

// ---------- cells ----------
// A cell is {state, text, sub, f, title}. state is one of:
//   pass  all of it passes          part  some of it (f is the share, 0 to 1)   zero  none of it yet
//   fail  something failed          warn  nothing failed, but a known bug skips some of it
//   blue  an exception               none  not set up: no results on this branch
//   na    does not apply             load  still loading       err  could not be read
//   empty this library has no code in this language
const STATE_NAMES = { pass: "all good", part: "partly", zero: "none yet", fail: "failed", warn: "known bugs", blue: "exception",
  none: "not set up", na: "doesn't apply", empty: "no code", load: "loading", err: "couldn't read" };
// These states say the same words in every cell, so no cell of the grid is blank.
const STATE_TEXT = { none: "not set up", na: "doesn't apply", empty: "no code" };
// attrs goes on the <td>; a cell with sel set gets the outline of the cell the reader clicked.
function cellHtml(c, attrs = "") {
  c = c || { state: "empty" };
  const style = c.state === "part" ? ` style="--f:${(+c.f || 0).toFixed(2)}"` : "";
  const title = c.title ? ` title="${escHtml(c.title)}"` : "";
  const spin = c.state === "load" ? '<i class="spin"></i>' : "";
  const sub = c.sub ? `<small>${escHtml(c.sub)}</small>` : "";
  // A loading cell with no text keeps the height of one line.
  const text = STATE_TEXT[c.state] || (c.text ? escHtml(c.text) : "&nbsp;");
  return `<td ${attrs}><span class="cell v-${c.state}${c.sel ? " sel" : ""}"${style}${title}>${spin}${text}${sub}</span></td>`;
}
// One line naming the states the cells on screen are in, in a fixed order.
function legendHtml(states) {
  const order = ["pass", "part", "zero", "warn", "fail", "blue", "none", "na", "empty", "err"];
  const shown = order.filter(s => states.has(s));
  return shown.length ? `<div class="legend">${shown.map(s => `<span><i class="v-${s}"${s === "part" ? ' style="--f:.5"' : ""}></i>${STATE_NAMES[s]}</span>`).join("")}</div>` : "";
}
// A count of passing things as a cell: 100% passes, more is brighter, 0 is dark.
function shareCell(n, of, title = "") {
  if (!of) return { state: "zero", text: "0 to check", title };
  const p = Math.floor((100 * n) / of);
  return { state: n === of ? "pass" : n ? "part" : "zero", f: n / of, text: `${p}%`, title: title || `${fmt(n)} of ${fmt(of)}` };
}
const fmt = n => (+n || 0).toLocaleString("en-US");
const plural = (n, one, many = one + "s") => `${fmt(n)} ${n === 1 ? one : many}`;

// ---------- the PR box ----------
const COMMONS_REPO = "aws/aws-crypto-tools-commons";
// A pull request from a URL, owner/repo#N, or #N for commons: {repo, n}, or null.
function parsePR(text) {
  const t = String(text || "").trim();
  const m = t.match(/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)/) || t.match(/^(?:([\w.-]+\/[\w.-]+))?#(\d+)$/);
  return m ? { repo: m[1] || COMMONS_REPO, n: +m[2] } : null;
}
// The bar's source line, the same on every check page: "main" or a link to the PR, then, when one run
// made what the page shows, how old it is, linking to that run. run is {url, at, title}.
function sourceHtml(source) {
  if (!source) return "main";
  const pr = parsePR(source);
  if (!pr) return escHtml(source);
  return `<a href="https://github.com/${escHtml(pr.repo)}/pull/${pr.n}" target="_blank">${escHtml(pr.repo.split("/")[1])}#${pr.n}</a>`;
}
function fromHtml(source, run = null) {
  if (!run || !run.at) return sourceHtml(source);
  const age = typeof ago === "function" ? ago(run.at) : run.at;
  return `${sourceHtml(source)} · <a href="${escHtml(run.url || "")}" target="_blank"${run.title ? ` title="${escHtml(run.title)}"` : ""}>${escHtml(age)}</a>`;
}
// The pull requests a PR box value is about: the PR, and for a commons PR also the language PRs its
// Test-Server-Override line names (the last code block of its description). [{repo, n, pr}], where pr
// is GitHub's pull request. [] for main. Uses loader.js's ghJson, so it works in the browser only.
const prsOnce = new Map();
function prsFor(source) {
  const want = parsePR(source);
  if (!want) return Promise.resolve([]);
  const key = want.repo + "#" + want.n;
  if (!prsOnce.has(key)) prsOnce.set(key, (async () => {
    const pr = await ghJson(`repos/${want.repo}/pulls/${want.n}`);
    const out = [{ ...want, pr }];
    if (want.repo !== COMMONS_REPO) return out;
    const blocks = [...String(pr.body || "").matchAll(/```[^\n]*\n([\s\S]*?)```/g)];
    const line = blocks.length && blocks[blocks.length - 1][1].match(/Test-Server-Override:([^\n]*)/);
    const named = line ? [...line[1].matchAll(/([\w.-]+\/[\w.-]+)#(\d+)/g)].map(m => ({ repo: m[1], n: +m[2] })) : [];
    out.push(...await Promise.all(named.map(async p => ({ ...p, pr: await ghJson(`repos/${p.repo}/pulls/${p.n}`) }))));
    return out;
  })());
  return prsOnce.get(key);
}

// The files one of prsFor's PRs changes: GitHub's list of {filename, patch}. GitHub leaves out the patch
// of a file too big to show.
const prFileList = p => memo(`files:${p.repo}#${p.n}`, () => pages(`repos/${p.repo}/pulls/${p.n}/files`, null, 30));

// The line numbers that one file's patch adds or changes, in the PR's version of the file.
function addedLines(patch) {
  const out = new Set();
  let n = 0;
  for (const line of String(patch).split("\n")) {
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunk) n = +hunk[1];
    else if (line.startsWith("+")) out.add(n++);
    else if (line.startsWith(" ")) n++;
  }
  return out;
}
// The lines one of prsFor's PRs adds or changes: Map(path -> Set of line numbers), or null for a file
// whose patch GitHub left out.
const prChanges = p => memo(`changes:${p.repo}#${p.n}`, async () =>
  new Map((await prFileList(p)).map(f => [f.filename, typeof f.patch === "string" ? addedLines(f.patch) : null])));

// Whether a changed file is code that a library ships: a source file outside the folders of tests, test
// servers, examples and benchmarks.
const SOURCE_FILE = /\.(rs|java|kt|py|js|mjs|ts|go|cs|c|h|cc|cpp|hpp|dfy|smithy)$/;
const NOT_SHIPPED = /(^|\/)([\w-]*test-server[\w-]*|tests?|test-?vectors|examples?|benches|benchmarks?|fuzz)\/|_test\.go$/i;
const isLibraryCode = f => SOURCE_FILE.test(f) && !NOT_SHIPPED.test(f);

// The code a PR box value is about, as a Set of "library|language" keys, or null for main (all of it):
// the code in the PR's repository and in the repositories of the PRs its Test-Server-Override line names.
// In each repository, that is the code whose source files the PR changes.
// A PR that changes only tests, test servers or examples is about the code whose folders hold them.
// One that changes no library's folder, like a CI change, is about all of the repository's code.
// A commons PR that names no PRs changes the tests every language runs, so it is about all of it.
async function scopeFor(source) {
  if (!source || !parsePR(source)) return null;
  const prs = await prsFor(source), keys = new Set();
  for (const p of prs) {
    const impls = IMPLEMENTATIONS.filter(i => i.repo === p.repo);
    if (!impls.length) continue;
    const files = (await prFileList(p)).map(f => f.filename);
    const changing = test => impls.filter(i => files.some(f => ownsFile(i, f) && test(f)));
    const about = [changing(isLibraryCode), changing(() => true), impls].find(list => list.length);
    for (const i of about) keys.add(i.lib + "|" + i.lang);
  }
  if (!keys.size && prs.length && prs[0].repo === COMMONS_REPO) for (const i of IMPLEMENTATIONS) keys.add(i.lib + "|" + i.lang);
  return keys;
}

// ---------- artifacts ----------
// Where each implementation's own artifacts are: on main, the newest one of a name on its repository's
// default branch; for a PR, the newest one of a name on the PR's head commit. They use loader.js's
// ghJson, so they work in the browser only. Each answer is kept for the page's life.
const once = new Map();
const memo = (key, fn) => once.get(key) || once.set(key, fn()).get(key);
const defaultBranch = repo => memo("branch:" + repo, async () => (await ghJson(`repos/${repo}`)).default_branch);
// Every page of a GitHub list; key names the list in each response, or null when the response is the list.
async function pages(path, key, max) {
  const out = [];
  for (let page = 1; page <= max; page++) {
    const j = await ghJson(`${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
    const list = key ? j[key] : j;
    out.push(...list);
    if (list.length < 100) break;
  }
  return out;
}
// The newest unexpired artifact of one name on the repository's default branch, or null.
const artifactOnMain = (repo, name) => memo(`main:${repo}:${name}`, async () => {
  const branch = await defaultBranch(repo);
  for (let page = 1; page <= 3; page++) {
    const arts = (await ghJson(`repos/${repo}/actions/artifacts?name=${encodeURIComponent(name)}&per_page=100&page=${page}`)).artifacts;
    const hit = arts.filter(a => !a.expired && a.workflow_run && a.workflow_run.head_branch === branch)
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    if (hit || arts.length < 100) return hit || null;
  }
  return null;
});
// Every unexpired artifact the runs on one commit uploaded, newest first, each with its run's id as run.
const artifactsOnCommit = (repo, sha) => memo(`sha:${repo}:${sha}`, async () => {
  const runs = await pages(`repos/${repo}/actions/runs?head_sha=${sha}`, "workflow_runs", 3);
  const lists = await Promise.all(runs.map(async r => (await pages(`repos/${repo}/actions/runs/${r.id}/artifacts`, "artifacts", 3))
    .filter(a => !a.expired).map(a => ({ ...a, run: r.id }))));
  return lists.flat().sort((a, b) => b.created_at.localeCompare(a.created_at));
});
// The artifact of one name for an implementation's repository: on main its default branch's newest;
// for a PR box value, the newest on the head of the PR in that repository (null when none of the PRs
// is in it). Until CI on a new push uploads it, there is none: an older commit's results could be about
// other changed lines.
async function artifactFor(repo, name, source) {
  if (!source) return artifactOnMain(repo, name);
  const pr = (await prsFor(source)).find(p => p.repo === repo);
  if (!pr) return null;
  return (await artifactsOnCommit(repo, pr.pr.head.sha)).find(a => a.name === name) || null;
}

// ---------- summaries ----------
// Each check's page and the All checks page read a library's results the same way, from one summary
// per check in ../summaries/. A summary registers itself here as Checks.summaries[id] = {load, cells}:
//   load(lib, source, onUpdate) -> Promise<data>: what CI uploaded for one library. source is the PR
//     box: "" for main, or a pull request. onUpdate(data) is called as parts arrive.
//   cells(data, lang) -> {row: cell}: the grid cells of one language, keyed by All checks row
//     (tests, fuzz, lines, branches, mutants, duvet, reach, proofs, conformance).
const summaries = {};

const Checks = { REPO_RUST, REPO_ESDK, REPO_MPL, REPO_DBESDK, SPEC_REPORT, LIBRARIES, LIBRARY, IMPLEMENTATIONS, implementationsOf,
  implementationOf, ownsFile, readLibrary, writeLibrary, libraryBox, LANGUAGES, readLanguage, writeLanguage, languageBox, gridOf,
  addedLines, prChanges, isLibraryCode, scopeFor, openCheck, STATE_NAMES, cellHtml, legendHtml,
  shareCell, fmt, plural, COMMONS_REPO, parsePR, sourceHtml, fromHtml, prsFor, defaultBranch, artifactOnMain, artifactsOnCommit, artifactFor, summaries };
if (typeof module !== "undefined") module.exports = Checks;
else window.Checks = Checks;
})();
