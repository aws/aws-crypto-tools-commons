// dashboard/code/lines.js: what is known about one line of code, in a column on the right of the code
// pane, beside the code of the window that holds the line. pane.js calls open() when the reader clicks
// a line. The column lists, for that line: whether the PR changes it, every check that ran on it (the test server tests, local tests and fuzz cases that ran
// it, its mutants and the test that caught each one, its duvet annotations and the tests that cite the
// same requirement, its proofs), how often it ran, its branch sides, the PR's findings on it, and the
// commit that last changed it. Most rows come from the line's marks (tree.js lineMarks). Four rows are
// read from GitHub when a line is first clicked: the per-test coverage of the test server run, of the
// local tests and of the fuzz run, and git blame.
// openCell() fills the same column for a cell of the Code page's tree: what one check found in a file
// or folder, from the same marks and per-test coverage. Load it after ../test-servers/loader.js and ../checks.js.
(() => {
"use strict";
const node = typeof module !== "undefined";
const C = node ? require("../checks.js") : window.Checks;
const P = node ? require("../summaries/proofs.js") : C.summaries.proofs;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const reading = `<span class="dim"><i class="spin"></i>reading…</span>`;
const NOTE_KIND = { C: "code", T: "test", I: "implied", E: "exception", D: "todo" };
// A mutant's status in the words of the Mutation testing page.
const MUTANT = { killed: "caught", timed_out: "caught", survived: "survives" };
const SHOWN = 5;

// ---------- the pure parts ----------
// The tests of one per-test coverage file, one JSON object per line:
// {test, junit_id, source, status, fuzz, files: {path: [lines it ran]}}. junit_id is a test server test's
// id in JUnit, which mutation results name the test that caught a mutant by. fuzz, on a fuzz case
// (source "fuzz"), can hold its seed and value. into, when given, gets them after its own tests.
// -> {tests: [{test, junit_id, source, status, fuzz}], files: Map(path -> Map(line -> [test index]))}
function indexJsonl(text, into = { tests: [], files: new Map() }) {
  for (const row of text.split("\n")) {
    if (!row.trim()) continue;
    const t = JSON.parse(row), i = into.tests.length;
    into.tests.push({ test: t.test, junit_id: t.junit_id, source: t.source, status: t.status, fuzz: t.fuzz });
    for (const [f, lines] of Object.entries(t.files || {})) {
      if (!into.files.has(f)) into.files.set(f, new Map());
      const byLine = into.files.get(f);
      for (const n of lines) (byLine.get(n) || byLine.set(n, []).get(n)).push(i);
    }
  }
  return into;
}
// The tests that ran one line of one file.
const testsOn = (index, file, n) => ((index.files.get(file) || new Map()).get(n) || []).map(i => index.tests[i]);

// A test's name in three parts. "a.b.AwsKmsKeyringTest#the KMS client must be provided rust-v1" ->
// {group: "AwsKmsKeyringTest", words: "the KMS client must be provided", pair: "rust-v1"}. A Rust test
// "aws_kms::tests::encrypt" -> {group: "aws_kms::tests", words: "encrypt", pair: ""}.
function splitTest(name) {
  let group = "", words = name;
  const hash = name.indexOf("#");
  if (hash >= 0) { group = name.slice(0, hash).split(".").pop(); words = name.slice(hash + 1); }
  else if (name.includes("::")) { const parts = name.split("::"); words = parts.pop(); group = parts.join("::"); }
  // The test server runs each test once per pair of client and server; the pair ends the name.
  const m = words.match(/^(.*\S)\s+([a-z][\w]*(?:-[\w]+)*-v\d+)$/i);
  return { group, words: m ? m[1] : words, pair: m ? m[2] : "" };
}

// The blame range that holds line n: GitHub's {startingLine, endingLine, commit}.
const blameAt = (ranges, n) => (ranges || []).find(r => r.startingLine <= n && n <= r.endingLine) || null;

// ---------- reading ----------
// Each fact is read once per page: undefined while it is read, {error} when that failed.
const got = new Map();
// The column each window of the pane shows draws again when a fact it waits for arrives. A window that
// left the page drops out.
const draws = new Map();
const redraw = () => { for (const [w, draw] of draws) w.isConnected === false ? draws.delete(w) : draw(); };
function read(key, fn) {
  if (!got.has(key)) {
    got.set(key, undefined);
    fn().then(v => got.set(key, v), err => got.set(key, { error: String(err.message || err) })).then(() => redraw());
  }
  return got.get(key);
}
// A fact that has no data says why in none.
const none = why => ({ none: why });
// A row with no data says so in two words, with the why in its title.
const noData = why => `<span class="dim" title="${esc(why)}">no data</span>`;
// Why the tests that ran a line marked from its branch sides (tree.js lineMarks) are unknown.
const SIDES_ONLY = "Rust's coverage keeps only this line's branch sides, as in an #[async_trait] fn, so the per-test data has no record of the line";

// The jsonl files in an artifact's zip, as one index. want picks the entries.
const readIndex = (repo, art, want) => cachedArtifact(repo, art, () => {}, async (zip, entries) => {
  const index = { tests: [], files: new Map() };
  for (const e of entries.filter(x => want(x.name))) indexJsonl(await zipText(zip, e), index);
  return index;
}, "pt1");
// Several indexes as one, each one's test numbers moved past the tests before it.
function merge(list) {
  const into = { tests: [], files: new Map() };
  for (const x of list) {
    const offset = into.tests.length;
    into.tests.push(...x.tests);
    for (const [f, byLine] of x.files) {
      if (!into.files.has(f)) into.files.set(f, new Map());
      const to = into.files.get(f);
      for (const [n, ids] of byLine) (to.get(n) || to.set(n, []).get(n)).push(...ids.map(i => i + offset));
    }
  }
  return into;
}

// The test server tests: the per-test coverage in the report artifacts of the run the coverage summary read.
function serverTests(c) {
  const product = C.LIBRARY[c.impl.lib].product;
  if (!product) return none("this library has no test server");
  const cov = c.data && c.data.coverage;
  if (!cov || (cov.phase === "loading" && !cov.run)) return none("the coverage is still being read: click the line again soon");
  const run = cov.run;
  if (!run) return none("no test server run to read");
  return read(`srv:${run.repo}:${run.databaseId}:${c.impl.lang}`, async () => {
    const arts = await reportArtifacts(run.repo, run.databaseId, product);
    if (!arts.length) return none("the test server run uploaded no report");
    const want = name => name.endsWith(`per-test-coverage/${c.impl.lang}.jsonl`);
    const parts = await Promise.all(arts.map(a => readIndex(run.repo, a, want)));
    const index = merge(parts);
    return index.tests.length ? index : none(`the test server run wrote no per-test coverage for ${c.impl.lang}`);
  });
}

// The local tests: the artifacts named in the code's perTest list, on the commit the pane shows.
function localTests(c) {
  if (!(c.impl.perTest || []).length) return none("the local tests of this code write no per-test data");
  return read(`loc:${c.repo}@${c.sha}:${c.impl.lang}`, async () => {
    const sha = /^[0-9a-f]{40}$/.test(c.sha) ? c.sha : (await ghJson(`repos/${c.repo}/commits/${encodeURIComponent(c.sha)}`)).sha;
    const arts = (await C.artifactsOnCommit(c.repo, sha)).filter(a => c.impl.perTest.includes(a.name));
    if (!arts.length) return none("no per-test data for local tests on this commit");
    const index = merge(await Promise.all(arts.map(a => readIndex(c.repo, a, name => name.endsWith(".jsonl")))));
    return index.tests.length ? index : none("no per-test data for local tests on this commit");
  });
}

// The fuzz cases: the per-test coverage in the fuzz report artifacts of the run the fuzz summary read
// (summaries/fuzz.js), the lines of it whose source is "fuzz".
const NO_FUZZ = "no per-case data for fuzz runs yet";
// A fuzz run also reruns the regular tests of the classes it fuzzes; only a test that ran a random example
// is a fuzz case. Its record has a fuzz field, or, from runs before that field, " fuzz " in its name.
const isFuzzCase = t => t.source === "fuzz" && (t.fuzz ? true : / fuzz \d+ /.test(t.test || ""));
function fuzzCases(c) {
  const product = C.LIBRARY[c.impl.lib].product;
  if (!product) return none("this library has no test server");
  const f = c.data && c.data.fuzz;
  if (!f || f.phase === "loading") return none("the fuzz results are still being read: click the line again soon");
  if (f.phase === "running") return none("the fuzz run is still going");
  if (f.phase === "error") return { error: f.error };
  if (f.phase !== "done") return none(f.reason ? `no fuzz results: ${f.reason}` : "no fuzz results to read");
  // The summary read the newest run's artifacts of this name; these are the same ones.
  const live = f.place.arts.filter(a => a.name === `${product}-test-server-fuzz-reports` && !a.expired);
  const run = Math.max(...live.map(a => a.run));
  return read(`fuzz:${f.place.repo}:${run}:${c.impl.lang}`, async () => {
    const want = name => name.endsWith(`per-test-coverage/${c.impl.lang}.jsonl`);
    const index = merge(await Promise.all(live.filter(a => a.run === run).map(a => readIndex(f.place.repo, a, want))));
    return index.tests.some(t => t.source === "fuzz") ? index : none(NO_FUZZ);
  });
}

const BLAME = `query($owner: String!, $name: String!, $sha: String!, $path: String!) {
  repository(owner: $owner, name: $name) { object(expression: $sha) { ... on Commit { blame(path: $path) { ranges {
    startingLine endingLine commit { oid abbreviatedOid messageHeadline committedDate url author { name user { login } }
      associatedPullRequests(first: 1) { nodes { number url } } } } } } } } }`;
function blame(c) {
  return read(`blame:${c.repo}@${c.sha}:${c.file}`, async () => {
    const [owner, name] = c.repo.split("/");
    const res = await C.ghFetch("https://api.github.com/graphql", { method: "POST", headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ query: BLAME, variables: { owner, name, sha: c.sha, path: c.file } }) }, "GraphQL");
    const j = await res.json();
    if (j.errors) throw new Error(j.errors[0].message);
    const commit = j.data.repository && j.data.repository.object;
    if (!commit || !commit.blame) throw new Error("GitHub has no blame for this file");
    return commit.blame.ranges;
  });
}

