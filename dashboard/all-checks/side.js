// The column beside the All checks grid. It shows only what is wrong; what is fine takes one line.
// With a PR in the PR box, the PR's card lists what fails and why: each finding that its CI wrote, with
// the line of code it is about, each known bug that keeps tests from running, and each failed check that
// no finding explains. A PR that adds, changes or removes public API gets a line under its title that says
// so, with a link to the API types page.
// With one language picked, or a PR, each repository of the code that the grid shows gets a card of its
// problems: its main branch's failed checks, daily CI that failed or stopped, and for each library the
// known bugs, missing test server features and spec requirements not done.
// A "code" link opens the file in a pane, with each line marked by what the checks found on it.
// index.html calls Side.html on every draw. A fact that is still being read shows as reading, and onRead
// draws the page again when it arrives.
(() => {
"use strict";
const node = typeof module !== "undefined";
const C = node ? require("../checks.js") : window.Checks;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const short = repo => repo.split("/")[1];
const DAY = 864e5;

// ---------- reading ----------
// Each fact is read once per page. got holds the answers by key: undefined while one is read, and
// {error} when it failed.
const got = new Map();
function read(key, fn, onRead) {
  if (!got.has(key)) {
    got.set(key, undefined);
    fn().then(v => got.set(key, v), err => got.set(key, { error: String(err.message || err) })).then(onRead);
  }
  return got.get(key);
}

async function checkRuns(repo, sha) {
  const out = [];
  for (let page = 1; page <= 10; page++) {
    const j = await ghJson(`repos/${repo}/commits/${sha}/check-runs?per_page=100&page=${page}`);
    out.push(...j.check_runs);
    if (j.check_runs.length < 100) break;
  }
  return out;
}

// The newest of each workflow's scheduled runs, by workflow. A run of a workflow file that GitHub couldn't
// read is named after the file, so the workflow's id groups its runs, not their name.
function newestRuns(runs) {
  const newest = new Map();
  for (const r of runs) if (!newest.has(r.workflow_id) || r.created_at > newest.get(r.workflow_id).created_at) newest.set(r.workflow_id, r);
  return newest;
}
// The daily CI rows: each workflow that still has a schedule trigger, with its newest scheduled run.
// workflows is [{id, name, path, state}] and text(path) the workflow file on the default branch.
async function dailyCi(runs, workflows, text) {
  const newest = newestRuns(runs);
  const rows = await Promise.all(workflows.filter(w => w.state === "active" && newest.has(w.id)).map(async w =>
    /^\s*schedule\s*:/m.test(await text(w.path).catch(() => "")) ? { ...newest.get(w.id), name: w.name } : null));
  return rows.filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
}

// A repository's main branch, the CI checks on its newest commit, and its daily CI.
const repoFacts = repo => async () => {
  const branch = await C.defaultBranch(repo);
  const [head, runs] = await Promise.all([
    ghJson(`repos/${repo}/commits/${encodeURIComponent(branch)}`),
    ghJson(`repos/${repo}/actions/runs?event=schedule&branch=${encodeURIComponent(branch)}&per_page=100`),
  ]);
  // Only the workflows that ran on a schedule lately; their files say whether they still do.
  const workflows = await Promise.all([...newestRuns(runs.workflow_runs).keys()].map(id => ghJson(`repos/${repo}/actions/workflows/${id}`)));
  const [daily, ci] = await Promise.all([dailyCi(runs.workflow_runs, workflows, path => ghRaw(repo, path, branch)), checkRuns(repo, head.sha)]);
  return { branch, head, ci: C.ciOf(ci), daily };
};

// The open PRs that a PR is stacked on, from its base branch down to the repository's default branch.
const stackOf = p => async () => {
  const branch = await C.defaultBranch(p.repo), owner = p.repo.split("/")[0];
  const below = [];
  let base = p.pr.base.ref;
  for (let i = 0; i < 8 && base !== branch; i++) {
    const [under] = await ghJson(`repos/${p.repo}/pulls?head=${owner}:${encodeURIComponent(base)}&state=open&per_page=5`);
    if (!under) break;
    below.push(under);
    base = under.base.ref;
  }
  return below;
};

// The findings in a PR's pr-findings artifact, which test-server-common/tools/pr_findings.py writes: the
// same findings its CI posts as review comments. null when CI uploaded none for the PR's head.
const findingsOf = (p, source) => async () => {
  const art = await C.artifactFor(p.repo, "pr-findings", source);
  if (!art) return null;
  return cachedArtifact(p.repo, art, () => {}, async (zip, entries) => {
    const e = entries.find(x => x.name.endsWith("findings.json"));
    return e ? JSON.parse(await zipText(zip, e)).findings || [] : [];
  }, "findings1");
};

// The text of one file at one commit, as lines.
const fileLines = (repo, file, sha) => async () => (await ghRaw(repo, file, sha)).split("\n");

// ---------- what fails ----------
// The heading of a group of findings with one title, for n of them.
const GROUPS = {
  "Mutant survived": n => `${C.plural(n, "mutant")} ${n === 1 ? "survives" : "survive"}`,
  "Untested branch": n => C.plural(n, "untested branch", "untested branches"),
  "No test runs this line": n => `${C.plural(n, "line")} no test runs`,
  "A duvet test never runs this code": n => `${C.plural(n, "duvet test")} ${n === 1 ? "doesn't" : "don't"} reach ${n === 1 ? "its" : "their"} code`,
};
// The findings that say what fails, grouped by title in the order CI wrote them: [{heading, findings}].
// Failed-check findings are the checks themselves, and API findings are notes, so both are left out.
function groupFindings(fs) {
  const groups = new Map();
  for (const f of fs) {
    if (f.kind === "check-failed" || f.check === "api") continue;
    if (!groups.has(f.title)) groups.set(f.title, []);
    groups.get(f.title).push(f);
  }
  return [...groups].map(([title, list]) => ({ heading: (GROUPS[title] || (n => `${title}${n > 1 ? ` (${n})` : ""}`))(list.length), findings: list }));
}
// ---------- public API ----------
// The API findings that CI wrote, each naming one API in its words: "New API: Caching CMM.", "New option
// `key_id` on the K keyring, taking `&str`.", "`a` on the K took `String`, and now takes `&str`.", "`a` is
// gone from the K.", "The K is gone.". Its evidence.api is the API's id, used when the words don't match.
const API_NAME = {
  "api-new": /^New API: (.+)\.$/,
  "api-removed": /^The (.+) is gone\.$/,
  "api-option-new": / on the (.+), taking /,
  "api-option-changed": / on the (.+) took /,
  "api-option-removed": / is gone from the (.+)\.$/,
};
const OPTION_WORDS = { "api-option-new": ["Adds", "to"], "api-option-changed": ["Changes", "on"], "api-option-removed": ["Removes", "from"] };
// The line under a PR's title that says what the PR does to the public API, from its findings:
// {text, title, params}, or null when it changes none. text is like "Adds 1 public API: Caching CMM; changes
// 2 options on the Raw AES keyring". title lists each change in CI's words. params open the API types page
// at the API, when the PR changes only one; with more, the page opens at its first.
function apiLine(fs) {
  const api = fs.filter(f => API_NAME[f.kind]);
  if (!api.length) return null;
  const nameOf = f => { const m = API_NAME[f.kind].exec(f.what || ""); return m ? m[1] : (f.evidence || {}).api || "API"; };
  const parts = [];
  for (const [kind, verb] of [["api-new", "Adds"], ["api-removed", "Removes"]]) {
    const names = api.filter(f => f.kind === kind).map(nameOf);
    if (names.length) parts.push(`${verb} ${C.plural(names.length, "public API")}: ${names.join(", ")}`);
  }
  // Option changes, by kind and then by the API they are on, in CI's order.
  for (const [kind, [verb, to]] of Object.entries(OPTION_WORDS)) {
    const byApi = new Map();
    for (const f of api.filter(x => x.kind === kind)) byApi.set(nameOf(f), (byApi.get(nameOf(f)) || 0) + 1);
    for (const [name, n] of byApi) parts.push(`${verb} ${C.plural(n, "option")} ${to} the ${name}`);
  }
  const text = parts.map((p, i) => i ? p[0].toLowerCase() + p.slice(1) : p).join("; ");
  const ids = [...new Set(api.map(f => `${(f.evidence || {}).lib}|${(f.evidence || {}).api}`))];
  const one = ids.length === 1 && !/undefined/.test(ids[0]);
  return { text, title: api.map(f => (f.what || "").replace(/`/g, "")).join("\n"), params: one ? { api: ids[0] } : {} };
}
// The line's HTML. Its link opens the API types page with this PR in its PR box (Checks.openCheck);
// codePane's click listener follows it. href is where the link goes when the page is opened alone.
function apiLineHtml(line) {
  const q = new URLSearchParams(line.params).toString();
  return `<div class="pr-api" title="${esc(line.title)}">${esc(line.text)} · `
    + `<a class="api-link" href="../index.html${q ? "?" + esc(q) : ""}#api-types" data-api="${esc(line.params.api || "")}">review types ↗</a></div>`;
}

// The failed checks that no finding explains, without the check that only sums up the required ones.
const unexplained = (failed, fs) => failed.filter(c => !/all-required/.test(c.name)
  && !fs.some(f => f.links && f.links.ci_name && c.name.startsWith(f.links.ci_name)));

// Each known bug that kept tests from running, in the code the card is about: [{id, description, lang,
// lib, tests}]. tests names the test cases it skipped. d is All checks' data by library.
function knownBugs(impls, datas) {
  const out = [];
  for (const i of impls) {
    const t = (datas[i.lib] || {}).tests;
    if (!t || t.state !== "done") continue;
    for (const id of (t.servers[i.lang] || {}).bugs || []) {
      const tests = t.results.cases.filter(c => (c.why["KNOWN BUG " + id] || {})[i.lang]).map(c => `${c.c}: ${c.n}`);
      out.push({ id, description: (t.decl.bugCatalog[id] || {}).description || "", lib: i.lib, lang: i.lang, tests });
    }
  }
  return out;
}

// ---------- cells ----------
const FAILED = new Set(["failure", "timed_out", "startup_failure"]);
// One scheduled run's result. A schedule that hasn't run for over a week has stopped, whatever its last
// run did; GitHub turns off the schedules of a repository with no activity for 60 days.
function runCell(r, now = Date.now()) {
  const days = Math.floor((now - Date.parse(r.created_at)) / DAY);
  if (days > 7) return { state: "fail", text: "stopped", title: `no scheduled run for ${days} days` };
  if (r.status !== "completed") return { state: "load", text: "running" };
  if (r.conclusion === "success") return { state: "pass", text: "passed" };
  if (FAILED.has(r.conclusion)) return { state: "fail", text: "failed" };
  return { state: "zero", text: String(r.conclusion || r.status).replace(/_/g, " ") };
}
// The CI checks of one commit, in the words of the CI line under the bar: {failed, running, total} from Checks.ciOf.
function checksCell(ci) {
  if (ci.failed.length) return { state: "fail", text: `${C.fmt(ci.failed.length)} failed`, title: ci.failed.map(c => c.name).join("\n") };
  if (ci.running) return { state: "load", text: `${C.fmt(ci.running)} running` };
  return ci.total ? { state: "pass", text: `all ${C.fmt(ci.total)} pass` } : { state: "zero", text: "none ran" };
}

// ---------- drawing ----------
const reading = `<span class="dim"><i class="spin"></i>reading…</span>`;
const prLink = (repo, n, here) => `<a href="https://github.com/${esc(repo)}/pull/${n}" target="_blank">${here === repo ? "" : esc(short(repo))}#${n}</a>`;
// Markdown on one line: code spans and links.
const md = s => esc(s).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank">$1</a>');
// A link that opens one file of a commit in the code pane, at a line.
const codeLink = (repo, sha, file, line, end) =>
  `<a class="code-link" data-code="${esc(file)}" data-repo="${esc(repo)}" data-sha="${esc(sha)}" data-line="${line || ""}" data-end="${end || ""}">`
  + `<code>${esc(file.split("/").pop())}${line ? `:${line}${end && end !== line ? `–${end}` : ""}` : ""}</code></a>`;
const ok = text => `<p class="ok">✓ ${text}</p>`;
const bad = (heading, body = "") => `<div class="fail-group"><h3>✗ ${heading}</h3>${body}</div>`;
const warn = (heading, body = "") => `<div class="fail-group warn"><h3>⚠ ${heading}</h3>${body}</div>`;

// The spec's text with its MUST, SHOULD and MAY in bold, and its links to other spec files as plain words.
const SPEC_REPO = "https://github.com/awslabs/aws-encryption-sdk-specification/blob/master/";
const specText = q => esc(String(q).replace(/\[([^\]]+)\]\([^)]*\)/g, "$1"))
  .replace(/\b(MUST NOT|MUST|SHOULD NOT|SHOULD|MAY|REQUIRED|OPTIONAL)\b/g, "<b>$1</b>");
// "spec/framework/aws-kms/aws-kms-keyring.md#ondecrypt" -> its page, and "aws-kms-keyring · ondecrypt".
const specLink = target => {
  const [path, sec = ""] = String(target).replace(/^spec\//, "").split("#");
  return `<a href="${esc(SPEC_REPO + path + (sec ? "#" + sec : ""))}" target="_blank">${esc(path.split("/").pop().replace(/\.md$/, ""))}${sec ? ` · ${esc(sec)}` : ""} ↗</a>`;
};
const fact = (name, value) => `<div class="fact"><span class="k">${name}</span><span class="v">${value}</span></div>`;
const code = s => `<code>${esc(s)}</code>`;

// The facts of one finding, each a short name and its value, from what CI wrote about it. A finding of a
// kind this doesn't know shows CI's own words.
function factsOf(f) {
  const e = f.evidence || {}, out = [];
  if (f.kind === "branch-not-taken") {
    const m = /makes `(.+)` (true|false)/.exec(f.what || "");
    if (m) return [fact(`never ${m[2]}`, code(m[1]))];
  }
  if (f.kind === "line-not-run") return [];
  if (f.kind === "mutant-survived" || f.kind === "mutant-no-coverage") {
    const y = e.mutant || {}, m = /^replace (.+) with (.+)$/.exec(y.description || "");
    out.push(fact("change", m ? `${code(m[1])} → ${code(m[2])}` : esc(y.description || "")));
    if (y.tests_run !== undefined) out.push(fact("still passes", `${C.fmt(y.tests_run)} tests`));
    const w = /when `(.+?)` equals `(.+?)`/.exec((f.why || [])[0] || "");
    if (w) out.push(fact("no test checks", code(`${w[1]} == ${w[2]}`)));
    else if ((f.why || [])[0]) out.push(fact("why", md(f.why[0])));
    return out;
  }
  if (f.kind === "duvet-test-misses-code") {
    const t = e.test || {}, r = e.requirement || {};
    if (t.path) out.push(fact("test", t.repository && t.commit ? codeLink(t.repository, t.commit, t.path, t.line, t.end) : code(`${t.path.split("/").pop()}:${t.line}`)));
    const reg = (e.regions || [])[0];
    if (reg) out.push(fact("never reaches", `lines ${reg[1]}${reg[2] > reg[1] ? `–${reg[2]}` : ""}`));
    if (r.quote) out.push(`<blockquote class="spec">${specText(r.quote)}${r.target ? `<div class="where">${specLink(r.target)}</div>` : ""}</blockquote>`);
    return out;
  }
  return f.what && f.what.replace(/\.$/, "") !== f.title ? [`<div class="v">${md(f.what)}</div>`] : [];
}

// One finding: where it is, its line of code, and its facts.
function findingHtml(f, repo, sha, onRead) {
  let src = "";
  if (f.file && f.line) {
    const lines = read(`file:${repo}@${sha}:${f.file}`, fileLines(repo, f.file, sha), onRead);
    if (Array.isArray(lines) && lines[f.line - 1] !== undefined) src = `<pre class="src">${esc(lines[f.line - 1].trim())}</pre>`;
  }
  const at = f.file ? `<div class="at">${codeLink(repo, sha, f.file, f.line, f.end_line)}</div>` : "";
  return `<li class="finding">${at}${src}${factsOf(f).join("")}</li>`;
}

// The card of the PR in the PR box. impls is the code the grid shows, and datas All checks' data by library.
function prCard(prs, source, impls, datas, onRead) {
  const [p, ...named] = prs, pr = p.pr, repo = p.repo, sha = pr.head.sha;
  const state = pr.merged_at ? "merged" : pr.state === "closed" ? "closed" : pr.draft ? "draft" : "open";
  // A commons PR has no library code, so no public API of its own.
  const all = repo === C.COMMONS_REPO ? null : read(`findings:${repo}#${p.n}`, findingsOf(p, source), onRead);
  const fs = Array.isArray(all) ? all : [];
  const api = apiLine(fs);
  // The bar names the PR already; the card says only a state that changes what to do, merged or closed.
  let h = `<section class="card"><h2><a href="${esc(pr.html_url)}" target="_blank">${esc(pr.title)}</a></h2>`
    + (api ? apiLineHtml(api) : "")
    + (state === "merged" || state === "closed" ? `<div class="meta">${state}</div>` : "");

  // Context, one line each, only when it can explain a failure: a red PR under it, conflicts.
  const notes = [];
  const tested = impls.filter(i => i.repo === repo);
  if (pr.mergeable_state === "dirty") notes.push("Merge conflicts.");
  if (pr.mergeable_state === "behind") notes.push(`Behind <code>${esc(pr.base.ref)}</code>.`);
  if (repo !== C.COMMONS_REPO) {
    const below = read(`stack:${repo}#${p.n}`, stackOf(p), onRead);
    for (const q of Array.isArray(below) ? below : []) {
      const cis = read(`ci:${repo}#${q.number}`, () => C.ciFor(`${repo}#${q.number}`), onRead);
      const ci = Array.isArray(cis) && cis[0] && cis[0].ci;
      if (ci && ci.failed.length) notes.push(`Stacked on ${prLink(repo, q.number, repo)}: ${C.plural(ci.failed.length, "failed check")}.`);
    }
  }
  if (notes.length) h += `<ul class="notes">${notes.map(n => `<li>${n}</li>`).join("")}</ul>`;

  // Whether CI on each PR's head is done: until it is, green checks don't mean the PR passes.
  const wait = read("wait:" + source, () => C.ciWaitFor(source), onRead);
  const waitOf = q => wait instanceof Map ? wait.get(q.repo) : undefined;

  // A commons PR's changes are the tests that every language runs: what fails is in its language PRs.
  if (repo === C.COMMONS_REPO) {
    const red = named.map(q => [q, read(`ci:${q.repo}#${q.n}`, () => C.ciFor(`${q.repo}#${q.n}`), onRead)]);
    const lines = red.map(([q, cis]) => {
      const ci = Array.isArray(cis) && cis[0] && cis[0].ci;
      return !ci ? `<li>${prLink(q.repo, q.n)} ${reading}</li>` : ci.failed.length
        ? `<li><span title="${esc(q.pr.title)}">${prLink(q.repo, q.n)}</span>: ${C.plural(ci.failed.length, "failed check")}</li>` : "";
    }).filter(Boolean);
    const running = named.filter(q => waitOf(q) && !waitOf(q).done);
    if (lines.length) h += bad("Language PRs with failed checks", `<ul class="findings">${lines.join("")}</ul>`);
    if (running.length) h += `<p class="dim">CI is still running on ${running.map(q => `<a href="${esc(waitOf(q).url)}" target="_blank">${esc(short(q.repo))}#${q.n}</a>`).join(", ")}.</p>`;
    else if (!lines.length) h += wait === undefined ? `<p>${reading}</p>` : ok("No language PR has a failed check.");
    return h + `</section>`;
  }

  const cis = read(`ci:${repo}#${p.n}`, () => C.ciFor(`${repo}#${p.n}`), onRead);
  const ci = Array.isArray(cis) && cis[0] && cis[0].ci;
  let any = false;
  for (const g of groupFindings(fs)) {
    any = true;
    h += bad(g.heading, `<ul class="findings">${g.findings.map(f => findingHtml(f, repo, sha, onRead)).join("")}</ul>`);
  }
  // A known bug skips tests; it doesn't fail a check, but it is what the PR hasn't fixed yet. Its
  // library and language show only when the bugs are in more than one.
  const bugs = knownBugs(tested, datas);
  if (bugs.length) {
    any = true;
    const several = new Set(bugs.map(b => b.lib + "|" + b.lang)).size > 1;
    const where = b => several ? ` on ${esc(b.lib)} ${esc(b.lang)}` : "";
    h += warn(`${C.plural(bugs.length, "known bug")} ${bugs.length === 1 ? "skips" : "skip"} tests`, `<ul class="findings">${bugs.map(b =>
      `<li class="finding"><div class="at"><code>${esc(b.id)}</code></div>${fact("skips", `${C.plural(b.tests.length, "test")}${where(b)}`)}`
      + `${b.description ? fact("bug", md(b.description)) : ""}</li>`).join("")}</ul>`);
  }
  // The failed checks that no finding explains, one link each to its log.
  const other = ci ? unexplained(ci.failed, fs) : [];
  if (other.length) {
    any = true;
    h += bad(`${C.plural(other.length, "check")} failed`, `<ul class="findings">${other.map(c =>
      `<li><a href="${esc(c.html_url)}" target="_blank">${esc(c.name)}</a></li>`).join("")}</ul>`);
  }
  h += lastLine(all === undefined || !ci || wait === undefined ? undefined : { ci, w: waitOf(p), any });
  return h + `</section>`;
}

// The line that ends a PR's card: whether more may fail. got is undefined while the PR's findings, checks
// or workflow runs are read, else {ci, w, any}: ci is Checks.ciOf's, w the PR's entry of Checks.ciWaitFor,
// and any whether the card lists something that fails. All checks green says nothing while the PR's CI
// workflows haven't finished: they add the checks that test its code.
function lastLine(got) {
  if (!got) return `<p>${reading}</p>`;
  const { ci, w, any } = got;
  if (w && !w.done) return `<p class="dim"><a href="${esc(w.url)}" target="_blank">CI is still running on this commit</a>: `
    + `${C.plural(w.waiting, "workflow")} not finished</p>`;
  if (ci.running) return `<p class="dim">${C.plural(ci.running, "check")} still running, so more may fail.</p>`;
  return any ? "" : ok(`Nothing fails. All ${C.fmt(ci.total)} checks pass.`);
}

// What is missing for one library's code in one language, as list items: test server features it lacks
// and its known bugs, by name. The grid shows the rest, like the share of spec requirements done. d is All
// checks' data for the library. withLang names the language too, for a card of more than one.
function codeProblems(i, d, withLang = true) {
  const out = [], where = withLang ? `${esc(i.lib)} · ${esc(i.lang)}` : esc(i.lib);
  const t = d.tests;
  if (!C.LIBRARY[i.lib].product) out.push(`${where} has no test server.`);
  else if (t && t.state === "done") {
    const s = t.decl.servers.find(x => x.language === i.lang);
    if (!s) out.push(`${where} has no test server in this run.`);
    else {
      const all = new Set([...t.decl.catalog, ...s.supported, ...s.unsupported]);
      if (s.unsupported.length) out.push(`${where}: test server lacks ${C.fmt(s.unsupported.length)} of ${C.fmt(all.size)} features: `
        + `${s.unsupported.slice(0, 6).map(f => `<code>${esc(f)}</code>`).join(" ")}${s.unsupported.length > 6 ? ` and ${s.unsupported.length - 6} more` : ""}.`);
      const bugs = (t.servers[i.lang] || {}).bugs || [];
      if (bugs.length) out.push(`${where}: ${C.plural(bugs.length, "known bug")}: ${bugs.map(b => `<code>${esc(b)}</code>`).join(" ")}.`);
    }
  }
  return out;
}

// The card of one repository: its problems, or one line saying it has none.
function repoCard(repo, impls, datas, onRead) {
  const f = read("repo:" + repo, repoFacts(repo), onRead);
  let h = `<section class="card"><h2><a href="https://github.com/${esc(repo)}" target="_blank">${esc(short(repo))}</a></h2>`;
  if (f === undefined) return h + `<p>${reading}</p></section>`;
  if (f.error) return h + `<p class="errors">Couldn't read it: ${esc(f.error)}</p></section>`;
  let any = false;
  if (f.ci.failed.length) {
    any = true;
    h += bad(`${C.plural(f.ci.failed.length, "check")} failed on ${esc(f.branch)}`, `<ul class="findings">${f.ci.failed.slice(0, 5).map(c => `<li><a href="${esc(c.html_url)}" target="_blank">${esc(c.name)}</a></li>`).join("")}`
      + `${f.ci.failed.length > 5 ? `<li><a href="https://github.com/${esc(repo)}/commit/${esc(f.head.sha)}" target="_blank">and ${C.fmt(f.ci.failed.length - 5)} more</a></li>` : ""}</ul>`);
  }
  const daily = f.daily.map(r => [r, runCell(r)]).filter(([, c]) => c.state === "fail");
  if (daily.length) {
    any = true;
    h += bad(`Daily CI ${daily.every(([, c]) => c.text === "stopped") ? "stopped" : "failed"}`, `<ul class="findings">${daily.map(([r, c]) =>
      `<li>${C.runHtml({ url: r.html_url, at: r.created_at, name: r.name })}${c.text === "stopped" ? ` <span class="dim">${esc(c.title)}</span>` : ""}</li>`).join("")}</ul>`);
  }
  const order = i => C.LIBRARIES.findIndex(l => l.name === i.lib);
  const problems = [...impls].sort((a, b) => order(a) - order(b) || a.lang.localeCompare(b.lang)).flatMap(i => codeProblems(i, datas[i.lib] || {}, new Set(impls.map(x => x.lang)).size > 1));
  if (problems.length) {
    any = true;
    h += warn("What its code still lacks", `<ul class="findings">${problems.map(x => `<li>${x}</li>`).join("")}</ul>`);
  }
  if (!any) h += ok("Nothing wrong.");
  return h + `</section>`;
}

// The column's HTML. source is the PR box when it holds a PR, else "". lang is the Language box. impls is
// the code the grid shows, and datas All checks' data for each library, by summary id.
function html({ source, lang, impls, datas, onRead }) {
  const out = [];
  if (source) {
    const prs = read("prs:" + source, () => C.prsFor(source), onRead);
    out.push(prs === undefined ? `<section class="card"><p>${reading}</p></section>`
      : prs.error ? `<section class="card"><p class="errors">Couldn't read the PR: ${esc(prs.error)}</p></section>`
      : prCard(prs, source, impls, datas, onRead));
  }
  const repos = [...new Set(impls.map(i => i.repo))];
  // Every language's code at once spans a dozen repositories, too many cards to read.
  // With a PR, the column is only about what the PR fails: a repository's own problems are not.
  if (!source && (lang || repos.length <= 2)) for (const repo of repos) out.push(repoCard(repo, impls.filter(i => i.repo === repo), datas, onRead));
  return out.join("");
}

// ---------- the code pane ----------
// Makes the "code" links inside root open their file in pane (../code/pane.js), with each line marked by
// what the checks found on it (../code/tree.js) and the lines a finding is about. The marks come from the
// data All checks already read for the code that holds the file. ctx() returns {impls, datas, findings, prs}
// for the page as it is now drawn.
// It also makes the PR card's "review types" link open the API types page inside the dashboard.
function codePane(root, pane, ctx) {
  root.addEventListener("click", e => {
    const a = e.target.closest("a.api-link");
    if (!a) return;
    e.preventDefault();
    C.openCheck("api-types", a.dataset.api ? { api: a.dataset.api } : {});
  });
  window.CodePane.attach(root, pane, async want => {
    const c = ctx();
    // The code whose folder holds the file most closely, like esdk/shims/aws-esdk-cpp/ over esdk/.
    const depth = i => Math.max(0, ...(i.dirs || []).map(x => x.length));
    const impl = c.impls.filter(i => i.repo === want.repo && C.ownsFile(i, want.file)).sort((a, b) => depth(b) - depth(a))[0];
    const T = window.CodeTree;
    const file = impl && T.collect(impl, c.datas[impl.lib] || {}).files.get(want.file);
    const p = (c.prs || []).find(q => q.repo === want.repo);
    const changes = p ? await C.prChanges(p).catch(() => null) : null;
    return { marks: file ? T.lineMarks(file) : new Map(), changed: changes ? changes.get(want.file) : undefined, findings: c.findings || [],
      proofs: !!(impl && impl.proofs !== undefined), note: file && file.cov ? "" : "No coverage for this file.",
      impl, data: impl && c.datas[impl.lib], cov: file ? file.cov : null, onPr: !!changes, source: c.source || "" };
  });
}

// The findings the code pane marks, once they are read: those of the PR in the PR box.
const findingsRead = source => {
  const prs = got.get("prs:" + source);
  if (!Array.isArray(prs)) return { prs: [], findings: [] };
  const fs = got.get(`findings:${prs[0].repo}#${prs[0].n}`);
  return { prs, findings: Array.isArray(fs) ? fs : [] };
};

const Side = { html, codePane, findingsRead, findingHtml, dailyCi, runCell, checksCell, lastLine, groupFindings, unexplained, knownBugs, apiLine, apiLineHtml };
if (node) module.exports = Side;
else window.Side = Side;
})();
