// What every check page shares: the libraries, where each language's results for each library are,
// the Library box, the cells of the grid, and the links from one check page to another.
// Load it after ../test-servers/loader.js, whose escHtml it uses. Its names are on one global, Checks, so
// they can't clash with a page's own names.
(() => {
"use strict";
const escHtml = typeof window !== "undefined" && window.escHtml ? window.escHtml
  : s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// A check page takes the theme of the dashboard page it is a frame of (index.html's data-theme), and follows it when
// it changes.
function followTheme(doc = typeof document !== "undefined" ? document : null, top = typeof window !== "undefined" && window.parent !== window ? window.parent : null) {
  let from = null;
  try { from = top && top.document && top.document.documentElement; } catch { return false; }
  if (!doc || !from) return false;
  const copy = () => { const t = from.getAttribute("data-theme"); if (t) doc.documentElement.setAttribute("data-theme", t); };
  copy();
  if (typeof MutationObserver !== "undefined") new MutationObserver(copy).observe(from, { attributes: true, attributeFilter: ["data-theme"] });
  return true;
}
followTheme();

const REPO_RUST = "aws/aws-crypto-tools-rust";
const REPO_ESDK = "aws/aws-encryption-sdk";
const REPO_MPL = "aws/aws-cryptographic-material-providers-library";
const REPO_DBESDK = "aws/aws-database-encryption-sdk-dynamodb";
const SPEC_REPORT = "specification_compliance_report";

// The libraries, in the order every page shows them. product names the library's test server folder in commons;
// productsReady finds the ones this list doesn't name, so a new test server needs no change here. specs are the
// spec folders the library's duvet reports cover, and specRepo the repository they live in, when it is a repository of specs alone (DB-ESDK keeps its spec in its own). about says what
// the library is for, and uses names the libraries it calls, so a change to one of them can break it.
const LIBRARIES = [
  { name: "ESDK", product: "esdk", specs: ["client-apis", "data-format"], specRepo: "awslabs/aws-encryption-sdk-specification", uses: ["MPL", "Primitives"],
    about: "Encrypts and decrypts data in the AWS Encryption SDK message format." },
  { name: "MPL", product: "mpl", specs: ["framework"], specRepo: "awslabs/aws-encryption-sdk-specification", uses: ["Primitives"],
    about: "The keyrings and cryptographic materials managers (CMMs) that make and protect data keys." },
  { name: "DB-ESDK", product: "dbesdk", specs: ["dynamodb-encryption-client", "searchable-encryption", "structured-encryption"],
    uses: ["MPL", "Primitives"], about: "Encrypts and signs DynamoDB items, and makes searchable encryption beacons." },
  { name: "Primitives", product: "primitives", specs: [], uses: [],
    about: "The AES, HMAC, signing and key derivation calls the other libraries make." },
  { name: "S3EC", specs: ["s3-encryption"], specRepo: "awslabs/aws-encryption-sdk-specification", uses: [], about: "Encrypts and decrypts S3 objects on the client." },
];
const LIBRARY = Object.fromEntries(LIBRARIES.map(l => [l.name, l]));
// Every repository of specs, once.
const SPEC_REPOS = [...new Set(LIBRARIES.map(l => l.specRepo).filter(Boolean))];

// Each language's code for each library. lang is the language's name on the test servers.
//   dafny        built from the library's Dafny code, so its duvet report is the Dafny code's report
//   dirs, not    the folders its files are in, for a repository with more than one library
//   coverage     its own tests' line coverage: local-coverage-* artifacts of .lcov files
//   mutation, reach, perTest, conformance   the artifact names of those checks
//   testServerRun  the workflow file of its own repository whose runs write its product's test server reports,
//                like rust's ci.yml
//   componentMutation  the artifact names of mutation runs of single components, which the mutation
//                check reads only when there are no mutation artifacts
//   duvet        the duvet report artifact; duvetDir is the folder its paths start from, and duvetSpecs
//                the spec folders it covers when they are not the library's
//   proofs       the crate in docs/verification-status.json (Verus checks native Rust only)
// A check whose key is missing does not apply to that code. A key with no artifact applies, but has
// nothing to read yet.
// A <row>Ci field (duvetCi, linesCi, branchesCi, fuzzCi, proofsCi) names the workflow file in the code's
// repository that runs that row's check. For code built from Dafny, proofsCi is the workflow whose runs on
// the default branch verify the Dafny code, and proofsJob matches the names of its verification jobs; the
// Proofs row reads them. Every other <row>Ci is a check the dashboard doesn't read, so its cell says
// "not shown yet" (unreadCell).
// Duvet test reach needs the line of Dafny that each generated line came from. Dafny writes that only for each function.
const DAFNY_REACH = "Dafny's generated code names the line of Dafny of each function, not of each line, so a test's lines can't be matched to the Dafny lines its annotations cite.";
// Why rust's test reach can't check some test annotations: since async-trait 0.1.89, rust's line coverage drops the
// lines of an #[async_trait] method's body and keeps only those with a branch, like an if or a match guard. A rule
// whose code has no such line has no line a test could be seen to run.
const RUST_BLIND = "rust's coverage can't see the lines inside an #[async_trait] method, other than the lines that branch, like an if";
// The PR that a change's commons test server run built lang from, for lib, like "rust#179", when the change has
// another PR in that repository that the run didn't build, like rust#180. Then the cell's results are from
// rust#179, not rust#180, and it says whose. "" otherwise. links is the change's (change/links.js).
function runFrom(links, lib, lang) {
  const run = links && (links.runs || {})[lib], b = run && (run.built || {})[lang];
  if (!b || !b.pr) return "";
  const repo = b.pr.split("#")[0];
  return (links.unmeasured || []).some(u => u.kind === "unbuilt" && String(u.pr).split("#")[0] === repo && (u.langs || []).includes(lang)) ? run.from[lang] : "";
}
// Why a language's line coverage can't see the code under some annotations: the implementation's coverageBlind,
// like RUST_BLIND, or the plain fact. The grid's reach cell, view 1 and a test's tab all say it this way.
const blindWhy = (lib, lang) => (implementationOf(lib, lang) || {}).coverageBlind || `${lang}'s coverage counts no line of the code under those annotations`;
const dafnyLangs = (lib, repo, prefix, langs, more = {}) => langs.map(lang => ({ lib, lang, repo, dafny: true,
  coverage: [`local-coverage-${prefix}-${lang}`], mutation: [], reach: [], reachWhy: DAFNY_REACH, duvet: SPEC_REPORT, ...more }));
// The Primitives' Rust (Dafny) code is built into the MPL's crate, releases/rust/mpl. These are its parts
// there: its generated module and the hand-written code it calls. The Primitives count only these, and the
// MPL leaves them out (onlyIn and notIn, inside the server's library folder).
const PRIMITIVES_IN_MPL_RUST = ["src/deps/aws_cryptography_primitives", "src/deps/aws_cryptography_primitives.rs",
  ...["aes_gcm", "aes_kdf_ctr", "digest", "ecdh", "ecdsa", "hmac", "random", "rsa"].map(f => `src/${f}.rs`)];
// A Dafny library's Rust crate carries the generated code of every library it uses (the MPL, the Primitives,
// the AWS SDK clients) in src/deps. That code is theirs, so the library's coverage leaves it out.
const RUST_DEPS = ["src/deps"];
// The MPL's crate keeps its own key store in src/deps too, so it leaves out only the AWS SDK clients there.
const AWS_CLIENTS_IN_RUST = ["com_amazonaws_dynamodb", "com_amazonaws_kms"].flatMap(d => [`src/deps/${d}`, `src/deps/${d}.rs`]);
const IMPLEMENTATIONS = [
  { lib: "ESDK", lang: "c", repo: "aws/aws-encryption-sdk-c", coverage: ["local-coverage-c"], mutation: [], reach: [],
    duvetCi: "codebuild.yml", proofsCi: "proof_ci.yml" },
  { lib: "ESDK", lang: "java", repo: "aws/aws-encryption-sdk-java", coverage: ["local-coverage-esdk"], mutation: [], reach: [],
    duvetCi: "ci.yml", branchesCi: "ci.yml" },
  { lib: "ESDK", lang: "javascript", repo: "aws/aws-encryption-sdk-javascript", coverage: ["local-coverage-node", "local-coverage-browser"], mutation: [], reach: [],
    componentMutation: ["mutation-results-esdk-javascript-aws-kms-keyring"], duvetCi: "shared-ci.yml", linesCi: "shared-ci.yml" },
  { lib: "ESDK", lang: "python", repo: "aws/aws-encryption-sdk-python", coverage: ["local-coverage-esdk", "local-coverage-esdk-mpl"], mutation: [], reach: [],
    duvetCi: "ci_codebuild_batch.yml" },
  { lib: "ESDK", lang: "rust", repo: REPO_RUST, dirs: ["esdk/"], not: ["esdk/shims/"], coverage: ["local-coverage-esdk"],
    mutation: ["mutation-results-esdk"], duvet: "esdk-duvet-report", duvetDir: "esdk", reach: ["duvet-test-reach-esdk-rust"], coverageBlind: RUST_BLIND,
    perTest: ["per-test-coverage-esdk"], conformance: ["smithy-conformance-esdk"], proofs: "esdk", linesCi: "library_rust_coverage_report.yml", testServerRun: "ci.yml" },
  { lib: "ESDK", lang: "rust-cpp", repo: REPO_RUST, dirs: ["esdk/shims/aws-esdk-cpp/"], coverage: ["local-coverage-cpp-shim"], mutation: [],
    duvet: "aws-esdk-cpp-duvet-report", duvetDir: "esdk/shims/aws-esdk-cpp", duvetSpecs: ["shim"], reach: [],
    conformance: ["smithy-conformance-esdk-shims-aws-esdk-cpp"], linesCi: "library_cpp_coverage_report.yml" },
  ...dafnyLangs("ESDK", REPO_ESDK, "esdk", ["go", "net", "rust-dafny"], { proofsCi: "daily_ci.yml", proofsJob: "verification \\(AwsEncryptionSDK," })
    .map(i => i.lang === "rust-dafny" ? { ...i, notIn: RUST_DEPS } : i),
  { lib: "MPL", lang: "java-native", repo: "aws/aws-crypto-tools-java", dirs: ["mpl/"], coverage: ["local-coverage-mpl"],
    mutation: ["mutation-results-mpl"], duvet: "mpl-duvet-report", duvetDir: "mpl", reach: ["duvet-test-reach-mpl-java"],
    perTest: ["per-test-coverage-mpl"], conformance: ["smithy-conformance-mpl"] },
  { lib: "MPL", lang: "rust", repo: REPO_RUST, dirs: ["mpl/"], coverage: ["local-coverage-mpl"], mutation: ["mutation-results-mpl"],
    duvet: "mpl-duvet-report", duvetDir: "mpl", reach: ["duvet-test-reach-mpl-rust"], coverageBlind: RUST_BLIND,
    perTest: ["per-test-coverage-mpl"], conformance: ["smithy-conformance-mpl"], proofs: "mpl", linesCi: "library_rust_coverage_report.yml", testServerRun: "ci.yml" },
  // The MPL's push CI fails at startup, so its Daily CI is the one that verifies main.
  // The MPL's mutation testing runs the whole library, and some components on their own.
  ...dafnyLangs("MPL", REPO_MPL, "mpl", ["go", "java", "net", "python", "rust-dafny"],
    { proofsCi: "daily_ci.yml", proofsJob: "verification \\(AwsCryptographicMaterialProviders,", fuzzCi: "daily_ci.yml" })
    .map(i => ["java", "rust-dafny", "go", "python", "net"].includes(i.lang)
      ? { ...i, mutation: [`mutation-results-mpl-${i.lang}-whole-library`],
        componentMutation: ["aws-kms-keyring", "raw-aes-keyring"].map(c => `mutation-results-mpl-${i.lang}-${c}`) } : i)
    .map(i => i.lang === "rust-dafny" ? { ...i, localFrom: "AwsCryptographicMaterialProviders/runtimes/rust", notIn: [...PRIMITIVES_IN_MPL_RUST, ...AWS_CLIENTS_IN_RUST] } : i),
  ...dafnyLangs("DB-ESDK", REPO_DBESDK, "dbesdk", ["java", "net", "rust"], { proofsCi: "push.yml", proofsJob: "-ci-verification / verification \\(" })
    .map(i => i.lang === "rust" ? { ...i, notIn: RUST_DEPS } : i),
  { lib: "Primitives", lang: "rust", repo: REPO_RUST, dirs: ["prim/"], coverage: ["local-coverage-prim"], mutation: ["mutation-results-prim"],
    reach: [], conformance: ["smithy-conformance-prim"], proofs: "prim", linesCi: "library_rust_coverage_report.yml" },
  ...dafnyLangs("Primitives", REPO_MPL, "primitives", ["go", "java", "net", "python", "rust-dafny"],
    { proofsCi: "daily_ci.yml", proofsJob: "verification \\(AwsCryptographyPrimitives," }).map(i => ({ ...i, duvet: undefined }))
    .map(i => i.lang === "rust-dafny" ? { ...i, onlyIn: PRIMITIVES_IN_MPL_RUST } : i),
  { lib: "S3EC", lang: "go", repo: "aws/amazon-s3-encryption-client-go", coverage: [], mutation: [], reach: [] },
  { lib: "S3EC", lang: "java", repo: "aws/amazon-s3-encryption-client-java", coverage: [], mutation: [], reach: [],
    linesCi: "build.yml", branchesCi: "build.yml" },
  { lib: "S3EC", lang: "net", repo: "aws/amazon-s3-encryption-client-dotnet", coverage: [], mutation: [], reach: [] },
  { lib: "S3EC", lang: "python", repo: "aws/amazon-s3-encryption-client-python", coverage: [], mutation: [], reach: [],
    duvetCi: "duvet.yml", linesCi: "python-integ.yml" },
].sort((a, b) => a.lang.localeCompare(b.lang));

// ---------- what CI has that IMPLEMENTATIONS doesn't name yet ----------
// A new test server or a new artifact shows on every page before anyone adds it here, under its raw name.
// A language that a product's server-config.json lists and IMPLEMENTATIONS has no entry for, like a new kotlin
// server, is that library's code in that language: an entry {lib, lang, repo, discovered: true} with no checks
// of its own yet. entries are server-config.json's. Answers the languages it added.
function discoverLanguages(lib, entries) {
  const added = [];
  for (const e of entries || []) {
    const lang = e.language, url = ((e.libraryRepository || e.serverLocation) || {}).url || "";
    if (!lang || IMPLEMENTATIONS.some(i => i.lib === lib && i.lang === lang)) continue;
    const repo = (url.match(/github\.com[:/](.+?)(?:\.git)?$/) || [])[1] || "";
    IMPLEMENTATIONS.push({ lib, lang, repo, coverage: [], mutation: [], reach: [], discovered: true });
    if (!LANGUAGES.includes(lang)) { LANGUAGES.push(lang); LANGUAGES.sort(); }
    added.push(lang);
  }
  IMPLEMENTATIONS.sort((a, b) => a.lang.localeCompare(b.lang));
  return added;
}
// The artifact names a check reads, by the field of IMPLEMENTATIONS that lists them.
const ARTIFACT_FIELDS = [["local-coverage-", "coverage"], ["mutation-results-", "mutation"], ["duvet-test-reach-", "reach"],
  ["per-test-coverage-", "perTest"], ["smithy-conformance-", "conformance"]];
// An artifact of impl's repository that a check reads, which impl doesn't list, is impl's when the rest of its
// name is one of impl's folders, alone or with impl's language, like duvet-test-reach-prim-rust for prim/. In a
// repository with only impl's code, like aws-encryption-sdk-c, the library's product or the language will do.
// A longer name, like mutation-results-mpl-aws-kms-keyring, is one component's run (components.json), not the
// whole library's. names are the artifacts CI uploaded. Answers the names it added.
function discoverArtifacts(impl, names) {
  const mine = IMPLEMENTATIONS.filter(i => i.repo === impl.repo);
  const all = new Set(mine.flatMap(i => [...ARTIFACT_FIELDS.flatMap(([, f]) => i[f] || []), ...(i.componentMutation || [])]));
  const folders = (impl.dirs || []).map(d => d.replace(/\/$/, "").replace(/\//g, "-"));
  if (mine.length === 1) folders.push((LIBRARY[impl.lib] || {}).product || "", impl.lang);
  const added = [];
  for (const name of names || []) {
    const kind = ARTIFACT_FIELDS.find(([p]) => name.startsWith(p));
    if (!kind || all.has(name) || impl[kind[1]] === undefined) continue;
    const rest = name.slice(kind[0].length);
    if (!folders.some(f => f && (rest === f || rest === `${f}-${impl.lang}`))) continue;
    impl[kind[1]].push(name);
    (impl.discoveredArtifacts ??= []).push(name);
    added.push(name);
  }
  return added;
}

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

// ---------- only what a PR touches, or everything ----------
// With a PR in the PR box, every page shows only what the PR touches, or everything on the PR's branch.
// The pick holds for every page in this tab, so a cell opens its page the same way. A link can pick
// everything with ?all=1.
const ALL_KEY = "checksAll";
const readAll = () => new URLSearchParams(location.search).get("all") === "1" || sessionStorage.getItem(ALL_KEY) === "1";
const writeAll = all => all ? sessionStorage.setItem(ALL_KEY, "1") : sessionStorage.removeItem(ALL_KEY);
// The two buttons that switch it, under the CI line. none, when given, says why this page has nothing
// more to show, like a check that ran on the PR's changed lines only; then the second button is off.
function allToggleHtml(all, none = "") {
  const b = (want, on, text, off = "") => off
    ? `<button class="off" disabled title="${escHtml(off)}">${text}</button>`
    : `<button data-toggle="all" data-want="${want}"${on ? ' class="on"' : ""}>${text}</button>`;
  return `<div class="all-toggle">${b("", !all || !!none, "Changed in this PR")}${b("1", all && !none, "All code", none)}`
    + (none ? `<small>${escHtml(none)}</small>` : "") + `</div>`;
}
// What a click on el, a [data-toggle="all"] button or fold row, picks: its data-want, or for a fold row
// that only names the rows it hides, everything. Keeps the pick for the other pages.
function pickAll(el) {
  const all = el.dataset.want === undefined ? true : el.dataset.want === "1";
  writeAll(all);
  return all;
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

// ---------- draggable widths ----------
// Lets the reader drag a handle to make target wider or narrower. handle is an element, or a selector for
// a handle the page draws again and again; target is an element, or a function that finds it when a drag
// starts. from is the side of target the handle is on: "left" when dragging left makes it wider. The width
// is kept in localStorage under key, and a double-click on the handle forgets it, back to the page's
// default. set(px) puts a width on the page, null for the default; without set, it is target's
// style.width. width() is the width a drag starts from; without it, target's width on screen. min and max
// are pixels, or functions of nothing that return them.
function dragWidth(handle, target, { key, min = 120, max = Infinity, from = "right", set, width } = {}) {
  const el = () => typeof target === "function" ? target() : target;
  const put = set || (px => { el().style.width = px == null ? "" : px + "px"; });
  const saved = +localStorage.getItem(key);
  if (saved) put(saved);
  const mine = e => typeof handle === "string" ? e.target.closest(handle) : handle.contains(e.target) ? handle : null;
  const on = typeof handle === "string" ? document : handle;
  on.addEventListener("mousedown", e => {
    const h = mine(e);
    if (!h || e.button !== 0) return;
    e.preventDefault();
    const x0 = e.clientX, w0 = width ? width() : el().getBoundingClientRect().width;
    h.classList.add("drag"); document.body.classList.add("resizing");
    const move = ev => {
      const lo = typeof min === "function" ? min() : min, hi = typeof max === "function" ? max() : max;
      const px = Math.round(Math.max(lo, Math.min(hi, w0 + (from === "left" ? x0 - ev.clientX : ev.clientX - x0))));
      put(px);
      localStorage.setItem(key, px);
    };
    const up = () => {
      h.classList.remove("drag"); document.body.classList.remove("resizing");
      removeEventListener("mousemove", move); removeEventListener("mouseup", up);
    };
    addEventListener("mousemove", move); addEventListener("mouseup", up);
  });
  on.addEventListener("dblclick", e => {
    if (!mine(e)) return;
    localStorage.removeItem(key);
    put(null);
  });
}

// ---------- why a read of GitHub failed ----------
// A time like "4:11 PM", in the reader's time zone.
const resetClock = ms => new Date(ms).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
// One header of an answer: headers is a Headers, a plain object, or null.
const headerOf = (headers, name) => !headers ? null
  : typeof headers.get === "function" ? headers.get(name) : headers[name] ?? headers[name.toLowerCase()] ?? null;
// Whether an answer is GitHub's rate limit, and when it resets in ms (0 when GitHub doesn't say).
function rateOf({ status = 0, headers = null, message = "" } = {}) {
  const left = headerOf(headers, "x-ratelimit-remaining"), after = headerOf(headers, "retry-after");
  const rate = (status === 403 || status === 429) && (left === "0" || after != null || /rate limit/i.test(message));
  const reset = +headerOf(headers, "x-ratelimit-reset") * 1000 || (+after ? Date.now() + +after * 1000 : 0);
  return { rate, reset: rate ? reset : 0 };
}
// Why a read of GitHub failed, in plain words. status, headers and message (GitHub's JSON message) are GitHub's
// answer; network is true when fetch threw, so GitHub never answered.
function readWhy({ status = 0, headers = null, message = "", network = false } = {}) {
  // The extension's local server sets X-CT-Why when it answers for GitHub, like when it can't reach it.
  const own = headerOf(headers, "x-ct-why");
  if (own) return own;
  if (network) return "couldn't reach GitHub";
  if (status === 401) return "GitHub sign-in expired: sign in again";
  const { rate, reset } = rateOf({ status, headers, message });
  if (rate) return `GitHub's rate limit ran out${reset ? `; it resets at ${resetClock(reset)}` : ""}`;
  if (status === 403) return `GitHub refused the read${message ? `: ${message}` : ""}`;
  if (status === 404) return "not found on GitHub";
  if (status >= 500) return `GitHub had an error (${status}); try again`;
  return `GitHub answered ${status}${message ? `: ${message}` : ""}`;
}
// Whether a read failed because GitHub has no such file or path (404). readError keeps the status; loader.js's
// own error, off a page, keeps it too.
const notFound = e => !!e && e.status === 404;
// The Error for GitHub's answer res to a read of path: its message is readWhy's words. It keeps status, reset
// (ms, for a rate limit), and raw: GitHub's own answer, for a tooltip. rate and resetAt are for older readers.
async function readError(res, path = "") {
  const raw = res.text ? await res.text().catch(() => "") : "";
  let message = "";
  try { message = String(JSON.parse(raw).message || ""); } catch { /* not JSON */ }
  const { rate, reset } = rateOf({ status: res.status, headers: res.headers, message });
  return Object.assign(new Error(readWhy({ status: res.status, headers: res.headers, message })),
    { status: res.status, reset, raw: `GitHub ${res.status} for ${path}: ${raw.slice(0, 200)}`, ...(rate ? { rate, resetAt: reset } : {}) });
}
// The Error for a fetch that threw: GitHub never answered.
const networkError = e => Object.assign(new Error(readWhy({ network: true })), { network: true, raw: String((e && e.message) || e) });
// fetch that throws readError or networkError when the read fails.
async function ghFetch(url, init, path = url) {
  let res;
  try { res = await fetch(url, init); } catch (e) { throw networkError(e); }
  if (!res.ok) throw await readError(res, path);
  return res;
}
// The plain reason in an error, or in the words a read kept of one, like "GitHub 502 for repos/x: …".
function whyOf(x) {
  if (!x) return "";
  if (typeof x === "object" && x.status && x.message) return x.message;
  const m = String((x && x.message) || x);
  if (/^(Failed to fetch|NetworkError|fetch failed|Load failed)/i.test(m)) return readWhy({ network: true });
  if (/rate limit/i.test(m)) return /^GitHub's rate limit ran out/.test(m) ? m.replace(/ \(GitHub \d{3}[^)]*\)/, "") : "GitHub's rate limit ran out";
  const code = m.match(/\b(?:GitHub|HTTP|answered) (\d{3})\b/);
  if (code) {
    let message = "";
    try { message = String(JSON.parse(m.slice(m.indexOf(": ") + 2)).message || ""); } catch { /* no JSON */ }
    return readWhy({ status: +code[1], message });
  }
  return m.length > 120 ? m.slice(0, 119) + "…" : m;
}
// A Try again button for a read that failed. A click reloads the page: no failed read is kept (loader.js and
// the extension's server keep only good answers), so the reload asks GitHub again.
// With small set, it fits in a grid cell.
const retryHtml = (small = false) => `<button class="btn retry" data-retry=""${small ? ' style="font-size:11px;padding:0 6px;margin-top:2px"' : ""} title="Read it from GitHub again">Try again</button>`;
// The words for a read that failed, with why and a Try again button, like "Couldn't read the PR: <why>".
const unreadHtml = (what, err) => `${escHtml(what)}: ${escHtml(whyOf(err))} ${retryHtml()}`;
if (typeof document !== "undefined" && document.addEventListener) document.addEventListener("click", e => {
  const b = e.target && e.target.closest && e.target.closest("[data-retry]");
  if (!b) return;
  // A grid cell's own click opens its details, so this click stops here.
  e.preventDefault(); e.stopPropagation();
  location.reload();
}, true);

// ---------- cells ----------
// A cell is {state, text, sub, f, title}. state is one of:
//   pass  all of it passes          part  some of it (f is the share, 0 to 1)   zero  none of it yet
//   fail  something failed          warn  nothing failed, but a known bug skips some of it
//   blue  an exception              review  a person must read it, like a difference a PR documents
//   deferred  a difference tracked to fix later, which doesn't fail the check
//   gen   made from the Smithy model, so it matches by construction
//   unread  a CI job checks it, but the dashboard doesn't read its results (unreadCell)
//   none  nothing checks it         na  the check can't apply to it
//   load  still loading             err  could not be read
//   empty this library has no code in this language
//   ci    no results yet, because CI on the PR is still running (whileCi)
// A language as people say it: "net" is ".NET" and "rust-dafny" is "Rust (Dafny)". An id not listed stays as it is.
const LANG_NAMES = { c: "C", go: "Go", java: "Java", "java-native": "Java (native)", javascript: "JavaScript", dafny: "Dafny",
  net: ".NET", python: "Python", rust: "Rust", "rust-cpp": "C++", "rust-dafny": "Rust (Dafny)" };
const langName = id => LANG_NAMES[id] || id;
const STATE_NAMES = { pass: "all good", part: "partly", zero: "none yet", fail: "failed", warn: "known bugs", blue: "exception",
  review: "to review", deferred: "deferred, passes", gen: "generated", unread: "not shown yet",
  none: "no check", na: "doesn't apply", empty: "no code", load: "reading", err: "couldn't read", ci: "CI running", cant: "can't check" };
// These states say the same words in every cell, so no cell of the grid is blank.
const STATE_TEXT = { none: "no check", unread: "not shown yet", na: "doesn't apply", empty: "no code", ci: "CI running" };
// attrs goes on the <td>; a cell with sel set gets the outline of the cell the reader clicked.
function cellHtml(c, attrs = "") {
  c = c || { state: "empty" };
  const style = c.state === "part" ? ` style="--f:${(+c.f || 0).toFixed(2)}"` : "";
  const title = c.title ? ` title="${escHtml(c.title)}"` : "";
  // facts are the cell's counts as data, like {caught, notCaught}, for a reader that isn't a person: Kiro's side bar.
  const facts = c.facts ? ` data-facts="${escHtml(JSON.stringify(c.facts))}"` : "";
  // A cell that couldn't be read says why under its words, from its error, and has a Try again button.
  const why = c.state === "err" && !c.sub ? whyOf(c.error) : "";
  // A result from another PR's run says whose (runFrom), on a line of its own.
  const sub = (c.sub || why ? `<small>${escHtml(c.sub || why)}</small>` : "") + (c.run ? `<small class="run">${escHtml(c.run)}'s run</small>` : "") + (c.state === "err" ? retryHtml(true) : "");
  // A loading cell with no text keeps the height of one line. Its spinner sits on that line: the cell
  // stacks its children, so a spinner on its own would add a line.
  // A cell still reading says so, never a count it may change.
  const text = STATE_TEXT[c.state] || (c.text ? escHtml(c.text) : c.state === "load" ? "reading" : "&nbsp;");
  const main = c.state === "load" ? `<span><i class="spin"></i>${text}</span>` : text;
  return `<td ${attrs}><span class="cell v-${c.state}${c.sel ? " sel" : ""}${c.same ? " same" : ""}"${style}${title}${facts}>${main}${sub}</span></td>`;
}
// One line naming the states the cells on screen are in, in a fixed order. While every cell loads the
// line is empty, but it keeps its height, so the page under it doesn't move when the names arrive.
function legendHtml(states) {
  const order = ["pass", "part", "zero", "gen", "review", "warn", "fail", "blue", "deferred", "ci", "cant", "unread", "none", "na", "empty", "err"];
  const shown = order.filter(s => states.has(s));
  return `<div class="legend">${shown.map(s => `<span><i class="v-${s}"${s === "part" ? ' style="--f:.5"' : ""}></i>${STATE_NAMES[s]}</span>`).join("")}</div>`;
}
// A share as every page writes it: whole percent, rounded down, so 99.8% of lines is 99% and not 100%.
const pctText = (n, of) => of ? `${Math.floor((100 * n) / of)}%` : "–";
// A cell whose first line is a number, with the number as data: facts.value {n, unit, pct}, like {n: 1331, unit:
// "passed"} for "1,331 passed" or {n: 83, pct: true} for "83%". added is true when every run it counts is new to
// the PR, like "114 new runs pass". Kiro's side bar reads it, not the cell's words.
const valued = (cell, n, unit = "", pct = false, added = false) => ({ ...cell, facts: { ...cell.facts, value: { n, unit, pct, ...(added ? { added } : {}) } } });
// A cell whose second line is a count, with what it counts as data: facts.subKind {sub, kind}, like {sub: "2 known
// bugs", kind: "known bugs"}, so the side bar can say how many languages have some without reading the words. sub
// is the line it is for: a cell whose second line is replaced later keeps no kind of the old one.
const subKind = (cell, kind) => cell.sub && kind ? { ...cell, facts: { ...cell.facts, subKind: { sub: cell.sub, kind } } } : cell;
// A count of passing things as a cell: 100% passes, more is brighter, 0 is dark. facts.share keeps the two
// counts, which the daily history (test-server-common/tools/dashboard_history.js) saves.
function shareCell(n, of, title = "") {
  if (!of) return valued({ state: "zero", text: "0 to check", title, facts: { share: { n: 0, of: 0 } } }, 0, "to check");
  return valued({ state: n === of ? "pass" : n ? "part" : "zero", f: n / of, text: pctText(n, of), title: title || `${fmt(n)} of ${fmt(of)}`, facts: { share: { n, of } } }, Math.floor((100 * n) / of), "", true);
}

// ---------- the checks ----------
// All checks' rows, in order, and every check page's own row. summary names the file in summaries/ that
// fills the row, and page is the dashboard section of the row's own page. lines is 2 for a row whose
// cells have a second line. share is what a row's percent is a share of, like "83% caught".
const ROWS = [
  { id: "tests", name: "Test servers", summary: "tests", page: "test-servers", lines: 2 },
  { id: "fuzz", name: "Fuzz", summary: "fuzz", page: "fuzz", lines: 2 },
  { id: "duvet", name: "Duvet", summary: "duvet", page: "duvet", lines: 2, share: "of requirements done" },
  { id: "reach", name: "Duvet test reach", summary: "duvet", page: "duvet-test-reach", share: "of tests reach their code" },
  { id: "lines", name: "Line coverage", summary: "coverage", page: "line-coverage", share: "of lines run" },
  { id: "branches", name: "Branch coverage", summary: "coverage", page: "branch-coverage", share: "of branch sides run" },
  { id: "mutants", name: "Mutation testing", summary: "mutation", page: "mutation", share: "caught" },
  { id: "proofs", name: "Proofs", summary: "proofs", page: "proofs", lines: 2 },
  { id: "conformance", name: "Smithy conformance", summary: "conformance", page: "smithy-conformance", lines: 2 },
  { id: "examples", name: "Examples", summary: "examples", page: "examples" },
];
const ROW = Object.fromEntries(ROWS.map(r => [r.id, r]));
// The libraries whose keyrings examples/catalog.json lists. summaries/examples.test.js checks that the
// two agree.
const EXAMPLE_LIBRARIES = new Set(["ESDK", "MPL"]);
const SUMMARIES = [...new Set(ROWS.map(r => r.summary))];

// Whether a row shows for one implementation: Proofs for code Verus or Dafny checks, Smithy conformance for
// code checked against a Smithy model or generated from one, Duvet only for a library with a spec, and
// Examples only for a library that examples/catalog.json lists keyrings of. A library's block shows a row
// when it shows for some of its code; the rest of its code says "no check" there.
function applies(row, impl) {
  if (row.id === "proofs") return impl.proofs !== undefined || !!impl.proofsCi;
  if (row.id === "examples") return EXAMPLE_LIBRARIES.has(impl.lib);
  if (row.id === "conformance") return impl.conformance !== undefined || !!impl.dafny;
  if (row.id === "duvet" || row.id === "reach") return (impl.duvetSpecs || LIBRARY[impl.lib].specs).length > 0;
  return true;
}
// The rows a library's block shows: a row that applies to none of the code shown is left out, like Proofs
// for a library with no native Rust code. langs, when given, is the languages shown.
const rowsOf = (lib, langs = null) => ROWS.filter(row => implementationsOf(lib).some(impl => (!langs || langs.includes(impl.lang)) && applies(row, impl)));

// One row's cell. datas maps a summary id to what it read for the library (undefined before it starts).
function cellOf(summaries, datas, lib, lang, row) {
  const impl = implementationOf(lib, lang);
  if (!impl) return { state: "empty" };
  const data = datas[row.summary];
  if (data === undefined) return { state: "load", text: "" };
  return unreadCell(summaries[row.summary].cells(data, lang)[row.id] || { state: "load", text: "" }, impl, row.id);
}

// A workflow file of a repository, on GitHub.
const workflowUrl = (repo, file) => `https://github.com/${repo}/blob/HEAD/.github/workflows/${file}`;
// The workflow that runs a row's check on one implementation's code, when the dashboard doesn't read its
// results (IMPLEMENTATIONS' <row>Ci fields): {file, url}, or null. Dafny proofs are read, so they have none.
function unreadOf(impl, row) {
  const file = impl && impl[row + "Ci"];
  if (!file || (row === "proofs" && impl.dafny)) return null;
  return { file, url: workflowUrl(impl.repo, file) };
}
// A cell with no results, of code whose repository runs the check in a workflow the dashboard doesn't read,
// says "not shown yet" and names the workflow.
function unreadCell(cell, impl, row) {
  const w = unreadOf(impl, row);
  if (!w || !cell || (cell.state !== "none" && cell.state !== "na")) return cell;
  return { state: "unread", text: "", url: w.url,
    title: `${w.file} in ${impl.repo.split("/")[1]} runs this check. The dashboard doesn't read its results yet.` };
}

// One row's cell for a PR, against its parent's: cellOf for the PR, put next to the parent's cell with
// versusMain. mains is what the summaries read on the parent, and label is parentOf's answer or just its
// name, like "#179", for the cell's words. A summary with its own vsParent(cell, prData, parentData, lang, label)
// compares the two itself. A cell of code that the check doesn't matter for, in this PR, is faded. scope
// is prScope's, or null on main. wait is ciWaitFor's answer: a cell with no results says "CI running"
// until the PR's CI is done.
// all is the "All code" pick: every cell counts all the code, not only what the PR changes. Coverage
// counts every line of the PR's own run (everyLine). A summary with wholeRun(data, lang, rowId) says
// whether the PR has a run of the whole library; when it has none, like a mutation run of only the
// changed lines, the cell is main's run, from fulls (what the summaries read on main).
function prCellOf(summaries, datas, mains, lib, lang, row, scope, wait = null, label = "main", { all = false, fulls = null } = {}) {
  const s = summaries[row.summary];
  const fromMain = !!(scope && all && s && s.wholeRun && s.wholeRun(datas[row.summary], lang, row.id) === false);
  if (scope && all) { datas = everyLine(datas); mains = everyLine(mains); }
  const cell = fromMain ? mainRunCell(summaries, fulls, lib, lang, row)
    : whileCi(cellOf(summaries, datas, lib, lang, row), implementationOf(lib, lang), wait);
  if (!scope || cell.state === "empty") return cell;
  if (!matters(row, lib + "|" + lang, scope)) return { ...cell, same: true, title: `${cell.title ? cell.title + "\n" : ""}this PR doesn't change this code` };
  if (fromMain) return cell;
  if (s && s.vsParent && cell.state !== "load") return s.vsParent(cell, datas[row.summary], mains && mains[row.summary], lang, label);
  return versusMain(cell, mains && cellOf(summaries, mains, lib, lang, row), row, label, all);
}
// The summaries' data with coverage counting every line, not only the PR's changed lines.
const everyLine = datas => datas && datas.coverage && datas.coverage.covs
  ? { ...datas, coverage: { ...datas.coverage, covs: datas.coverage.covs.map(c => ({ ...c, changedFiles: null })) } }
  : datas;
// main's cell of a check that the PR has no whole-library run of, with "on main" under it.
function mainRunCell(summaries, fulls, lib, lang, row) {
  const cell = fulls ? cellOf(summaries, fulls, lib, lang, row) : { state: "load", text: "" };
  if (!SAME.has(cell.state)) return cell;
  return { ...cell, sub: "on main", title: `${cell.title ? cell.title + "\n" : ""}main's run: this PR has no run of the whole library` };
}

// The rows of a library's block for a PR: the rows that matter for some of the languages shown, and
// how many of its rows are left out. scope is prScope's, or null on main, which shows them all.
function prRowsOf(lib, langs, scope) {
  const rows = rowsOf(lib, langs);
  if (!scope) return { rows, hidden: 0 };
  const shown = rows.filter(row => langs.some(l => implementationOf(lib, l) && matters(row, lib + "|" + l, scope)));
  return { rows: shown, hidden: rows.length - shown.length };
}

// ---------- the grid ----------
// All checks and every check page draw their grids with gridHtml, so a grid looks and clicks the same at
// every layer: a column per language and a block of rows per library.
//   langs   the languages, in column order
//   lang    the language that the Language box picks, or ""
//   named   whether each block starts with its library's name; a page leaves the names out when the
//           Library box picks the library
//   blocks  [{lib, rows, pick}]. pick is false for a block named after something that isn't a library,
//           like a component, so a click on its name picks nothing. Each row is one of
//             {label, cells, depth, lines, attrs, title}
//               cells  one {cell, attrs} per language, drawn with cellHtml
//               depth  0 for a check's own row, 1 for a part of it, like one feature of the test servers
//               lines  2 when its cells have a second line, so a loading cell is as tall as a loaded one
//               attrs  more attributes for the row's name, like data-open
//             {heading, depth}  a name over the rows under it, like a group of features
//             {fold, depth, attrs}  a line in place of rows that are hidden, which a click can show
//   marks   language -> words: a ⚠ after that language's name, with the words as its tooltip
//   scores  whether each language's name says how many of its checks pass, like "5 of 6 pass", as wpt.fyi does. Of
//           the cells that pass or need a look: one still reading, or with no verdict, isn't scored.
const SCORED = { pass: true, gen: true, fail: false, err: false, part: false, warn: false, review: false };
function gridHtml({ langs, lang = "", named = true, blocks, marks = {}, scores = false }) {
  const states = new Set();
  const span = langs.length + 1;
  const mark = l => marks[l] ? ` <span class="mark" title="${escHtml(marks[l])}">⚠\uFE0E</span>` : "";
  const scoreOf = i => { const cs = blocks.flatMap(b => b.rows.filter(r => r.cells).map(r => (r.cells[i] || {}).cell)).filter(c => c && c.state in SCORED);
    return cs.length ? `<span class="score">${cs.filter(c => SCORED[c.state]).length} of ${cs.length} pass</span>` : ""; };
  const score = l => scores ? scoreOf(langs.indexOf(l)) : "";
  const head = langs.map(l => l === lang
    ? `<th data-pick-lang="" class="on" title="Show every language">${escHtml(l)}${mark(l)}${score(l)}</th>`
    : `<th data-pick-lang="${escHtml(l)}" title="Show only ${escHtml(l)}">${escHtml(l)}${mark(l)}${score(l)}</th>`).join("");
  let h = `<table class="grid"><thead><tr><th></th>${head}</tr></thead><tbody>`;
  for (const b of blocks) {
    const pick = b.pick === false ? "" : ` data-pick-lib="${escHtml(b.lib)}" title="Show only ${escHtml(b.lib)}"`;
    if (named) h += `<tr><th class="group" colspan="${span}"${pick}>${escHtml(b.lib)}</th></tr>`;
    for (const r of b.rows) {
      const d = `d${(named ? 1 : 0) + (r.depth || 0)}`;
      if (r.heading) { h += `<tr><th class="heading ${d}" colspan="${span}">${escHtml(r.heading)}</th></tr>`; continue; }
      // The fold's words wrap inside the grid, so a long one doesn't widen it and move what is beside it.
      if (r.fold) { h += `<tr><th class="hidden-rows ${d}" colspan="${span}" ${r.attrs || ""}><div class="fit">${escHtml(r.fold)}</div></th></tr>`; continue; }
      const title = r.title ? ` title="${escHtml(r.title)}"` : "";
      h += `<tr${r.lines === 2 ? ' class="two"' : ""}><th class="${d}"${r.attrs ? " " + r.attrs : ""}${title}>${escHtml(r.label)}</th>`;
      r.cells.forEach(({ cell, attrs = "" }, i) => {
        states.add(cell.state);
        h += cellHtml(cell, cell.state === "empty" ? "" : `data-lib="${escHtml(b.lib)}" data-lang="${escHtml(langs[i])}" ${attrs}`);
      });
      h += "</tr>";
    }
  }
  return h + "</tbody></table>" + legendHtml(states);
}
// Clicks on a grid that gridHtml drew, inside el. A language's column head calls pickLang with that
// language, or with "" when the Language box already picks it. A library's name calls pickLib. A cell
// calls cell(td) and a row's name calls row(th), so the page reads the attributes it gave them.
function gridClicks(el, { pickLang, pickLib, cell, row }) {
  el.addEventListener("click", e => {
    const t = e.target.closest("[data-pick-lang], [data-pick-lib], .grid td[data-lib], .grid tbody th[data-open]");
    if (!t) return;
    if ("pickLang" in t.dataset) pickLang(t.dataset.pickLang);
    else if ("pickLib" in t.dataset) pickLib(t.dataset.pickLib);
    else if (t.tagName === "TD") { if (cell) cell(t); }
    else if (row) row(t);
  });
}

// What a page shows under its grid for one library and language starts with this: their names, then
// where the numbers come from, as links.
// The name is left out when the Library and Language boxes already pick that library and language.
const detailHeadHtml = (lib, lang, sources = []) => {
  const picked = typeof location !== "undefined" && typeof sessionStorage !== "undefined" && readLibrary() === lib && readLanguage() === lang;
  return (picked ? "" : `<h2 class="detail-head">${escHtml(lib)} · ${escHtml(lang)}</h2>`)
    + (sources.length ? `<div class="note">${sources.join(" · ")}</div>` : "");
};
// What a check page shows for code whose check runs in a workflow the dashboard doesn't read: one line
// naming the workflow, with a link. "" for other code.
function unreadNoteHtml(lib, lang, row) {
  const impl = implementationOf(lib, lang), w = unreadOf(impl, row);
  return w ? `<div class="note"><a href="${escHtml(w.url)}" target="_blank">${escHtml(w.file)} ↗</a> in ${escHtml(impl.repo.split("/")[1])} runs this check. The dashboard doesn't read its results yet.</div>` : "";
}
// A link to one commit, as repository@sha7.
const commitHtml = (repo, sha) =>
  `<a href="https://github.com/${escHtml(repo)}/commit/${escHtml(sha)}" target="_blank">${escHtml(repo.split("/")[1])}@${escHtml(String(sha).slice(0, 7))}</a>`;
// A link to one CI run, with how long ago it ran: run is {url, at, name}.
const runHtml = run => `<a href="${escHtml(run.url || "")}" target="_blank">${escHtml(run.name || "CI run")}</a>`
  + (run.at && typeof ago === "function" ? ` ${escHtml(ago(run.at))}` : "");
const fmt = n => (+n || 0).toLocaleString("en-US");
const plural = (n, one, many = one + "s") => `${fmt(n)} ${n === 1 ? one : many}`;
// Counts as one line, leaving out the zeros: [[83, "passed"], [0, "failed"], [5, "skipped"]] is
// "83 passed · 5 skipped".
const countsText = parts => parts.filter(([n]) => n).map(([n, words]) => `${fmt(n)} ${words}`).join(" · ");

// ---------- the PR box ----------
const COMMONS_REPO = "aws/aws-crypto-tools-commons";
// A pull request from a URL, owner/repo#N, or #N for commons: {repo, n}, or null.
function parsePR(text) {
  const t = String(text || "").trim();
  const m = t.match(/github\.com\/([^/\s]+\/[^/\s]+)\/pull\/(\d+)/) || t.match(/^(?:([\w.-]+\/[\w.-]+))?#(\d+)$/);
  return m ? { repo: m[1] || COMMONS_REPO, n: +m[2] } : null;
}
// The bar's source line, the same on every check page: "main" or a link to the PR.
function sourceHtml(source) {
  if (!source) return "main";
  const pr = parsePR(source);
  if (!pr) return escHtml(source);
  return `<a href="https://github.com/${escHtml(pr.repo)}/pull/${pr.n}" target="_blank">${escHtml(pr.repo.split("/")[1])}#${pr.n}</a>`;
}
// The API types page's source line: sourceHtml, then how old the run is that made the page, linking to it.
// run is {url, at, title}.
function fromHtml(source, run = null) {
  if (!run || !run.at) return sourceHtml(source);
  const age = typeof ago === "function" ? ago(run.at) : run.at;
  return `${sourceHtml(source)} · <a href="${escHtml(run.url || "")}" target="_blank"${run.title ? ` title="${escHtml(run.title)}"` : ""}>${escHtml(age)}</a>`;
}
// The PRs that a PR description's Test-Server-Override line names, in the last code block: [{repo, n}].
function overridesOf(body) {
  const blocks = [...String(body || "").matchAll(/```[^\n]*\n([\s\S]*?)```/g)];
  const line = blocks.length && blocks[blocks.length - 1][1].match(/Test-Server-Override:([^\n]*)/);
  return line ? [...line[1].matchAll(/([\w.-]+\/[\w.-]+)#(\d+)/g)].map(m => ({ repo: m[1], n: +m[2] })) : [];
}
// The pull requests a PR box value is about: the PR, and for a commons PR also the language PRs its
// Test-Server-Override line names. [{repo, n, pr}], where pr is GitHub's pull request. [] for main.
// A named PR that is merged or closed is left out, because its code is on main already, or never will be.
// staleOverridesFor lists those.
// Uses loader.js's ghJson, so it works in the browser only.
const prsOnce = new Map();
const isDone = pr => !!pr.merged_at || pr.state === "closed";
function readPrs(source) {
  const want = parsePR(source);
  if (!want) return Promise.resolve({ prs: [], stale: [] });
  const key = want.repo + "#" + want.n;
  if (!prsOnce.has(key)) prsOnce.set(key, (async () => {
    const pr = await ghJson(`repos/${want.repo}/pulls/${want.n}`);
    if (want.repo !== COMMONS_REPO) return { prs: [{ ...want, pr }], stale: [] };
    const named = await Promise.all(overridesOf(pr.body).map(async p => ({ ...p, pr: await ghJson(`repos/${p.repo}/pulls/${p.n}`) })));
    return { prs: [{ ...want, pr }, ...named.filter(p => !isDone(p.pr))], stale: named.filter(p => isDone(p.pr)) };
  })());
  return prsOnce.get(key);
}
const prsFor = source => readPrs(source).then(r => r.prs);
// The PRs that a commons PR's Test-Server-Override line names that are merged or closed: [{repo, n, pr}].
const staleOverridesFor = source => readPrs(source).then(r => r.stale);

// ---------- the PR's CI checks ----------
const FAILED = new Set(["failure", "timed_out", "cancelled", "action_required", "startup_failure", "stale"]);
// What the CI checks on one PR's head say: {failed: [check], running, total}. A rerun adds a check run with
// the same name, so the newest one of each name counts.
function ciOf(checkRuns) {
  const latest = new Map();
  for (const c of checkRuns) if (!latest.has(c.name) || c.id > latest.get(c.name).id) latest.set(c.name, c);
  const runs = [...latest.values()];
  return { failed: runs.filter(c => FAILED.has(c.conclusion)), running: runs.filter(c => c.status !== "completed").length, total: runs.length };
}
// The status line for a PR's checks: {good, text, sub, title}. prs is [{name, ci}], the PR first. With
// more than one PR, sub says how many of them have a failed check, and title lists each one's.
function ciLine(prs) {
  const failed = prs.reduce((t, p) => t + p.ci.failed.length, 0), running = prs.reduce((t, p) => t + p.ci.running, 0);
  const total = prs.reduce((t, p) => t + p.ci.total, 0);
  const bad = prs.filter(p => p.ci.failed.length);
  const title = prs.flatMap(p => p.ci.failed.map(c => `${p.name}: ${c.name}`)).join("\n");
  if (failed) return { good: false, text: `✗ ${plural(failed, "check")} failed`, sub: prs.length > 1 ? `in ${plural(bad.length, "PR")}` : "", title };
  if (running) return { good: null, text: `${plural(running, "check")} still running`, sub: "", title: "" };
  return { good: true, text: total ? `✓ All ${fmt(total)} checks pass` : "No checks ran", sub: prs.length > 1 ? `in ${plural(prs.length, "PR")}` : "", title: "" };
}
// The CI checks on the head of each PR that a PR box value is about: [{name, ci}].
const ciFor = source => memo("ci:" + source, async () => Promise.all((await prsFor(source)).map(async p =>
  ({ name: `${p.repo.split("/")[1]}#${p.n}`, ci: ciOf(await pages(`repos/${p.repo}/commits/${p.pr.head.sha}/check-runs`, "check_runs", 30)) }))));
// ---------- whether a PR's CI is done ----------
// A PR's checks can all be green while its CI hasn't run yet: a new push's CI workflow waits in a queue
// behind the last push's, and the commit has only the few checks of other workflows. So a page asks
// GitHub's workflow runs on the commit, not its check runs, whether CI is done.
// CI_WORKFLOW names the workflow that builds and tests each repository's code. Until that workflow has a
// run on a commit, CI on the commit hasn't started. A repository not listed counts as done once every
// run on the commit has finished.
const CI_WORKFLOW = { [REPO_RUST]: "CI", "aws/aws-crypto-tools-java": "CI" };
// Whether CI on one commit of repo is done, from the workflow runs on it: {done, waiting, never}. waiting
// counts the runs not finished, and the CI workflow when it has no run yet.
// never says why the CI workflow will not run on the commit, or is "": every run on the commit finished
// over SETTLED_MS ago and none is the CI workflow's, so nothing is queued. (GitHub can add a push's runs
// a little apart, so a commit whose runs just finished may still get one.) GitHub names a run by its file
// when it can't load the workflow, so a failed run named .github/workflows/<file> means the file didn't
// load. Otherwise the push came before the CI workflow was on the branch, like a branch made before main
// added it.
const SETTLED_MS = 10 * 60 * 1000;
function ciDone(runs, repo, now = Date.now()) {
  const open = runs.filter(r => r.status !== "completed").length;
  const name = CI_WORKFLOW[repo];
  const missing = name && !runs.some(r => r.name === name) ? 1 : 0;
  const broken = runs.find(r => String(r.name).startsWith(".github/workflows/") && r.conclusion === "failure");
  const settled = runs.every(r => now - Date.parse(r.updated_at) > SETTLED_MS);
  const never = !missing || open || !runs.length || !settled ? ""
    : broken ? `GitHub couldn't load ${broken.name}, so CI didn't run on this commit`
    : `CI didn't run on this commit: the branch may be older than its ${name} workflow. Merge the base branch into it.`;
  return { done: !open && !missing, waiting: open + missing, never };
}
// CI on the head of each PR that a PR box value is about: Map(repo -> {done, waiting, url}), where url is
// the PR's checks tab. An empty Map for main.
const ciWaitFor = source => memo("wait:" + source, async () => new Map(await Promise.all((await prsFor(source)).map(async p => {
  const runs = await pages(`repos/${p.repo}/actions/runs?head_sha=${p.pr.head.sha}`, "workflow_runs", 10);
  return [p.repo, { ...ciDone(runs, p.repo), url: `https://github.com/${p.repo}/pull/${p.n}/checks` }];
}))));
// A cell with no results ("not set up") while CI on its repository's PR is still running says "CI
// running" instead: the results may be on their way. impl is the cell's code, and wait is ciWaitFor's Map,
// or null on main.
// When CI will not run on the commit (ciDone's never), the cell says why in its tooltip instead.
function whileCi(cell, impl, wait) {
  const w = wait && impl && wait.get(impl.repo);
  if (!w || w.done || !cell || cell.state !== "none") return cell;
  if (w.never) return { ...cell, title: w.never };
  return { state: "ci", text: "", title: `CI on this PR is still running: ${plural(w.waiting, "workflow")} not finished` };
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
// The lines of code that one file's patch adds or changes: addedLines without the blank lines and the lines
// that are only a comment (//, # and a space, or a line inside a /* */ block), which no coverage tool counts.
// A line that starts with *, like a long expression's "* self.factor", is code unless it is inside a block.
// A hunk can start inside a block it doesn't show: it is inside one when a */ closes before any /* opens.
// A /* or */ inside a string, like "src/**/*.rs", opens or closes nothing.
// In a .rs file, a declaration is no code either: use, mod, const and static items, attributes, struct and enum
// bodies, impl heads and lines of only brackets. Rust's coverage counts none of them.
// const and static are items, but a const fn is code. mod is an item only as "mod x;": "mod x {" opens code.
const RUST_ITEM = /^(pub(\([^)]*\))?\s+)?(use\b|mod\s+\w+\s*;|extern\s+crate\b|(const|static)\s+(?!(unsafe\s+|async\s+|extern\s+"[^"]*"\s+)*fn\b))/;
const RUST_BODY = /^(pub(\([^)]*\))?\s+)?(struct|enum)\b/;
const RUST_DECL = /^(#!?\[.*\]|(unsafe\s+)?impl\b.*\{|(pub(\([^)]*\))?\s+)?mod\s+\w+\s*\{)$/;
// A line of only brackets and punctuation, like "&[" or "});", in any language. No coverage tool counts one.
const ONLY_BRACKETS = /^[&{}()[\];,]+$/;
// Which of these consecutive lines are code, as true or false. inBlock says the first line is inside a /* */ block.
// The one rule of "is it code": addedCode reads it for a patch, and codeLines for a whole file.
function codeFlags(lines, rust, inBlock = false) {
  const texts = lines.map(t => t.replace(/"(?:[^"\\]|\\.)*"/g, '""'));
  // In rust, the closer that ends a multi-line item: ";" for use, const and static, "}" for a struct or enum body.
  // depth counts the open braces of a struct or enum body.
  let item = "", depth = 0;
  const braces = s => (s.match(/\{/g) || []).length - (s.match(/\}/g) || []).length;
  return texts.map(t => {
    const s = t.trim();
    let comment;
    if (inBlock) { comment = true; if (t.includes("*/")) inBlock = /\/\*/.test(t.slice(t.lastIndexOf("*/") + 2)); }
    else if (/^\s*\/\*/.test(t)) { comment = true; inBlock = !t.slice(t.indexOf("/*") + 2).includes("*/"); }
    else { comment = /^\s*($|\/\/|#(\s|$)|@\w)/.test(t); if (t.includes("/*") && !t.slice(t.lastIndexOf("/*")).includes("*/")) inBlock = true; }
    // A line of only brackets can close a rust item, like "};" after "use std::{", so the item is read first.
    if (rust && !comment) {
      if (item === ";") { comment = true; if (s.endsWith(";")) item = ""; }
      else if (item === "}") { comment = true; depth += braces(s); if (depth <= 0) item = ""; }
      else if (RUST_ITEM.test(s)) { comment = true; if (!s.endsWith(";")) item = ";"; }
      else if (RUST_BODY.test(s)) { comment = true; depth = braces(s); if (depth > 0) item = "}"; }
      else if (RUST_DECL.test(s)) comment = true;
    }
    return !comment && !ONLY_BRACKETS.test(s);
  });
}
// The line numbers of a whole file's code, by codeFlags.
function codeLines(text, path = "") {
  const out = new Set();
  codeFlags(String(text).split("\n"), /\.rs$/.test(path)).forEach((code, k) => { if (code) out.add(k + 1); });
  return out;
}
function addedCode(patch, path = "") {
  const out = new Set(), rust = /\.rs$/.test(path);
  let n = 0, hunk = [];
  const flush = () => {
    const texts = hunk.map(x => x.text.replace(/"(?:[^"\\]|\\.)*"/g, '""')), close = texts.findIndex(t => t.includes("*/")), open = texts.findIndex(t => t.includes("/*"));
    const inBlock = close >= 0 && (open < 0 || close < open || (close === open && texts[close].indexOf("*/") < texts[close].indexOf("/*")));
    codeFlags(hunk.map(x => x.text), rust, inBlock).forEach((code, i) => { if (hunk[i].added && code) out.add(hunk[i].n); });
    hunk = [];
  };
  for (const line of String(patch).split("\n")) {
    const h = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (h) { flush(); n = +h[1]; }
    else if (line.startsWith("+")) hunk.push({ n: n++, text: line.slice(1), added: true });
    else if (line.startsWith(" ")) hunk.push({ n: n++, text: line.slice(1), added: false });
  }
  flush();
  return out;
}
// The lines one of prsFor's PRs adds or changes: Map(path -> Set of line numbers), or null for a file
// whose patch GitHub left out.
const prChanges = p => memo(`changes:${p.repo}#${p.n}`, async () =>
  new Map((await prFileList(p)).map(f => [f.filename, typeof f.patch === "string" ? addedLines(f.patch) : null])));

// Whether a changed file is code that a library ships: a source file outside the folders of tests, test
// servers, examples and benchmarks.
const SOURCE_FILE = /\.(rs|java|kt|py|js|mjs|ts|go|cs|c|h|cc|cpp|hpp|dfy|smithy)$/;
// A folder named like these, or hidden like .github, holds code that no library ships: tests, test servers,
// examples, benchmarks, CI scripts and this dashboard.
const NOT_SHIPPED = /(^|\/)([\w-]*test-server[\w-]*|tests?|test-?vectors|examples?|benches|benchmarks?|fuzz|scripts?|dashboard|\.[\w.-]+)\/|_test\.go$/i;
const isLibraryCode = f => SOURCE_FILE.test(f) && !NOT_SHIPPED.test(f);

// The code whose own tests ran on one of prsFor's PRs: CI uploaded its coverage, mutation or test reach
// results for the PR's head. A change to the MPL runs the ESDK's tests too, because the ESDK uses the MPL.
// Duvet and Smithy conformance reports don't count, because CI writes them for every library.
async function testedOn(p, impls) {
  let names;
  try { names = new Set((await artifactsOnCommit(p.repo, p.pr.head.sha)).map(a => a.name)); } catch { return []; }
  return impls.filter(i => [...i.coverage, ...(i.mutation || []), ...(i.reach || []), ...(i.perTest || [])].some(n => names.has(n)));
}

// The code a PR box value is about, as a Set of "library|language" keys, or null for main (all of it):
// the code in the PR's repository and in the repositories of the PRs its Test-Server-Override line names.
// In each repository, that is the code whose source files the PR changes, and the code whose tests its CI ran.
// A PR that changes only tests, test servers or examples is about the code whose folders hold them.
// One that changes no library's folder, like a CI change, is about all of the repository's code.
// A commons PR that names no PRs changes the tests every language runs, so it is about all of it.
const scopeFor = async source => { const s = await prScope(source); return s && s.all; };

// ---------- the test servers in commons ----------
// Every top-level folder of commons with a test-server/config/server-config.json is a library's test server, so a
// new one, like s3ec's, shows on every page and in the change view without being named in LIBRARIES. The folder is
// the product of the library whose product it already is, else of the library whose name it spells without case or
// dashes (S3EC for s3ec), else of a new library named by the folder in capitals, whose languages come from its
// server-config.json. It reads commons main and, for a commons PR, the PR's head, so a PR that adds a test server
// shows it. Every page and the change's read wait for it before they read a library's tests. A failed read adds none.
const productKey = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");
function addProduct(folder) {
  const lib = LIBRARIES.find(l => l.product === folder) || LIBRARIES.find(l => !l.product && productKey(l.name) === productKey(folder));
  if (lib) { lib.product = folder; return lib; }
  const l = { name: folder.toUpperCase(), product: folder, specs: [], uses: [], discovered: true,
    about: `Found in commons as ${folder}/test-server, with no name of its own yet.` };
  LIBRARIES.push(l); LIBRARY[l.name] = l;
  return l;
}
// The folders at ref that hold a test server and that no library has as its product yet.
async function newProductsAt(ref) {
  const known = new Set(LIBRARIES.map(l => l.product).filter(Boolean));
  const dirs = (await ghJson(`repos/${COMMONS_REPO}/contents?ref=${encodeURIComponent(ref)}`))
    .filter(e => e.type === "dir" && !e.name.startsWith(".") && !known.has(e.name)).map(e => e.name);
  const config = d => `repos/${COMMONS_REPO}/contents/${d}/test-server/config/server-config.json?ref=${encodeURIComponent(ref)}`;
  const has = await Promise.all(dirs.map(d => ghJson(config(d)).then(() => true, () => false)));
  return dirs.filter((d, i) => has[i]);
}
// Each folder list is read once; one that failed, like on a rate limit, is read again by the next caller.
const productReads = new Map();
const readProducts = (key, fn) => productReads.get(key) || productReads.set(key, fn().catch(() => { productReads.delete(key); })).get(key);
async function addProductsAt(ref) {
  for (const folder of await newProductsAt(ref)) {
    const lib = addProduct(folder);
    if (implementationsOf(lib.name).length) continue;
    try { discoverLanguages(lib.name, JSON.parse(await ghRaw(COMMONS_REPO, `${folder}/test-server/config/server-config.json`, ref)).entries || []); }
    catch { /* the library shows once its tests are read */ }
  }
}
function productsReady(source = "") {
  const main = readProducts("main", () => addProductsAt("main"));
  if (!parsePR(source)) return main;
  return readProducts(source, async () => {
    await main;
    const prs = await prsFor(source).catch(() => []);
    for (const p of prs.filter(x => x.repo === COMMONS_REPO)) await addProductsAt(p.pr.head.sha);
  });
}

// The same as scopeFor, split in two: {changed, tested, all}, each a Set of "library|language" keys, or null
// for main. changed is the code the PR changes; tested is the other code whose tests its CI ran, like the
// ESDK for an MPL change. A commons PR changes the tests every language runs, so all of its code is changed.
const scopes = new Map();
function prScope(source) {
  if (!source || !parsePR(source)) return Promise.resolve(null);
  if (!scopes.has(source)) scopes.set(source, (async () => {
    // A commons PR is about every test server's code, so the test servers must be known first.
    const [prs] = await Promise.all([prsFor(source), productsReady(source)]);
    const changed = new Set(), tested = new Set();
    // Each PR's code is read at the same time, and added in the PRs' order.
    const each = await Promise.all(prs.map(async p => {
      const impls = IMPLEMENTATIONS.filter(i => i.repo === p.repo);
      if (!impls.length) return null;
      const [list, ran] = await Promise.all([prFileList(p), testedOn(p, impls)]);
      const files = list.map(f => f.filename);
      const changing = test => impls.filter(i => files.some(f => ownsFile(i, f) && test(f)));
      return { about: [changing(isLibraryCode), changing(() => true), impls].find(l => l.length), ran };
    }));
    for (const e of each.filter(Boolean)) {
      for (const i of e.about) changed.add(i.lib + "|" + i.lang);
      for (const i of e.ran) tested.add(i.lib + "|" + i.lang);
    }
    if (!changed.size && prs.length && prs[0].repo === COMMONS_REPO) for (const i of IMPLEMENTATIONS) changed.add(i.lib + "|" + i.lang);
    for (const k of changed) tested.delete(k);
    return { changed, tested, all: new Set([...changed, ...tested]) };
  })());
  const got = scopes.get(source);
  got.catch(() => scopes.delete(source));
  return got;
}

// ---------- a PR against its parent ----------
// What a PR's results are compared with: its parent, the branch it merges into. {source, label}, where
// source is the PR box value that reads the parent's results ("" for main) and label is its name in the
// page's words. A PR into the default branch has main as its parent. A PR stacked on another PR, whose
// base branch is that PR's head branch, has that PR: {source: "owner/repo#179", label: "rust#179"}. A base
// branch that no open PR has as its head falls back to main, with fallback set and title saying why.
// null on main.
const parentOf = source => !parsePR(source) ? Promise.resolve(null) : memo("parent:" + source, async () => {
  const [p] = await prsFor(source);
  const base = p.pr.base.ref;
  if (base === await defaultBranch(p.repo)) return { source: "", label: "main" };
  const owner = p.repo.split("/")[0];
  const [under] = await ghJson(`repos/${p.repo}/pulls?head=${owner}:${encodeURIComponent(base)}&state=open&per_page=5`);
  if (under) return { source: `${p.repo}#${under.number}`, label: shortName(`${p.repo}#${under.number}`) };
  return { source: "", label: "main", fallback: true, title: `Compared with main: the base branch ${base} has no open PR.` };
});

// ---------- a PR against main ----------
// Which checks matter for a PR's code. Test servers and fuzz run every library together, so a change to
// one can break another: they matter for code the PR changes and for code its CI only tested. The other
// checks look at the changed code itself, so they matter only for code the PR changes.
const ACROSS = new Set(["tests", "fuzz"]);
const matters = (row, key, scope) => !scope || scope.changed.has(key) || (ACROSS.has(row.id) && scope.tested.has(key));

// A PR's cell next to its parent's cell of the same check, library and language. A result that the parent
// has too is faded and says so; one that differs says what the parent had. Cells still loading, or with no
// parent to compare, stay as they are.
// A PR's coverage, mutation and test reach count only its changed lines, and main's count all of them, so
// those rows have nothing to compare. With "All code" (all), coverage counts every line on both sides, so
// it is compared too.
const SAME = new Set(["pass", "part", "zero", "warn", "fail", "blue", "review", "deferred", "gen", "unread"]);
const COMPARED = new Set(["tests", "fuzz", "duvet", "conformance", "proofs"]);
const COUNTED = new Set(["tests"]);
const EVERY_LINE = new Set(["lines", "branches"]);
// parent is the parent's label, like "#179", or parentOf's answer, whose title, when it fell back to main,
// goes in the cell's tooltip.
function versusMain(cell, main, row, parent = "main", all = false) {
  const compared = COMPARED.has(row.id) || (all && EVERY_LINE.has(row.id));
  if (!main || !compared || !SAME.has(cell.state) || !SAME.has(main.state)) return cell;
  const label = typeof parent === "string" ? parent : parent.label, why = typeof parent === "string" ? "" : parent.title || "";
  const title = t => `${cell.title ? cell.title + "\n" : ""}${t}${why ? "\n" + why : ""}`;
  // A share like 45% differs when its number does. So does a test server cell's count of tests.
  const sameText = (cell.state !== "part" && !COUNTED.has(row.id)) || cell.text === main.text;
  if (cell.state === main.state && (cell.sub || "") === (main.sub || "") && sameText)
    return { ...cell, same: true, sub: `same as ${label}`, title: title(`${label} has the same result`) };
  const was = `${main.text}${main.sub ? `, ${main.sub}` : ""}`;
  // The second line has to fit one line of the cell. When both count the same thing, it is the change,
  // like "+2 known bugs"; else it is what main had, like "main: all good". The title has both in full.
  const num = s => +String(s).match(/^[\d,]+/)[0].replace(/,/g, "");
  const unit = s => s.replace(/^[\d,]+\s*/, "").replace(/s$/, "");
  const counted = s => /^[\d,]+ /.test(s || "");
  // A cell leaves out a count of 0, like "0 known bugs", so a missing second line counts 0 of the other's.
  const of = counted(cell.sub) ? cell.sub : main.sub;
  const n = s => counted(s) ? num(s) : s ? NaN : 0;
  const delta = counted(of) && (!cell.sub || !main.sub || unit(cell.sub) === unit(main.sub)) ? n(cell.sub) - n(main.sub) : 0;
  // When the second lines match, the change is in the count of the first, like 1,331 passed against 1,211.
  // Both cells' facts hold that count as a number when their summary made one (valued); old data has only words.
  const words = s => s.replace(/^[\d,]+\s*/, "");
  const cv = (cell.facts || {}).value, mv = (main.facts || {}).value;
  const counts = cv && mv ? (!cv.pct && !mv.pct && cv.unit === mv.unit ? cv.n - mv.n : 0)
    : counted(cell.text) && counted(main.text) && words(cell.text) === words(main.text) ? num(cell.text) - num(main.text) : 0;
  const sign = d => d > 0 ? "+" : "−";
  const sub = delta ? `${sign(delta)}${plural(Math.abs(delta), unit(of))}`
    : counts ? `${fmt(Math.abs(counts))} ${counts > 0 ? "more" : "fewer"} than ${label}`
    : `${label}: ${main.state === "part" ? main.text : STATE_NAMES[main.state]}`;
  // n is the change since main of what the first line counts, like 120 for 1,331 passed against 1,211, so a
  // reader like Kiro's side bar needn't read it back out of the words. null when the sub says the change of
  // something else, like "+2 known bugs".
  const since = delta ? (unit(of) === unit(words(cell.text)) ? delta : null) : counts || null;
  const out = { ...cell, sub, title: title(`this PR: ${cell.text}${cell.sub ? `, ${cell.sub}` : ""}\n${label}: ${was}`), facts: { ...cell.facts, versus: { label, was, n: since } } };
  // A change in the second line's count, like "+2 known bugs", counts known bugs.
  return delta ? subKind(out, `${unit(of)}s`) : out;
}
// The names the team says for each repository, like "rust#211" for aws/aws-crypto-tools-rust#211.
const REPO_NAMES = { "aws-crypto-tools-commons": "commons", "aws-crypto-tools-rust": "rust", "aws-cryptographic-material-providers-library": "MPL",
  "aws-encryption-sdk": "ESDK", "aws-encryption-sdk-javascript": "ESDK-JS", "aws-encryption-sdk-java": "ESDK-Java", "aws-encryption-sdk-python": "ESDK-Python",
  "aws-encryption-sdk-c": "ESDK-C", "aws-database-encryption-sdk-dynamodb": "DB-ESDK", "aws-crypto-tools-java": "java" };
// A repository's short name, and "rust#211" for "owner/repo#211".
const shortName = repo => { const r = String(repo).split("#")[0].split("/").pop(); const n = String(repo).split("#")[1]; return (REPO_NAMES[r] || r) + (n ? "#" + n : ""); };
// The parent's label from parentOf's answer: "main" while it is read and on main.
const labelOf = parent => parent ? parent.label : "main";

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
// The CI runs on one commit.
const runsOnCommit = (repo, sha) => memo(`runs:${repo}:${sha}`, () => pages(`repos/${repo}/actions/runs?head_sha=${sha}`, "workflow_runs", 3));
// One page of 100 of the repository's artifacts, newest first, shared by every commit of the repository.
const artifactPage = (repo, page) => memo(`arts:${repo}:${page}`, async () => (await ghJson(`repos/${repo}/actions/artifacts?per_page=100&page=${page}`)).artifacts);
// Every unexpired artifact the runs on one commit uploaded, newest first, each with its run's id as run.
// An artifact is made after its run starts, so the repository's list is read from the newest down to the
// commit's oldest run. A run's own list is small and they are read at once, so the repository's list is read
// only when it saves at least SAVED calls; else each run's own list is read.
const SAVED = 5;
const artifactsOnCommit = (repo, sha) => memo(`sha:${repo}:${sha}`, async () => {
  const runs = await runsOnCommit(repo, sha);
  const newest = list => list.filter(a => !a.expired).sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id);
  const ids = new Set(runs.map(r => r.id)), oldest = runs.every(r => r.created_at) ? runs.map(r => r.created_at).sort()[0] : null;
  const most = Math.min(runs.length - SAVED, 10);
  if (oldest && most > 0) {
    const found = new Map();
    const take = arts => {
      for (const a of arts) if (a.workflow_run && ids.has(a.workflow_run.id)) found.set(a.id, { ...a, run: a.workflow_run.id });
      return arts.length < 100 || arts[arts.length - 1].created_at < oldest;
    };
    // Page 1 says how much time a page spans, so how many pages reach back to the oldest run. When that is
    // more than most, the runs' own lists are read; else the pages it needs are read at once.
    const first = await artifactPage(repo, 1);
    if (take(first)) return newest([...found.values()]);
    const span = Date.parse(first[0].created_at) - Date.parse(first[first.length - 1].created_at);
    const need = span > 0 ? Math.ceil((Date.parse(first[0].created_at) - Date.parse(oldest)) / span) : Infinity;
    if (need <= most) for (let page = 2; page <= most;) {
      // The guess can fall short by a page, so the first batch reads one more.
      const batch = Array.from({ length: Math.max(1, Math.min(page === 2 ? need : 2, most - page + 1)) }, (_, i) => page + i);
      page += batch.length;
      for (const arts of await Promise.all(batch.map(n => artifactPage(repo, n)))) if (take(arts)) return newest([...found.values()]);
    }
  }
  const lists = await Promise.all(runs.map(async r => (await pages(`repos/${repo}/actions/runs/${r.id}/artifacts`, "artifacts", 3))
    .map(a => ({ ...a, run: r.id }))));
  return newest(lists.flat());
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
// The names of the artifacts CI uploads: on a PR, its head's; on main, the newest 100 of any branch, since PR
// runs crowd out main's. A name main has no artifact of yet reads as none there (artifactOnMain).
const artifactNames = (repo, source) => memo(`names:${repo}:${source || ""}`, async () => {
  if (source) {
    const pr = (await prsFor(source)).find(p => p.repo === repo);
    return pr ? (await artifactsOnCommit(repo, pr.pr.head.sha)).map(a => a.name) : [];
  }
  return (await ghJson(`repos/${repo}/actions/artifacts?per_page=100`)).artifacts.filter(a => !a.expired).map(a => a.name);
});
// Adds to impl the artifacts of its repository's CI that it doesn't list yet (discoverArtifacts), before a
// summary reads impl's list. A failed read adds none: the summary then reads only the listed ones.
async function discoverFor(impl, source) {
  if (!impl || !impl.repo) return;
  try { discoverArtifacts(impl, await artifactNames(impl.repo, source)); } catch { /* the listed artifacts still load */ }
}

// ---------- summaries ----------
// Each check's page and the All checks page read a library's results the same way, from one summary
// per check in ../summaries/. A summary registers itself here as Checks.summaries[id] = {load, cells}:
//   load(lib, source, onUpdate) -> Promise<data>: what CI uploaded for one library. source is the PR
//     box: "" for main, or a pull request. onUpdate(data) is called as parts arrive.
//   cells(data, lang) -> {row: cell}: the grid cells of one language, keyed by All checks row
//     (tests, fuzz, lines, branches, mutants, duvet, reach, proofs, conformance, examples).
// Each summary is wrapped as it registers, so on every page a cell that would say "not set up" for a PR
// whose CI is still running says "CI running" (whileCi). The wrapped load adds two fields to a PR's final
// data: ciWait, ciWaitFor's Map, and ciLib, the library it read. It passes that data to onUpdate as well,
// because some pages read a summary only through onUpdate.
const summaries = new Proxy({}, {
  set(into, id, s) {
    // A summary that hands two callers the same promise still does: each of its promises gets one wrapped one.
    const wrapped = new WeakMap();
    into[id] = { ...s,
      load(lib, source, onUpdate = () => {}) {
        const inner = s.load(lib, source, onUpdate);
        if (!parsePR(source) || !inner || typeof inner.then !== "function") return inner;
        if (!wrapped.has(inner)) wrapped.set(inner, inner.then(async data => {
          if (!data || typeof data !== "object") return data;
          const wait = await ciWaitFor(source).catch(() => null);
          return wait ? { ...data, ciWait: wait, ciLib: lib } : data;
        }));
        const out = wrapped.get(inner);
        out.then(data => { if (data && data.ciWait) onUpdate(data); }, () => {});
        return out;
      },
      cells(data, lang) {
        const cells = s.cells(data, lang);
        if (!data || !data.ciWait) return cells;
        const impl = implementationOf(data.ciLib, lang);
        return Object.fromEntries(Object.entries(cells).map(([row, cell]) => [row, whileCi(cell, impl, data.ciWait)]));
      },
    };
    return true;
  },
});

const Checks = { REPO_RUST, REPO_ESDK, REPO_MPL, REPO_DBESDK, SPEC_REPORT, LIBRARIES, LIBRARY, SPEC_REPOS, IMPLEMENTATIONS, implementationsOf, discoverLanguages, discoverArtifacts,
  implementationOf, ownsFile, readLibrary, writeLibrary, libraryBox, readAll, writeAll, allToggleHtml, pickAll, LANGUAGES, readLanguage, writeLanguage, languageBox, gridOf,
  addedLines, addedCode, codeLines, blindWhy, runFrom, prFiles: prFileList, prChanges, isLibraryCode, scopeFor, prScope, parentOf, labelOf, matters, versusMain, openCheck, dragWidth, LANG_NAMES, langName, STATE_NAMES, shortName, cellHtml, legendHtml, pctText, shareCell, valued, subKind, fmt, plural, countsText,
  ROWS, ROW, SUMMARIES, EXAMPLE_LIBRARIES, applies, rowsOf, cellOf, prCellOf, everyLine, prRowsOf, gridHtml, gridClicks, detailHeadHtml, commitHtml, runHtml,
  workflowUrl, unreadOf, unreadCell, unreadNoteHtml, readWhy, rateOf, readError, networkError, ghFetch, whyOf, retryHtml, unreadHtml, notFound,
  COMMONS_REPO, parsePR, sourceHtml, fromHtml, overridesOf, prsFor, staleOverridesFor, ciOf, ciLine, ciFor, CI_WORKFLOW, ciDone, ciWaitFor, whileCi,
  productsReady, defaultBranch, pages, artifactOnMain, runsOnCommit, artifactsOnCommit, artifactFor, discoverFor, summaries, followTheme };
if (typeof module !== "undefined") module.exports = Checks;
else window.Checks = Checks;
})();