// The PR's findings, as All checks' side column reads them: the pr-findings artifact of its CI.
function findings(c) {
  if (c.findings) return c.findings;
  return read(`findings:${c.source}:${c.repo}`, async () => {
    const art = await C.artifactFor(c.repo, "pr-findings", c.source);
    if (!art) return none("its CI wrote no findings for this commit");
    return cachedArtifact(c.repo, art, () => {}, async (zip, entries) => {
      const e = entries.find(x => x.name.endsWith("findings.json"));
      return e ? JSON.parse(await zipText(zip, e)).findings || [] : [];
    }, "findings1");
  });
}

// ---------- links ----------
// A small ↗ that opens a check page at what it names. section is the dashboard's section, like
// "line-coverage"; keys are what the page opens to: {lib, lang, file, line} for a line, {test} for a test
// server test, {spec, quote} for a duvet requirement. follow() turns a click on it into Checks.openCheck.
function go(section, keys, title) {
  const attrs = Object.entries(keys).filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => ` data-go-${k}="${esc(v)}"`).join("");
  return `<a class="go" data-go-section="${section}"${attrs} title="${esc(title)}">↗</a>`;
}
// The library, language, file and line of line n of what the pane shows.
const at = (c, n) => ({ lib: c.impl.lib, lang: c.impl.lang, file: c.file, line: n });
// A duvet annotation's text is "<spec>#<section>: <the requirement>".
function specOf(text) {
  const i = text.indexOf(": ");
  return i < 0 ? { spec: text } : { spec: text.slice(0, i), quote: text.slice(i + 2) };
}
// A local test has no page of its own, so its ↗ searches the repository's code for the test.
function searchLink(repo, t) {
  const words = t.test.includes("::") ? `"fn ${t.words}"` : `"${t.words}"`;
  const href = `https://github.com/search?type=code&q=${encodeURIComponent(`repo:${repo} ${words}`)}`;
  return `<a class="go" href="${esc(href)}" target="_blank" title="Search ${esc(repo)} for this test">↗</a>`;
}
// The params a ↗ gives Checks.openCheck: data-go-file="x" is {file: "x"}.
function paramsOf(a) {
  const out = {};
  for (const [k, v] of Object.entries(a.dataset)) if (k.startsWith("go") && k !== "goSection") out[k[2].toLowerCase() + k.slice(3)] = v;
  return out;
}
// The one click listener for the ↗ links in a pane's column of line details.
// A click on a line range of a cell's column marks those lines.
function follow(e) {
  const j = e.target.closest("a[data-jump]");
  if (j) { e.preventDefault(); return mark(e.currentTarget, +j.dataset.jump, +j.dataset.jumpEnd); }
  const a = e.target.closest("a.go[data-go-section]");
  if (!a) return;
  e.preventDefault();
  C.openCheck(a.dataset.goSection, paramsOf(a));
}
const following = new WeakSet();
const listen = pane => { if (!following.has(pane)) { following.add(pane); pane.addEventListener("click", follow); } };

