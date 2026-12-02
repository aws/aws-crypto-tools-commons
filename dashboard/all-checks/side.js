// The column beside the All checks grid. It puts what the grid shows in context.
// With a PR in the PR box, the PR's card says what the PR does, where it sits in its stack, what it changes,
// what else its CI tested, what it adds, and what keeps it from merging.
// With one language picked, or a PR, each repository of the code that the grid shows gets a card too:
// how its main branch is doing, what merged lately, what is in flight, and how far each library's test
// server and spec have come.
// index.html calls Side.html on every draw. A fact that is still being read shows as reading, and onRead
// draws the page again when it arrives.
(() => {
"use strict";
const node = typeof module !== "undefined";
const C = node ? require("../checks.js") : window.Checks;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const short = repo => repo.split("/")[1];
const agoText = at => (typeof ago === "function" ? ago(at) : at);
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

// A repository's main branch and its CI, its daily CI, its latest merges, its open PRs and its latest release.
const repoFacts = repo => async () => {
  const info = await ghJson(`repos/${repo}`), branch = info.default_branch;
  const [head, runs, closed, open, release] = await Promise.all([
    ghJson(`repos/${repo}/commits/${encodeURIComponent(branch)}`),
    ghJson(`repos/${repo}/actions/runs?event=schedule&branch=${encodeURIComponent(branch)}&per_page=100`),
    ghJson(`repos/${repo}/pulls?state=closed&base=${encodeURIComponent(branch)}&sort=updated&direction=desc&per_page=30`),
    ghJson(`repos/${repo}/pulls?state=open&sort=updated&direction=desc&per_page=100`),
    ghJson(`repos/${repo}/releases/latest`).catch(() => null),
  ]);
  // Only the workflows that ran on a schedule lately; their files say whether they still do.
  const workflows = await Promise.all([...newestRuns(runs.workflow_runs).keys()].map(id => ghJson(`repos/${repo}/actions/workflows/${id}`)));
  const [daily, ci] = await Promise.all([dailyCi(runs.workflow_runs, workflows, path => ghRaw(repo, path, branch)), checkRuns(repo, head.sha)]);
  return { info, branch, head, ci: C.ciOf(ci), daily, open,
    merged: closed.filter(p => p.merged_at).sort((a, b) => b.merged_at.localeCompare(a.merged_at)).slice(0, 5), release };
};

// The PRs that a PR is stacked on, from its repository's default branch up, and the open PRs stacked on it.
// behind is how many commits its base branch has that it doesn't.
const stackOf = p => async () => {
  const branch = await C.defaultBranch(p.repo), owner = p.repo.split("/")[0];
  const list = q => ghJson(`repos/${p.repo}/pulls?${q}&per_page=30`);
  const below = [];
  let base = p.pr.base.ref;
  for (let i = 0; i < 8 && base !== branch; i++) {
    // An open PR from the branch wins over a closed one.
    const [under] = (await list(`head=${owner}:${encodeURIComponent(base)}&state=all`))
      .sort((a, b) => (a.state === "open" ? 0 : 1) - (b.state === "open" ? 0 : 1) || b.number - a.number);
    if (!under) break;
    below.unshift(under);
    base = under.base.ref;
  }
  const [above, cmp] = await Promise.all([list(`base=${encodeURIComponent(p.pr.head.ref)}&state=open`),
    ghJson(`repos/${p.repo}/compare/${encodeURIComponent(p.pr.base.ref)}...${p.pr.head.sha}`).catch(() => null)]);
  return { branch, root: base, below, above, behind: cmp ? cmp.behind_by : null };
};

// When the PR's head was pushed, and its reviews.
const prFacts = p => async () => {
  const [commit, reviews] = await Promise.all([ghJson(`repos/${p.repo}/commits/${p.pr.head.sha}`),
    ghJson(`repos/${p.repo}/pulls/${p.n}/reviews?per_page=100`)]);
  return { pushed: commit.commit.committer.date, reviews };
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

// ---------- what a PR says and changes ----------
// Markdown on one line: code spans, links, and #N for a PR of the same repository.
function md(s, repo) {
  let h = esc(s).replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank">$1</a>');
  if (repo) h = h.replace(/(^|[\s(])#(\d+)\b/g, `$1<a href="https://github.com/${esc(repo)}/pull/$2" target="_blank">#$2</a>`);
  return h;
}
// What a PR's description says it does: the template's "Description of changes" section, or else all of
// the description, without its code blocks and the license line.
function aboutOf(body) {
  let s = String(body || "").replace(/\r/g, "");
  const m = s.match(/^#+\s*Description of changes[^\n]*\n([\s\S]*?)(?=\n#+\s|(?![\s\S]))/im);
  if (m) s = m[1];
  return s.replace(/```[\s\S]*?```/g, "").replace(/^By submitting this pull request.*$/gm, "").trim();
}
// Markdown text as HTML blocks: paragraphs and bullet lists.
function blocks(text, repo) {
  const out = [];
  let para = [], list = null;
  const endPara = () => { if (para.length) out.push(`<p>${md(para.join(" "), repo)}</p>`); para = []; };
  const endList = () => { if (list) out.push(`<ul>${list.map(x => `<li>${md(x, repo)}</li>`).join("")}</ul>`); list = null; };
  for (const line of text.split("\n")) {
    const item = line.match(/^\s*[-*]\s+(.*)$/);
    if (item) { endPara(); (list ??= []).push(item[1]); }
    else if (!line.trim()) { endPara(); endList(); }
    else { endList(); para.push(line.replace(/^#+\s*/, "").trim()); }
  }
  endPara(); endList();
  return out;
}

// The kinds of file a PR can change, in the order its card lists them. The first that matches wins.
const KINDS = [
  ["library code", f => C.isLibraryCode(f)],
  ["test server", f => /test-server/.test(f)],
  ["tests", f => /(^|\/)tests?\//.test(f) || /_test\.\w+$|Test\.\w+$/.test(f)],
  ["examples", f => /(^|\/)examples?\//.test(f)],
  ["spec annotations", f => /(^|\/)\.duvet\//.test(f)],
  ["docs", f => /\.md$/i.test(f)],
  ["build and CI", () => true],
];
// A PR's changed files in groups of one code and one kind: [{owner, kind, files}]. owner is the code the
// file belongs to, like "MPL rust", or its folder when no library's code holds it.
function changesOf(files, impls) {
  // The C++ shim's folder is inside the ESDK's, so the code with the longest folder is asked first.
  const ordered = [...impls].sort((a, b) => Math.max(0, ...(b.dirs || []).map(d => d.length)) - Math.max(0, ...(a.dirs || []).map(d => d.length)));
  const groups = new Map();
  for (const f of files) {
    const impl = ordered.find(i => C.ownsFile(i, f.filename));
    const owner = impl ? `${impl.lib} · ${impl.lang}` : f.filename.includes("/") ? f.filename.split("/").slice(0, 2).join("/").replace(/\/[^/]*\.[^/]*$/, "") : "top folder";
    const kind = KINDS.find(([, test]) => test(f.filename))[0];
    const k = owner + "|" + kind;
    if (!groups.has(k)) groups.set(k, { owner, kind, files: [] });
    groups.get(k).files.push(f);
  }
  const rank = g => KINDS.findIndex(([k]) => k === g.kind);
  return [...groups.values()].sort((a, b) => a.owner.localeCompare(b.owner) || rank(a) - rank(b));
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
const td = html => `<td>${html}</td>`;
const rows = trs => `<table class="list ctx">${trs.join("")}</table>`;
const prLink = (repo, n, here) => `<a href="https://github.com/${esc(repo)}/pull/${n}" target="_blank">${here === repo ? "" : esc(short(repo))}#${n}</a>`;
const fileLink = (repo, sha, f, line) =>
  `<a href="https://github.com/${esc(repo)}/blob/${esc(sha)}/${esc(f)}${line ? `#L${line}` : ""}" target="_blank"><code>${esc(f.split("/").pop())}${line ? ":" + line : ""}</code></a>`;
const names = list => list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
const the = lib => `the ${lib}`;

// The checks cell of one PR, read with Checks.ciFor.
function ciTd(repo, n, onRead) {
  const key = `${repo}#${n}`;
  const cis = read("ci:" + key, () => C.ciFor(key), onRead);
  if (cis === undefined) return td(reading);
  if (cis.error) return td("couldn't read");
  const entry = cis.find(x => x.name === `${short(repo)}#${n}`);
  return entry ? C.cellHtml(checksCell(entry.ci)) : td("none ran");
}

const MERGE = { clean: "GitHub can merge it.", has_hooks: "GitHub can merge it.", unstable: "GitHub can merge it, but some checks failed.",
  blocked: "It can't merge yet: a required check or review is missing.", behind: "It is behind its base branch.",
  dirty: "It has merge conflicts.", draft: "It is a draft.", unknown: "GitHub is still working out whether it can merge." };
const REVIEW = { APPROVED: "approved", CHANGES_REQUESTED: "asked for changes", COMMENTED: "commented" };

// The card of the PR in the PR box. grid is the code the grid shows, and datas All checks' data by library.
function prCard(prs, source, impls, datas, onRead) {
  const [p, ...named] = prs, pr = p.pr, repo = p.repo;
  const facts = read(`pr:${repo}#${p.n}`, prFacts(p), onRead);
  const state = pr.merged_at ? "merged" : pr.state === "closed" ? "closed" : pr.draft ? "draft" : "open";
  let h = `<section class="card"><h2><a href="${esc(pr.html_url)}" target="_blank">${esc(pr.title)}</a></h2>`
    + `<div class="meta">${prLink(repo, p.n)} · ${state} · by ${esc(pr.user.login)} · opened ${esc(agoText(pr.created_at))}`
    + (facts && !facts.error ? ` · last push ${esc(agoText(facts.pushed))}` : "") + `</div>`;

  // What it does, in its own words. A long description folds after its first blocks.
  const about = blocks(aboutOf(pr.body), repo);
  h += `<h3>What it does</h3>` + (!about.length ? `<p class="dim">Its description says nothing.</p>`
    : about.length <= 4 ? about.join("") : about.slice(0, 3).join("") + `<details data-id="about:${esc(repo)}#${p.n}"><summary>All of it</summary>${about.slice(3).join("")}</details>`);

  // Where it sits: the PRs it is stacked on, and the ones stacked on it.
  const stack = read(`stack:${repo}#${p.n}`, stackOf(p), onRead);
  h += `<h3>Where it sits</h3>`;
  if (stack === undefined) h += `<p>${reading}</p>`;
  else if (stack.error) h += `<p class="errors">Couldn't read its stack: ${esc(stack.error)}</p>`;
  else {
    const line = (q, depth, me) => `<tr><td><span style="padding-left:${depth * 18}px">${depth ? "└ " : ""}${prLink(repo, q.number, repo)} ${esc(q.title)}`
      + `${me ? ` <b class="me">this PR</b>` : q.state !== "open" ? ` <span class="dim">(${q.merged_at ? "merged" : "closed"})</span>` : ""}</span></td>${ciTd(repo, q.number, onRead)}</tr>`;
    const trs = [`<tr><td><code>${esc(stack.root)}</code></td>${td(`<span class="dim">${stack.root === stack.branch ? "default branch" : "branch"}</span>`)}</tr>`];
    stack.below.forEach((q, i) => trs.push(line(q, i + 1, false)));
    trs.push(line({ ...pr, number: p.n }, stack.below.length + 1, true));
    stack.above.forEach(q => trs.push(line(q, stack.below.length + 2, false)));
    h += rows(trs);
    h += `<p>${stack.behind === null ? "" : stack.behind ? `Its base branch <code>${esc(pr.base.ref)}</code> has ${C.plural(stack.behind, "commit")} it doesn't. Merge the base in before merging.`
      : `It has every commit of its base branch <code>${esc(pr.base.ref)}</code>.`}</p>`;
  }

  // What it changes, by code and kind of file.
  {
    const files = read(`files:${repo}#${p.n}`, () => C.prFiles(p), onRead);
    h += `<h3>What it changes <small>${C.plural(pr.changed_files, "file")} · +${C.fmt(pr.additions)} −${C.fmt(pr.deletions)}</small></h3>`;
    if (files === undefined) h += `<p>${reading}</p>`;
    else if (files.error) h += `<p class="errors">Couldn't read its files: ${esc(files.error)}</p>`;
    else {
      const repoImpls = C.IMPLEMENTATIONS.filter(i => i.repo === repo);
      h += rows(changesOf(files, repoImpls).map(g => {
        const plus = g.files.reduce((n, f) => n + (f.additions || 0), 0), minus = g.files.reduce((n, f) => n + (f.deletions || 0), 0);
        const shown = g.files.slice(0, 4).map(f => fileLink(repo, pr.head.sha, f.filename)).join(", ") + (g.files.length > 4 ? `, and ${g.files.length - 4} more` : "");
        return `<tr><td class="nowrap">${esc(g.owner)}</td><td class="nowrap">${esc(g.kind)}</td><td class="n">${C.plural(g.files.length, "file")}</td>`
          + `<td class="n dim">+${C.fmt(plus)} −${C.fmt(minus)}</td><td>${shown}</td></tr>`;
      }));
      // What else its CI tested: the code that uses the library code it changes. A PR that changes no
      // library code, only tests or examples, is about the code that holds them.
      const owning = test => repoImpls.filter(i => files.some(f => C.ownsFile(i, f.filename) && test(f.filename)));
      const changedImpls = [owning(C.isLibraryCode), owning(() => true)].find(l => l.length) || [];
      const changed = new Set(changedImpls.map(i => i.lib));
      const tested = impls.filter(i => i.repo === repo && !changedImpls.includes(i));
      const testedLibs = [...new Set(tested.map(i => i.lib))];
      if (testedLibs.length) {
        const langs = lib => tested.filter(i => i.lib === lib).map(i => i.lang).join(", ");
        const users = testedLibs.filter(l => !changed.has(l) && C.LIBRARY[l].uses.some(u => changed.has(u)));
        const which = names(testedLibs.map(l => `${the(l)} (${langs(l)})`));
        const one = testedLibs.length === 1;
        h += `<p>${users.length === testedLibs.length
          ? `${which.replace(/^t/, "T")} ${one ? "uses" : "use"} ${names([...changed].map(the))}, so this PR's CI tested ${one ? "it" : "them"} too.`
          : `This PR's CI also tested ${which}.`}</p>`;
      }
    }
  }

  // The test servers it runs against: the commons and language PRs that its Test-Server-Override line names.
  if (repo === C.COMMONS_REPO) {
    if (named.length) h += `<h3>The language PRs it tests</h3><p>Its CI runs each language's test server from these PRs:</p>`
      + rows(named.map(q => `<tr><td>${prLink(q.repo, q.n)} ${esc(q.pr.title)}</td>${ciTd(q.repo, q.n, onRead)}</tr>`));
  } else {
    const over = C.overridesOf(pr.body);
    h += `<h3>The test servers it runs against</h3>`;
    if (!over.length) h += `<p>Its CI runs the cross-language tests from commons main.</p>`;
    else {
      const others = over.map(o => read(`pull:${o.repo}#${o.n}`, () => ghJson(`repos/${o.repo}/pulls/${o.n}`), onRead));
      h += `<p>Its CI runs the cross-language tests from these PRs instead of their main branches:</p>`
        + rows(over.map((o, i) => `<tr><td>${prLink(o.repo, o.n)} ${others[i] === undefined ? reading : others[i].error ? "" : esc(others[i].title)}`
          + `${others[i] && others[i].state === "closed" ? ` <span class="dim">(${others[i].merged_at ? "merged" : "closed"})</span>` : ""}</td>${ciTd(o.repo, o.n, onRead)}</tr>`));
    }
  }

  // What it adds: spec requirements it gets done, and API.
  if (repo !== C.COMMONS_REPO) {
    const all = read(`findings:${repo}#${p.n}`, findingsOf(p, source), onRead);
    const fs = Array.isArray(all) ? all : [];
    h += `<h3>What it adds</h3>` + specChanges(impls.filter(i => i.repo === repo), datas);
    for (const f of fs.filter(f => f.check === "api"))
      h += `<p>${md(f.what, repo)} ${f.file ? fileLink(repo, pr.head.sha, f.file, f.line) : ""}${(f.why || [])[0] ? `<br><span class="dim">${md(f.why[0], repo)}</span>` : ""}</p>`;

    // What keeps it from merging: each failed check with the findings that explain it.
    const cis = read("ci:" + `${repo}#${p.n}`, () => C.ciFor(`${repo}#${p.n}`), onRead);
    const ci = cis && !cis.error && (cis.find(x => x.name === `${short(repo)}#${p.n}`) || {}).ci;
    h += `<h3>What keeps it from merging</h3>`;
    h += `<p>${MERGE[pr.mergeable_state] || ""} ${facts && !facts.error ? reviewsText(facts.reviews, pr) : ""}</p>`;
    if (!ci) h += `<p>${cis && cis.error ? "Couldn't read its checks." : reading}</p>`;
    else if (!ci.failed.length) h += `<p>${ci.running ? `${C.plural(ci.running, "check")} still running. None failed so far.` : `All ${C.fmt(ci.total)} checks pass.`}</p>`;
    else {
      const left = fs.filter(f => f.kind !== "check-failed" && f.check !== "api");
      for (const c of ci.failed) {
        const mine = left.filter(f => f.links && f.links.ci_name && c.name.startsWith(f.links.ci_name));
        h += rows([`<tr><td><a href="${esc(c.html_url)}" target="_blank">${esc(c.name)}</a></td>${C.cellHtml({ state: "fail", text: "failed" })}</tr>`]);
        h += mine.length ? findingList(mine, repo, pr.head.sha)
          : `<p class="dim">${/all-required/.test(c.name) ? "It fails when any required check fails." : "No finding explains it: open the check's log."}</p>`;
      }
      if (all === undefined) h += `<p>${reading}</p>`;
      else if (all === null) h += `<p class="dim">Its CI uploaded no findings for this commit.</p>`;
    }
  }
  return h + `</section>`;
}

// What the reviewers did: the newest review of each person, who is asked to review, and how many comments.
// The findings bot's comments are reviews too, so bots are left out of the reviewers.
function reviewsText(reviews, pr) {
  const last = new Map();
  for (const r of reviews) if (REVIEW[r.state] && r.user.type !== "Bot") last.set(r.user.login, REVIEW[r.state]);
  const done = [...last].map(([who, what]) => `${esc(who)} ${what}`);
  const asked = [...(pr.requested_reviewers || []).map(u => u.login), ...(pr.requested_teams || []).map(t => t.name)].map(esc);
  return (done.length ? `${names(done)}.` : "No reviews yet.") + (asked.length ? ` Waiting on ${names(asked)}.` : "")
    + (pr.review_comments ? ` ${C.plural(pr.review_comments, "comment")} on the diff.` : "");
}

// A list of findings: what each found, where, and why it matters. A finding whose text only repeats its
// title shows the title alone.
const findingList = (fs, repo, sha) => `<ul class="findings">${fs.map(f => {
  const what = f.what && f.what.replace(/\.$/, "") !== f.title ? `<br>${md(f.what, repo)}` : "";
  const why = (f.why || [])[0] ? `${what ? " " : "<br>"}<span class="dim">${md(f.why[0], repo)}</span>` : "";
  return `<li><b>${esc(f.title)}</b> ${f.file ? fileLink(repo, sha, f.file, f.line) : ""}${what}${why}</li>`;
}).join("")}</ul>`;

// The specs whose requirements a PR gets done, or undoes, against main's duvet report of the same code.
// Code with no report on main yet lists every spec its report has.
function specChanges(impls, datas) {
  const D = C.summaries.duvet, out = [], seen = new Set();
  let waiting = false;
  for (const i of impls) {
    const duvet = (datas[i.lib] || {}).duvet;
    const col = duvet && (duvet.columns || []).find(c => c.langs.includes(i.lang));
    if (!C.applies(C.ROW.duvet, i) || (col && seen.has(i.lib + "|" + col.key))) continue;
    if (!col || col.state === "load") { waiting = true; continue; }
    seen.add(i.lib + "|" + col.key);
    if (col.state !== "done") continue;
    const where = `${esc(i.lib)} · ${esc(col.label)}`;
    const base = col.base ? col.base.specs : null;
    for (const s of [...new Set([...Object.keys(col.specs), ...Object.keys(base || {})])].sort()) {
      const now = D.count(col.specs, undefined, s), was = D.count(base || {}, undefined, s);
      if (!now.n && !was.n) continue;
      if (base && now.done === was.done && now.n === was.n) continue;
      const title = (col.specs[s] || base[s]).title || s;
      out.push(`<li><b>${esc(title)}</b> <span class="dim">${esc(s)}</span><br>${C.fmt(now.done)} of ${C.fmt(now.n)} requirements done in ${where}`
        + (base ? `, against ${C.fmt(was.done)} of ${C.fmt(was.n)} on main.` : `. Main has no duvet report of ${where} to compare with.`) + `</li>`);
    }
  }
  if (out.length) return `<ul class="findings">${out.join("")}</ul>`;
  return `<p class="dim">${waiting ? reading : "It gets no spec requirement done that main doesn't."}</p>`;
}

// One library's code in one language: what it is, its test server's features and known bugs, and its spec.
// d is All checks' data for the library, by summary id.
function codeHtml(i, d) {
  const where = i.dirs ? `, in <code>${esc(i.dirs.join(", "))}</code>` : "";
  const made = i.dafny ? "Generated from this repository's Dafny code." : i.lang === "rust-cpp" ? `A C++ wrapper of the Rust ESDK${where}.` : `Written by hand${where}.`;
  let h = `<h3>${esc(i.lib)} · ${esc(i.lang)}</h3><p>${esc(C.LIBRARY[i.lib].about)} ${made}</p>`;
  const t = d.tests;
  if (!C.LIBRARY[i.lib].product) h += `<p>It has no test server yet.</p>`;
  else if (!t || t.state === "load") h += `<p>${reading}</p>`;
  else if (t.state !== "done") h += `<p>Its test server: ${esc(t.reason || t.error || "not set up")}.</p>`;
  else {
    const s = t.decl.servers.find(x => x.language === i.lang);
    if (!s) h += `<p>Its test server is not in this run.</p>`;
    else {
      const folder = s.path.replace(/\/?feature-config\.json$/, "");
      const all = new Set([...t.decl.catalog, ...s.supported, ...s.unsupported]);
      const others = t.decl.servers.filter(x => x !== s);
      // The features it lacks, the ones most other servers have first.
      const lacks = s.unsupported.map(f => [f, others.filter(o => o.supported.includes(f)).length]).sort((a, b) => b[1] - a[1]);
      h += `<p>Its <a href="https://github.com/${esc(s.repo)}/tree/${esc(s.ref)}/${esc(folder)}" target="_blank">test server</a> supports `
        + `${C.fmt(s.supported.length)} of ${C.fmt(all.size)} features${s.supported.length ? `: ${s.supported.map(f => `<code>${esc(f)}</code>`).join(" ")}` : ""}.</p>`;
      if (lacks.length) h += `<p>Not yet: ${lacks.slice(0, 8).map(([f, n]) => `<code>${esc(f)}</code> <span class="dim">(${n} of ${others.length} others)</span>`).join(", ")}`
        + `${lacks.length > 8 ? `, and ${lacks.length - 8} more` : ""}.</p>`;
      const bugs = (t.servers && t.servers[i.lang] && t.servers[i.lang].bugs) || [];
      h += !bugs.length ? `<p>No known bugs.</p>` : `<p>${C.plural(bugs.length, "known bug")} keep tests from running:</p><ul class="findings">`
        + bugs.map(b => `<li><code>${esc(b)}</code>${(t.decl.bugCatalog[b] || {}).description ? `<br>${md(t.decl.bugCatalog[b].description)}` : ""}</li>`).join("") + `</ul>`;
    }
  }
  const D = C.summaries.duvet, duvet = d.duvet;
  if (C.applies(C.ROW.duvet, i)) {
    const col = duvet && (duvet.columns || []).find(c => c.langs.includes(i.lang));
    if (!duvet || !col || col.state === "load") h += `<p>Spec: ${reading}</p>`;
    else if (col.state !== "done") h += `<p>Its spec coverage is not set up.</p>`;
    else {
      const n = D.count(col.specs), specs = Object.keys(col.specs).length;
      h += `<p>${C.fmt(n.done)} of ${C.fmt(n.n)} requirements in its ${C.plural(specs, "spec")} are done${n.exc ? `, ${C.fmt(n.exc)} by exception` : ""}.</p>`;
    }
  }
  return h;
}

// The card of one repository: its main branch, what merged lately, what is in flight, its release, and the
// code of it that the grid shows.
function repoCard(repo, impls, datas, onRead) {
  const f = read("repo:" + repo, repoFacts(repo), onRead);
  let h = `<section class="card"><h2><a href="https://github.com/${esc(repo)}" target="_blank">${esc(short(repo))}</a></h2>`;
  if (f === undefined) h += `<p>${reading}</p>`;
  else if (f.error) h += `<p class="errors">Couldn't read it: ${esc(f.error)}</p>`;
  else {
    if (f.info.description) h += `<div class="meta">${esc(f.info.description)}</div>`;
    const c = f.head.commit;
    h += `<h3>Its main branch</h3><p>The newest commit on <code>${esc(f.branch)}</code> is ${C.commitHtml(repo, f.head.sha)} `
      + `<b>${esc(c.message.split("\n")[0])}</b>, by ${esc((f.head.author && f.head.author.login) || c.author.name)}, ${esc(agoText(c.committer.date))}.</p>`
      + rows([`<tr><td>CI on that commit</td>${C.cellHtml(checksCell(f.ci))}</tr>`].concat(f.daily.length
        ? f.daily.map(r => `<tr><td>Daily: ${C.runHtml({ url: r.html_url, at: r.created_at, name: r.name })}</td>${C.cellHtml(runCell(r))}</tr>`)
        : [`<tr><td>Daily CI</td>${C.cellHtml({ state: "none", title: "no workflow runs on a schedule" })}</tr>`]));
    h += `<h3>What merged lately</h3>` + (f.merged.length ? `<ul class="plain">${f.merged.map(q =>
      `<li>${prLink(repo, q.number, repo)} ${esc(q.title)} <span class="dim">${esc(agoText(q.merged_at))}</span></li>`).join("")}</ul>` : `<p class="dim">Nothing merged lately.</p>`);
    const open = f.open.length >= 100 ? "100 or more" : C.fmt(f.open.length);
    h += `<h3>What is in flight <small><a href="https://github.com/${esc(repo)}/pulls" target="_blank">${open} open PRs</a></small></h3>`
      + (f.open.length ? `<ul class="plain">${f.open.slice(0, 5).map(q => `<li>${prLink(repo, q.number, repo)} ${esc(q.title)} `
        + `<span class="dim">${q.draft ? "draft · " : ""}${esc(q.user.login)} · updated ${esc(agoText(q.updated_at))}</span></li>`).join("")}</ul>` : "");
    h += `<h3>Its latest release</h3><p>${f.release ? `<a href="${esc(f.release.html_url)}" target="_blank">${esc(f.release.tag_name)}</a>, ${esc(agoText(f.release.published_at))}.`
      : "No release yet."}</p>`;
  }
  // A library's code in each language comes together, in the grid's order of libraries.
  const order = i => C.LIBRARIES.findIndex(l => l.name === i.lib);
  const sorted = [...impls].sort((a, b) => order(a) - order(b) || a.lang.localeCompare(b.lang));
  return h + sorted.map(i => codeHtml(i, datas[i.lib] || {})).join("") + `</section>`;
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
  if (lang || repos.length <= 2) for (const repo of repos) out.push(repoCard(repo, impls.filter(i => i.repo === repo), datas, onRead));
  return out.join("");
}

// The folds a reader opened, so a draw keeps them open.
const opened = new Set();
function keepOpen(root) {
  root.addEventListener("toggle", e => { const id = e.target.dataset && e.target.dataset.id; if (id) e.target.open ? opened.add(id) : opened.delete(id); }, true);
}
const withOpen = h => h.replace(/<details data-id="([^"]*)">/g, (m, id) => opened.has(id.replace(/&amp;/g, "&")) ? `<details data-id="${id}" open>` : m);

const Side = { html: args => withOpen(html(args)), keepOpen, dailyCi, runCell, checksCell, aboutOf, blocks, changesOf };
if (node) module.exports = Side;
else window.Side = Side;
})();
