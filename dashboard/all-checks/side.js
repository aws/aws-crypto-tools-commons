// The column beside the All checks grid.
// With a PR in the PR box, it starts with the PR: its changes, its CI checks and its findings.
// With one language picked, or a PR whose code is in at most two repositories, a card per repository follows:
// its main branch, its daily CI, and for each library and language the grid shows, the test server and spec.
// index.html calls Side.html on every draw. A fact that it still has to read shows as reading, and onRead
// draws the page again once it arrives.
(() => {
"use strict";
const node = typeof module !== "undefined";
const C = node ? require("../checks.js") : window.Checks;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const short = repo => repo.split("/")[1];
const agoText = at => (typeof ago === "function" ? ago(at) : at);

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

// A repository's main branch, its daily CI and how many PRs are open. The count of open PRs comes from
// GitHub's search, which has its own lower rate limit, so the card goes on without it when it fails.
const repoFacts = repo => async () => {
  const branch = await C.defaultBranch(repo);
  const [head, runs, open] = await Promise.all([
    ghJson(`repos/${repo}/commits/${encodeURIComponent(branch)}`),
    ghJson(`repos/${repo}/actions/runs?event=schedule&branch=${encodeURIComponent(branch)}&per_page=100`),
    ghJson(`search/issues?q=${encodeURIComponent(`repo:${repo} is:pr is:open`)}&per_page=1`).then(j => j.total_count, () => null),
  ]);
  // Only the workflows that ran on a schedule lately; their files say whether they still do.
  const ids = [...newestRuns(runs.workflow_runs).keys()];
  const workflows = await Promise.all(ids.map(id => ghJson(`repos/${repo}/actions/workflows/${id}`)));
  const daily = await dailyCi(runs.workflow_runs, workflows, path => ghRaw(repo, path, branch));
  return { branch, sha: head.sha, at: head.commit.committer.date, daily, open };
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

// ---------- cells ----------
const FAILED = new Set(["failure", "timed_out", "startup_failure"]);
const DAY = 864e5;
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
// One PR's CI checks, in the words of the CI line under the bar: {failed, running, total} from Checks.ciOf.
function checksCell(ci) {
  if (ci.failed.length) return { state: "fail", text: `${C.fmt(ci.failed.length)} failed`, title: ci.failed.map(c => c.name).join("\n") };
  if (ci.running) return { state: "load", text: `${C.fmt(ci.running)} running` };
  return ci.total ? { state: "pass", text: `all ${C.fmt(ci.total)} pass` } : { state: "zero", text: "none ran" };
}

// ---------- drawing ----------
const reading = `<i class="spin"></i>reading…`;
const row = (label, td) => `<tr><th>${esc(label)}</th>${td}</tr>`;
const text = html => `<td>${html}</td>`;
const table = rows => `<table class="list">${rows.join("")}</table>`;
const prLink = p => `<a href="https://github.com/${esc(p.repo)}/pull/${p.n}" target="_blank" title="${esc((p.pr && p.pr.title) || "")}">${esc(short(p.repo))}#${p.n}</a>`;

// The card of the PR in the PR box. A commons PR also lists the language PRs that it tests with.
function prCard(prs, cis, source, onRead) {
  const [p, ...named] = prs, pr = p.pr;
  const ciOf = q => cis && !cis.error && (cis.find(x => x.name === `${short(q.repo)}#${q.n}`) || {}).ci;
  const state = pr.merged_at ? "merged" : pr.state === "closed" ? "closed" : pr.draft ? "draft" : "open";
  let h = `<section class="card"><h2><a href="${esc(pr.html_url)}" target="_blank">${esc(pr.title)}</a></h2>`
    + `<div class="note">${prLink(p)} · ${state} · ${esc(pr.user.login)} · updated ${esc(agoText(pr.updated_at))}</div>`;
  const ci = ciOf(p);
  const overrides = C.overridesOf(pr.body);
  h += table([
    row("Branch", text(`${esc(pr.head.ref)} → ${esc(pr.base.ref)}`)),
    row("Changes", text(`${C.plural(pr.changed_files, "file")} · +${C.fmt(pr.additions)} −${C.fmt(pr.deletions)}`)),
    row("Checks", ci ? C.cellHtml(checksCell(ci)) : text(cis && cis.error ? "couldn't read" : reading)),
    ...(p.repo === C.COMMONS_REPO ? [] : [row("Test servers from", text(overrides.length ? overrides.map(prLink).join(" · ") : "commons main"))]),
  ]);
  if (ci && ci.failed.length) h += `<h3>Failed checks</h3>` + table(ci.failed.map(c => `<tr><td><a href="${esc(c.html_url)}" target="_blank">${esc(c.name)}</a></td></tr>`));
  // A commons PR has no findings: its changes are the tests every language runs.
  if (named.length) {
    h += `<h3>Language PRs</h3>` + table(named.map(q => `<tr><td>${prLink(q)}</td>${ciOf(q) ? C.cellHtml(checksCell(ciOf(q))) : text(reading)}</tr>`));
  } else if (p.repo !== C.COMMONS_REPO) {
    // Failed checks are listed above, so their findings are left out.
    const all = read(`findings:${p.repo}#${p.n}`, findingsOf(p, source), onRead);
    const fs = Array.isArray(all) ? all.filter(f => f.kind !== "check-failed") : all;
    h += `<h3>Findings</h3>` + (fs === undefined ? `<div class="note">${reading}</div>`
      : fs === null ? table([`<tr><td>none uploaded for this commit</td></tr>`])
      : fs.error ? `<div class="errors">Couldn't read them: ${esc(fs.error)}</div>`
      : !fs.length ? table([`<tr><td>none</td></tr>`])
      : table(fs.map(f => `<tr><td>${esc(f.title)}</td><td>${f.file
        ? `<a href="https://github.com/${esc(p.repo)}/blob/${esc(pr.head.sha)}/${esc(f.file)}${f.line ? `#L${f.line}` : ""}" target="_blank">${esc(f.file.split("/").pop())}${f.line ? ":" + f.line : ""}</a>`
        : "the whole PR"}</td></tr>`)));
  }
  return h + `</section>`;
}

// What the grid's summaries read about one library's code in one language: its folders, its test server,
// and its spec. d is All checks' data for the library, by summary id.
function codeHtml(i, d) {
  const rows = [row("Folders", text(i.dirs ? esc(i.dirs.join(", ")) : "the whole repository"))];
  const t = d.tests;
  if (!C.LIBRARY[i.lib].product) rows.push(row("Test server", text("not set up")));
  else if (!t || t.state === "load") rows.push(row("Test server", text(reading)));
  else if (t.state !== "done") rows.push(row("Test server", text(esc(t.reason || t.error || "not set up"))));
  else {
    const s = t.decl.servers.find(x => x.language === i.lang);
    if (!s) rows.push(row("Test server", text("not in this run")));
    else {
      const folder = s.path.replace(/\/?feature-config\.json$/, "");
      const all = new Set([...t.decl.catalog, ...s.supported, ...s.unsupported]);
      const bugs = (t.servers && t.servers[i.lang] && t.servers[i.lang].bugs) || [];
      rows.push(row("Test server", text(`<a href="https://github.com/${esc(s.repo)}/tree/${esc(s.ref)}/${esc(folder)}" target="_blank">${esc(short(s.repo))}/${esc(folder)}</a>`)),
        row("Features", text(`${C.fmt(s.supported.length)} of ${C.fmt(all.size)} supported`)),
        row("Not supported", text(s.unsupported.length ? esc(s.unsupported.join(", ")) : "none")),
        row("Known bugs", text(C.plural(bugs.length, "known bug") + bugs.map(b => `<br><small>${esc(b)}</small>`).join(""))));
    }
  }
  const D = C.summaries.duvet, duvet = d.duvet;
  if (!C.applies(C.ROW.duvet, i)) rows.push(row("Spec", text("doesn't apply")));
  else if (!duvet || duvet.loading && !duvet.columns) rows.push(row("Spec", text(reading)));
  else {
    const col = (duvet.columns || []).find(c => c.langs.includes(i.lang));
    if (!col || col.state !== "done") rows.push(row("Spec", text(col && col.state === "load" ? reading : "not set up")));
    else {
      const n = D.count(col.specs);
      rows.push(row("Spec", text(`${C.fmt(n.done)} of ${C.fmt(n.n)} requirements done${n.exc ? ` · ${C.fmt(n.exc)} by exception` : ""}`
        + ` · ${C.plural(Object.keys(col.specs).length, "spec")}`)));
    }
  }
  return `<h3>${esc(i.lib)} · ${esc(i.lang)}</h3>` + table(rows);
}

// The card of one repository: its main branch, its daily CI, and the code of it that the grid shows.
function repoCard(repo, impls, datas, onRead) {
  const f = read("repo:" + repo, repoFacts(repo), onRead);
  let h = `<section class="card"><h2><a href="https://github.com/${esc(repo)}" target="_blank">${esc(short(repo))}</a></h2>`;
  if (f === undefined) h += `<div class="note">${reading}</div>`;
  else if (f.error) h += `<div class="errors">Couldn't read it: ${esc(f.error)}</div>`;
  else {
    h += `<div class="note">${esc(f.branch)} ${C.commitHtml(repo, f.sha)} · ${esc(agoText(f.at))}`
      + (f.open === null ? "" : ` · <a href="https://github.com/${esc(repo)}/pulls" target="_blank">${C.plural(f.open, "open PR")}</a>`) + `</div>`;
    h += `<h3>Daily CI</h3>` + table(f.daily.length
      ? f.daily.map(r => `<tr><td>${C.runHtml({ url: r.html_url, at: r.created_at, name: r.name })}</td>${C.cellHtml(runCell(r))}</tr>`)
      : [`<tr><td>no scheduled runs</td>${C.cellHtml({ state: "none" })}</tr>`]);
  }
  return h + impls.map(i => codeHtml(i, datas[i.lib] || {})).join("") + `</section>`;
}

// The column's HTML. source is the PR box when it holds a PR, else "". lang is the Language box. impls is
// the code the grid shows, and datas All checks' data for each library, by summary id.
function html({ source, lang, impls, datas, onRead }) {
  const out = [];
  if (source) {
    const prs = read("prs:" + source, () => C.prsFor(source), onRead);
    const cis = read("ci:" + source, () => C.ciFor(source), onRead);
    out.push(prs === undefined ? `<section class="card"><div class="note">${reading}</div></section>`
      : prs.error ? `<section class="card"><div class="errors">Couldn't read the PR: ${esc(prs.error)}</div></section>`
      : prCard(prs, cis, source, onRead));
  }
  const repos = [...new Set(impls.map(i => i.repo))];
  // Every language's code at once spans a dozen repositories, too many cards to read.
  if (lang || repos.length <= 2) for (const repo of repos) out.push(repoCard(repo, impls.filter(i => i.repo === repo), datas, onRead));
  return out.join("");
}

const Side = { html, dailyCi, runCell, checksCell };
if (node) module.exports = Side;
else window.Side = Side;
})();