// ---------- drawing ----------
// A list that shows its first five items, and the rest under "and N more".
function list(items) {
  if (items.length <= SHOWN) return `<ul>${items.join("")}</ul>`;
  return `<ul>${items.slice(0, SHOWN).join("")}</ul><details><summary>and ${C.fmt(items.length - SHOWN)} more</summary><ul>${items.slice(SHOWN).join("")}</ul></details>`;
}
// The tests that ran the line, grouped by their class, failed ones in red.
// link(t) is the ↗ after a test.
// empty is what to say when no test in the index ran the line. keep(t) picks the tests to list, and
// extra(t) is shown after a test's name.
function testsHtml(index, c, n, what, link, empty = "none", { keep = () => true, extra } = {}) {
  if (index === undefined) return reading;
  if (index.error) return `<span class="errors">${C.unreadHtml("Couldn't read them", index.error)}</span>`;
  if (index.none) return noData(index.none);
  const tests = testsOn(index, c.file, n).filter(keep);
  if (!tests.length) return empty || "none";
  return C.plural(tests.length, what) + groupedHtml(tests, link, extra);
}
// A fuzz case's value, when its line of per-test data has one, after its name.
function fuzzValue(t) {
  const v = t.fuzz && t.fuzz.value;
  if (v === undefined || v === null) return "";
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return ` <code title="${esc(s)}">${esc(s.length > 120 ? s.slice(0, 120) + "…" : s)}</code>`;
}

// The test that caught a mutant, as the mutation results name it: a local test by its Rust path, or a
// test server test by its JUnit id. server is the test server's per-test index, which has each test's
// name for its JUnit id. -> html of its name and a ↗ to it.
function killerHtml(name, c, server) {
  const lib = { lib: c.impl.lib, lang: c.impl.lang };
  const t = server && server.tests && server.tests.find(x => x.junit_id === name || x.test === name);
  if (t) {
    const s = splitTest(t.test);
    return `<span title="${esc(t.test)}">${esc(s.group ? `${s.group}: ` : "")}${esc(s.words)}</span>${go("test-servers", { ...lib, test: t.test }, "Open this test on Test servers")}`;
  }
  // A JUnit id the per-test data doesn't have: its class and method, like
  // "[class:a.b.AwsKmsKeyringTest]/[test-template:kmsKeyIdMustBeValid(...)]" -> "AwsKmsKeyringTest: kmsKeyIdMustBeValid".
  const j = name.match(/\[class:(?:[\w$]+\.)*([\w$]+)\]\/\[[\w-]+:([\w$]+)/);
  if (j) return `<span title="${esc(name)}">${esc(`${j[1]}: ${j[2]}`)}</span>${go("test-servers", lib, "Open Test servers")}`;
  const s = splitTest(name);
  return `<span title="${esc(name)}">${esc(s.words)}</span>${searchLink(c.repo, { test: name, words: s.words })}`;
}
// A mutant on the line: whether a test caught it, its change, and the tests that caught it.
function mutantHtml(y, c, server) {
  const w = MUTANT[y.status] || "not covered";
  const by = [].concat(y.killed_by || []);
  const caught = w !== "caught" ? "" : by.length ? ` <span class="dim">· caught by</span> ${by.map(k => killerHtml(k, c, server)).join(", ")}`
    : ` <span class="dim">· the results don't name the test that caught it</span>`;
  return `<li><span class="${w === "caught" ? "ok" : "bad"}">${w}</span> ${esc(y.description || y.kind || "a change to this line")}${caught}</li>`;
}
// The file a language's CI writes the test server tests' duvet annotations into (see duvet/index.html).
const GENERATED_TESTS = /(^|\/)build\/test-server-duvet\/[^/]+$/;
// A duvet annotation on the line, and for a code or implication annotation the test annotations of the
// same requirement, each a link that opens its test file at that line in the pane.
function noteHtml(x, c, lib) {
  const head = `${NOTE_KIND[x.kind] || esc(x.kind)}: ${esc(x.text)}${go("duvet", { ...lib, ...specOf(x.text) }, "Open this requirement on Duvet")}`;
  if (x.kind !== "C" && x.kind !== "I") return `<li>${head}</li>`;
  const tests = x.tests || [];
  if (!tests.length) return `<li>${head}<div class="li-cites bad">no test cites this requirement</div></li>`;
  // A test server test's annotation sits in a file its CI generates, which only the Duvet page reads
  // back to the test in commons, so those link to the requirement there. The others open in the pane.
  const server = tests.filter(t => GENERATED_TESTS.test(t.f)).length;
  const items = tests.filter(t => !GENERATED_TESTS.test(t.f)).map(t => `<li><a class="li-jump" data-code="${esc(t.f)}" data-repo="${esc(c.repo)}"`
    + ` data-sha="${esc(c.sha)}" data-line="${t.line}" data-end="${t.line}" title="${esc(t.f)}">${esc(t.f.split("/").pop())} line ${t.line}</a></li>`);
  if (server) items.unshift(`<li>${C.plural(server, "test server test")}${go("duvet", { ...lib, ...specOf(x.text) }, "Open this requirement on Duvet, which shows each test")}</li>`);
  return `<li>${head}<div class="li-cites"><span class="dim">${tests.length === 1 ? "1 test cites it" : `${C.fmt(tests.length)} tests cite it`}:</span>${list(items)}</div></li>`;
}
// Tests grouped by their class, five shown and the rest under "and N more". extra(t) is shown after a
// test's name, like how many lines it ran.
function groupedHtml(tests, link, extra = () => "") {
  const all = tests.map(t => ({ ...t, ...splitTest(t.test) })).sort((a, b) => a.group.localeCompare(b.group));
  // Each part of the list names the class of its tests over them.
  const grouped = part => {
    let last = null, h = "";
    for (const t of part) {
      if (t.group !== last) h += `${last === null ? "" : "</ul>"}<div class="li-group">${esc(t.group || "tests")}</div><ul>`;
      last = t.group;
      const st = t.status === "failed" ? " bad" : t.status === "skipped" ? " dim" : "";
      h += `<li class="li-test${st}" title="${esc(t.test)}">${esc(t.words)}${t.pair ? ` <span class="dim">${esc(t.pair)}</span>` : ""}`
        + `${extra(t)}${t.status && t.status !== "passed" ? ` <span class="li-status">${esc(t.status)}</span>` : ""}${link(t)}</li>`;
    }
    return h + "</ul>";
  };
  return grouped(all.slice(0, SHOWN))
    + (all.length > SHOWN ? `<details><summary>and ${C.fmt(all.length - SHOWN)} more</summary>${grouped(all.slice(SHOWN))}</details>` : "");
}

function blameHtml(ranges, c, n) {
  if (ranges === undefined) return reading;
  if (ranges.error) return `<span class="errors">${C.unreadHtml("Couldn't read it", ranges.error)}</span>`;
  const r = blameAt(ranges, n);
  if (!r) return noData("GitHub's blame has no commit for this line");
  const k = r.commit, pr = k.associatedPullRequests.nodes[0];
  const who = (k.author.user && k.author.user.login) || k.author.name || "someone";
  const link = pr ? `<a href="${esc(pr.url)}" target="_blank">${esc(c.repo.split("/")[1].replace(/^aws-crypto-tools-/, ""))}#${pr.number}</a>`
    : `<a href="${esc(k.url)}" target="_blank"><code>${esc(k.abbreviatedOid)}</code></a>`;
  return `${link} · ${esc(who)} · ${esc(typeof ago === "function" ? ago(k.committedDate) : k.committedDate)}<div class="dim">${esc(k.messageHeadline)}</div>`;
}

// The rows of one line's column, in order: [label, html, link]. link, when there is one, is the ↗ after
// the label that opens the row's check page. state holds what is read from GitHub.
function rows(c, n, state = {}) {
  const m = c.marks.get(n) || { mutants: [], allMutants: [], notes: [] };
  const cov = c.cov, here = at(c, n), lib = { lib: c.impl.lib, lang: c.impl.lang };
  const out = [];
  if (c.onPr) out.push(["This PR", c.changed === null ? `<span title="GitHub shows no line changes in this file">changes this file</span>`
    : c.changed && c.changed.has(n) ? "<b>changed</b>" : "not changed"]);
  // On a line with branch sides but no line count (tree.js lineMarks), the per-test data, which lists
  // lines, has no record of it either, so the tests that ran it are unknown. The why is in the title.
  const sides = m.fromSides;
  const unknown = ran => sides ? `<span title="${esc(SIDES_ONLY)}">${ran ? "ran it; which tests is unknown" : "unknown"}</span>` : undefined;
  const serverTest = t => go("test-servers", { ...lib, test: t.test }, "Open this test on Test servers");
  // A row for a check that never runs on this code is left out. A row that runs on it always shows, so
  // lines can be compared, and says "none" when nothing of it is on this line.
  const product = !!C.LIBRARY[c.impl.lib].product;
  // A check whose All checks cell for this code says not set up, or doesn't apply, gets no row.
  const off = id => {
    if (!c.data || !C.summaries || !C.summaries[C.ROW[id].summary]) return false;
    return ["none", "unread", "na", "empty"].includes(C.cellOf(C.summaries, c.data, c.impl.lib, c.impl.lang, C.ROW[id]).state);
  };
  if (product) out.push(["Test server tests", testsHtml(state.server, c, n, "test server test", serverTest, unknown(m.server), { keep: t => t.source !== "fuzz" }),
    go("test-servers", lib, "Open Test servers")]);
  out.push(["Local tests", testsHtml(state.local, c, n, "local test", t => searchLink(c.repo, t), unknown(m.local)),
    cov ? go("line-coverage", here, "Open Line coverage at this line") : ""]);
  if (product && !off("fuzz")) out.push(["Fuzz cases", testsHtml(state.fuzz, c, n, "fuzz case", () => "", unknown(false), { keep: isFuzzCase, extra: fuzzValue }),
    go("fuzz", lib, "Open Fuzz")]);
  const mutants = m.allMutants.length ? m.allMutants : m.mutants;
  if ((c.impl.mutation || []).length && !off("mutants")) out.push(["Mutants", mutants.length ? list(mutants.map(y => mutantHtml(y, c, state.server))) : "none",
    go("mutation", here, "Open Mutation testing at this line")]);
  const duvet = m.notes.map(x => noteHtml(x, c, lib));
  if (m.reach === false) duvet.push(`<li class="bad">a duvet test never runs this code${m.reachWhy ? `: ${esc(m.reachWhy)}` : ""}</li>`);
  else if (m.reach === true) duvet.push(`<li>a duvet test runs this code</li>`);
  if (duvet.length || (c.impl.duvet && !off("duvet"))) out.push(["Duvet", duvet.length ? list(duvet) : "none"]);
  const proofsRead = !c.data || (c.data.proofs && c.data.proofs.status);
  if (c.proofs && proofsRead && !off("proofs")) out.push(["Proofs", m.proof ? `Verus: ${esc(P.KINDS[m.proof] || m.proof)}` : "none", go("proofs", here, "Open Proofs at this line")]);
  const times = k => `${C.fmt(k)} ${k === 1 ? "time" : "times"}`;
  const hits = map => map && map.has(n) ? map.get(n) : null;
  const srv = cov && hits(cov.server), loc = cov && hits(cov.local);
  // Each part that ran the line, and how often. A part that never ran it is left out.
  const ran = (s, l) => [s ? `test server ${times(s)}` : "", l ? `local tests ${times(l)}` : ""].filter(Boolean).join(" · ") || "never";
  if (cov) out.push(["Times run", srv === null && loc === null && sides ? `<span title="${esc(SIDES_ONLY)}">its branch sides: ${ran(sides.server, sides.local)}</span>`
    : srv === null && loc === null ? "not counted" : ran(srv, loc),
    go("line-coverage", here, "Open Line coverage at this line")]);
  if (cov && !off("branches")) out.push(["Branch sides", m.br ? `${C.fmt(m.br[0])} of ${C.fmt(m.br[1])} taken` : "none",
    go("branch-coverage", here, "Open Branch coverage at this line")]);
  if (c.onPr) {
    const fs = state.findings;
    out.push(["PR finding", fs === undefined ? reading : fs.error ? `<span class="errors">${C.unreadHtml("Couldn't read them", fs.error)}</span>`
      : fs.none ? noData(fs.none) : (() => {
        const here = fs.filter(f => f.file === c.file && f.line && n >= f.line && n <= (f.end_line || f.line));
        return here.length ? list(here.map(f => `<li><b>${esc(f.title)}</b> ${esc(f.what || "").replace(/`([^`]+)`/g, "<code>$1</code>")}</li>`)) : "none";
      })()]);
  }
  out.push(["Last change", blameHtml(state.blame, c, n)]);
  return out;
}

function columnHtml(c, n) {
  const state = { server: serverTests(c), local: localTests(c), fuzz: fuzzCases(c), blame: blame(c), findings: c.onPr ? findings(c) : undefined };
  const text = (c.lines || [])[n - 1];
  return `<div class="li-head"><b>Line ${n}</b><button class="close" data-line-close title="Close (Esc)">×</button></div>`
    + (text !== undefined && text.trim() ? `<pre class="li-src">${esc(text.trim())}</pre>` : "")
    + rows(c, n, state).map(([label, v, link]) => `<div class="li-row"><div class="li-label">${label}${link || ""}</div><div class="li-val">${v}</div></div>`).join("");
}

// ---------- a file's or folder's cell ----------
// A click on a cell of the Code page's tree opens the same column for that file or folder and that check.
// c is {repo, sha, impl, data, source, col, colName, cell, files, dir, dirName, only}: col the tree's column
// id (tree.js COLUMNS), cell what the cell says, files [{entry, changed}] each a tree.js file and the Set of
// lines the PR changes in it (null for all), dir the folder's path when the cell is a folder's, dirName its
// name as its row shows it, and only
// whether coverage counts only the PR's changed lines, as the cell does.

// Lines as ranges: [3, 4, 5, 9] -> [[3, 5], [9, 9]].
function ranges(lines) {
  const out = [];
  for (const n of [...lines].sort((a, b) => a - b)) {
    const last = out[out.length - 1];
    if (last && n === last[1] + 1) last[1] = n; else out.push([n, n]);
  }
  return out;
}
// The lines of a file that coverage counts, and that the cell counts: on a PR in "Only what this PR
// touches", only its changed lines.
function countedLines(x, only) {
  const cov = x.entry.cov;
  if (!cov) return [];
  const all = [...new Set([...cov.server.keys(), ...cov.local.keys()])].sort((a, b) => a - b);
  return only && x.changed ? all.filter(n => x.changed.has(n)) : all;
}
// The tests in a per-test index that ran any counted line of the files, each with how many: [{test,
// source, status, lines}], most lines first.
function testsOver(index, files, only) {
  const lines = new Map();
  for (const x of files) {
    const byLine = index.files.get(x.entry.f);
    if (!byLine) continue;
    const counted = new Set(countedLines(x, only));
    for (const [n, ids] of byLine) {
      if (x.entry.cov && !counted.has(n)) continue;
      for (const i of ids) lines.set(i, (lines.get(i) || 0) + 1);
    }
  }
  return [...lines].sort((a, b) => b[1] - a[1]).map(([i, n]) => ({ ...index.tests[i], lines: n }));
}

// A link to lines a to b of a file. In a file's column it scrolls the code to them and marks them; in a
// folder's it opens the file there, with the same check's column.
function jump(c, f, a, b = a) {
  const at = a === b ? `line ${a}` : `lines ${a}–${b}`;
  if (!c.dir) return `<a class="li-jump" data-jump="${a}" data-jump-end="${b}">${at}</a>`;
  return `<a class="li-jump" data-code="${esc(f)}" data-repo="${esc(c.repo)}" data-sha="${esc(c.sha)}" data-line="${a}" data-end="${b}"`
    + ` data-cell-col="${esc(c.col)}">${esc(f.split("/").pop())} ${a === b ? a : `${a}–${b}`}</a>`;
}
// The counted lines of the files for which bad(cov, n) holds, as linked ranges.
function missedHtml(c, bad, what) {
  let n = 0, of = 0;
  const items = [];
  for (const x of c.files) {
    const lines = countedLines(x, c.only);
    of += lines.length;
    const missed = lines.filter(k => bad(x.entry.cov, k));
    n += missed.length;
    for (const [a, b] of ranges(missed)) items.push(`<li>${jump(c, x.entry.f, a, b)}</li>`);
  }
  if (!of) return noData(`coverage counts no ${what} in it`);
  if (!n) return "none";
  return `${C.fmt(n)} of ${C.fmt(of)} ${what}${list(items)}`;
}
// The tests that ran the files, by class, each with how many lines it ran.
function testsOverHtml(index, c, what, link) {
  if (index === undefined) return reading;
  if (index.error) return `<span class="errors">${C.unreadHtml("Couldn't read them", index.error)}</span>`;
  if (index.none) return noData(index.none);
  const tests = testsOver(index, c.files, c.only);
  if (!tests.length) return "none";
  const lines = c.only ? "changed line" : "line";
  return C.plural(tests.length, what)
    + groupedHtml(tests, link, t => ` <span class="dim">· ${C.plural(t.lines, lines)}</span>`);
}

// The rows of a cell's column, as rows() gives a line's: [label, html, link].
function cellRows(c, state = {}) {
  const lib = { lib: c.impl.lib, lang: c.impl.lang };
  const keys = c.dir ? lib : { ...lib, file: c.files[0] && c.files[0].entry.f };
  const what = c.only ? "changed lines" : "lines";
  const cov = c.files.some(x => x.entry.cov);
  const ran = key => c.files.some(x => countedLines(x, c.only).some(n => x.entry.cov[key].get(n) > 0));
  const entries = c.files.map(x => x.entry);
  const out = [];
  if (c.col === "tests" || c.col === "local") {
    const key = c.col === "tests" ? "server" : "local";
    const who = c.col === "tests" ? "test server test" : "local test";
    const link = c.col === "tests" ? t => go("test-servers", { ...lib, test: t.test }, "Open this test on Test servers") : t => searchLink(c.repo, t);
    const index = c.col === "tests" ? state.server : state.local;
    out.push([c.col === "tests" ? "Test server tests" : "Local tests", !cov ? noData(`coverage counts no ${what} in it`)
      : !ran(key) ? "none" : testsOverHtml(index, c, who, link),
      c.col === "tests" ? go("test-servers", lib, "Open Test servers") : go("line-coverage", keys, "Open Line coverage")]);
    out.push([`${c.only ? "Changed lines" : "Lines"} no ${who} runs`, missedHtml(c, (x, n) => !(x[key].get(n) > 0), what)]);
  } else if (c.col === "lines") {
    out.push([`${c.only ? "Changed lines" : "Lines"} no test runs`, missedHtml(c, (x, n) => !(x.server.get(n) > 0) && !(x.local.get(n) > 0), what),
      go("line-coverage", keys, "Open Line coverage")]);
  } else if (c.col === "branches") {
    const items = [];
    let sides = 0, taken = 0;
    for (const x of c.files) {
      if (!x.entry.cov) continue;
      const counted = new Set(countedLines(x, c.only));
      for (const [n, [t, all]] of [...x.entry.cov.branchLines].sort((a, b) => a[0] - b[0])) {
        if (c.only && !counted.has(n)) continue;
        sides += all; taken += t;
        if (t < all) items.push(`<li>${jump(c, x.entry.f, n)} <span class="dim">· ${C.fmt(t)} of ${C.fmt(all)} taken</span></li>`);
      }
    }
    out.push([`${c.only ? "Changed lines" : "Lines"} with a branch side not taken`, !sides ? "none"
      : `${C.fmt(sides - taken)} of ${C.fmt(sides)} branch sides not taken${items.length ? list(items) : ""}`,
      go("branch-coverage", keys, "Open Branch coverage")]);
  } else if (c.col === "mutants") {
    const order = y => y.status === "survived" ? 0 : MUTANT[y.status] ? 2 : 1;
    const all = entries.flatMap(e => e.allMutants.map(y => ({ ...y, f: e.f }))).sort((a, b) => order(a) - order(b) || a.f.localeCompare(b.f) || a.line - b.line);
    const n = w => all.filter(y => (MUTANT[y.status] || "not covered") === w).length;
    const counts = [["caught", "caught"], ["survives", "survive"], ["not covered", "not covered"]].filter(([w]) => n(w)).map(([w, words]) => `${C.fmt(n(w))} ${words}`).join(" · ");
    out.push(["Mutants", !all.length ? "none" : counts
      + list(all.map(y => { const w = MUTANT[y.status] || "not covered";
        return `<li><span class="${w === "caught" ? "ok" : "bad"}">${w}</span> ${esc(y.description || "")} · ${jump(c, y.f, y.line)}</li>`; })),
      go("mutation", keys, "Open Mutation testing")]);
  } else if (c.col === "duvet") {
    const reqs = new Map();
    for (const e of entries) for (const x of e.notes) {
      if (x.kind !== "C" && x.kind !== "I") continue;
      if (!reqs.has(x.text)) reqs.set(x.text, { text: x.text, done: x.done, f: e.f, line: x.line });
    }
    const all = [...reqs.values()].sort((a, b) => a.done - b.done);
    out.push(["Requirements cited here", !all.length ? "none" : `${C.fmt(all.filter(r => r.done).length)} of ${C.plural(all.length, "requirement")} done`
      + list(all.map(r => `<li><span class="${r.done ? "ok" : "bad"}">${r.done ? "done" : "not done"}</span> ${esc(r.text)} · ${jump(c, r.f, r.line)}`
        + `${go("duvet", { ...lib, ...specOf(r.text) }, "Open this requirement on Duvet")}</li>`))]);
  } else if (c.col === "reach") {
    const all = entries.flatMap(e => e.reach.map(x => ({ ...x, f: e.f }))).sort((a, b) => a.ok - b.ok);
    out.push(["Test annotations", !all.length ? "none" : `${C.fmt(all.filter(x => x.ok).length)} of ${C.plural(all.length, "test annotation")} run their code`
      + list(all.map(x => `<li><span class="${x.ok ? "ok" : "bad"}">${x.ok ? "reached" : "not reached"}</span> ${esc(x.quote)}`
        + `${x.tests.length ? ` <span class="dim">· ${x.ok ? "run by" : "not run by"}</span> <code>${esc(x.tests.join(", "))}</code>` : ""}`
        + `${x.line ? ` · ${jump(c, x.f, x.line, x.end)}` : ""}</li>`)), go("duvet", lib, "Open Duvet")]);
  } else if (c.col === "proofs") {
    const proofs = entries.filter(e => e.proof);
    const sum = ks => proofs.reduce((t, e) => t + ks.reduce((s, k) => s + (e.proof.counts[k] || 0), 0), 0);
    out.push(["Fn lines Verus checks", !proofs.length ? "none" : `${C.fmt(sum(P.CHECKED))} of ${C.fmt(sum(P.SHIPPED))} shipped fn lines`,
      go("proofs", keys, "Open Proofs")]);
    const kinds = Object.keys(P.KINDS);
    const fns = proofs.flatMap(e => (e.proof.fns || []).map(x => ({ ...x, f: e.f }))).sort((a, b) => kinds.indexOf(b.kind) - kinds.indexOf(a.kind));
    if (proofs.length) out.push(["Fns", !fns.length ? "none" : C.plural(fns.length, "fn")
      + list(fns.map(x => `<li><span class="${P.CHECKED.includes(x.kind) ? "ok" : "bad"}">${esc(P.KINDS[x.kind] || x.kind)}</span> <code>${esc(x.name)}</code> · ${jump(c, x.f, x.first, x.last)}</li>`))]);
  }
  return out;
}

function cellColumnHtml(c) {
  const state = c.col === "tests" ? { server: serverTests(c) } : c.col === "local" ? { local: localTests(c) } : {};
  const name = c.dir ? `${c.dirName || c.dir.split("/").pop()}/` : (c.files[0] ? c.files[0].entry.f.split("/").pop() : "");
  const text = c.cell && c.cell.text && c.cell.text !== "—" ? c.cell.text : "";
  return `<div class="li-head"><b>${esc(name)} · ${esc(c.colName || c.col)}${text ? ` ${esc(text)}` : ""}</b>`
    + `${c.dir ? "" : `<button class="close" data-line-close title="Close (Esc)">×</button>`}</div>`
    + cellRows(c, state).map(([label, v, link]) => `<div class="li-row"><div class="li-label">${label}${link || ""}</div><div class="li-val">${v}</div></div>`).join("");
}

// Opens the column of a cell in pane, one window of the code pane (pane.js). For a file the window shows
// its code; for a folder, the column alone.
function openCell(pane, c) {
  const col = pane.querySelector(".line-info");
  if (!col || !c.impl) return;
  listen(pane);
  for (const tr of pane.querySelectorAll("table.code tr.here")) tr.classList.remove("here");
  if (!c.dir) pane.classList.add("wide");
  delete pane.dataset.line;
  pane.dataset.cell = c.col;
  const key = c.dir || (c.files[0] && c.files[0].entry.f);
  const draw = () => { if (pane.dataset.cell === c.col && pane.dataset.file === key) col.innerHTML = cellColumnHtml(c); };
  draws.set(pane, draw);
  draw();
}
// Marks lines a to b in the code and scrolls to them.
function mark(pane, a, b) {
  for (const tr of pane.querySelectorAll("table.code tr.here")) tr.classList.remove("here");
  for (let n = a; n <= b; n++) { const tr = pane.querySelector(`#code-L${n}`); if (tr) tr.classList.add("here"); }
  const tr = pane.querySelector(`#code-L${a}`);
  if (tr) tr.scrollIntoView({ block: "center" });
}

// ---------- the column ----------
// Opens the column of line n in pane, one window of the code pane. c is what the window shows: {repo,
// sha, file, lines, marks, changed, onPr, findings, proofs, cov, impl, data, source}.
function open(pane, c, n) {
  const col = pane.querySelector(".line-info");
  if (!col || !c.impl) return;
  listen(pane);
  delete pane.dataset.cell;
  for (const tr of pane.querySelectorAll("table.code tr.here")) tr.classList.remove("here");
  const tr = pane.querySelector(`#code-L${n}`);
  if (tr) tr.classList.add("here");
  pane.classList.add("wide");
  pane.dataset.line = n;
  const draw = () => { if (pane.dataset.line === String(n) && pane.dataset.file === c.file) col.innerHTML = columnHtml(c, n); };
  draws.set(pane, draw);
  draw();
}
function close(pane) {
  pane.classList.remove("wide");
  delete pane.dataset.line;
  delete pane.dataset.cell;
  for (const tr of pane.querySelectorAll("table.code tr.here")) tr.classList.remove("here");
  const col = pane.querySelector(".line-info");
  if (col) col.innerHTML = "";
}

const CodeLines = { open, openCell, mark, close, rows, cellRows, ranges, countedLines, testsOver, indexJsonl, merge, testsOn, splitTest, blameAt, specOf, paramsOf };
if (node) module.exports = CodeLines;
else window.CodeLines = CodeLines;
})();
