// dashboard/summaries/conformance.js: the Smithy conformance reports each native implementation's CI uploads.
// Load it after ../test-servers/loader.js and ../checks.js.
(() => {
"use strict";
const C = typeof Checks !== "undefined" ? Checks : require("../checks.js");

// data: {loading, error, crates: {lang: [crate] | null}}. A language's list is null while it loads, and [] when
// its CI uploaded no report. A crate is what parseArtifact makes of its report, plus crate (its name), run (the
// URL of the CI run that uploaded the report), at (when it did) and sha (the commit that run tested).
const loads = new Map();

// The words before a number in report.md's first lines, and the totals field each one fills.
const TOTALS = [["findings", /^- findings: (\d+)/m], ["accepted", /^- findings: \d+ \((\d+) accepted/m],
  ["open", /^- findings: \d+ \(\d+ accepted, (\d+) open/m], ["proposed", /^- proposed, not yet accepted: (\d+)/m],
  ["deferred", /^- deferred[^:]*: (\d+)/m], ["stale", /^- stale deviations: (\d+)/m], ["questions", /^- review questions: (\d+)/m]];

// The list items under the report.md heading that starts with start, like "Review questions".
function sectionItems(text, start) {
  const parts = text.split(/^## /m);
  const part = parts.find(p => p.startsWith(start));
  return part ? part.split("\n").slice(1).filter(l => l.startsWith("- ")).map(l => l.slice(2)) : [];
}

// report.md in pieces: the result line, the totals at the top, the accepted reasons with their counts, and
// the review questions. A question line reads "[kind] `shape` (rust type): question"; one that doesn't keeps
// its whole text as the question.
function parseReport(text) {
  const totals = {};
  for (const [k, re] of TOTALS) { const m = text.match(re); totals[k] = m ? +m[1] : null; }
  const reasons = sectionItems(text, "Accepted deviations").map(l => {
    const m = l.match(/^(\d+) x (.*)$/);
    return m ? { n: +m[1], reason: m[2] } : { n: null, reason: l };
  });
  const questions = sectionItems(text, "Review questions").map(l => {
    const m = l.match(/^\[([^\]]+)\] `([^`]+)` \(([^)]*)\): (.*)$/);
    return m ? { kind: m[1], subject: m[2], rust: m[3], question: m[4] } : { kind: "", subject: "", rust: "", question: l };
  });
  return { result: (text.match(/result: \*\*(\w+)\*\*/) || [])[1] || null, totals, reasons, questions };
}

// A finding's Rust path: the type it is about, swapped for the builder when the finding is on the builder,
// then the member. A finding on a shape with no Rust type has only the type's name.
function rustPath(f) {
  const where = f.where || "", type = f.rust_type || "", member = f.rust_member || "";
  let base = where || type;
  if (where && type && where.split("::").pop() !== type) base = where.replace(/[^:]+$/, type);
  return member && !base.endsWith("::" + member) ? `${base}::${member}` : base;
}

// The parts of a findings.json entry the page shows. status is accepted, proposed, deferred or open.
const slim = f => ({ id: f.id, check: f.check, subject: f.subject || "", message: f.message || "", expected: f.expected || "",
  observed: f.observed || "", path: rustPath(f), rust_type: f.rust_type || "", rust_member: f.rust_member || "",
  status: f.status || "open", accepted: f.accepted || "" });

// One smithy-conformance-<crate> artifact's report.md and findings.json.
function parseArtifact(text, findings) {
  const all = findings.map(slim);
  return { ...parseReport(text), findings: all,
    open: all.filter(f => f.status !== "accepted" && f.status !== "deferred").map(f => ({ id: f.id, message: f.message })) };
}

async function readReport(repo, art) {
  return cachedArtifact(repo, art, () => {}, async (zip, entries) => {
    const md = entries.find(x => x.name.endsWith("report.md")), fj = entries.find(x => x.name.endsWith("findings.json"));
    return parseArtifact(md ? await zipText(zip, md) : "", fj ? JSON.parse(await zipText(zip, fj)) : []);
  }, "conf2");
}

// Each kind of check in plain words. A kind not named here shows its name with spaces.
const CHECK_WORDS = {
  setter_type: "setter takes a different type",
  getter_type: "getter returns a different type",
  member_type: "member has a different type",
  member_missing: "model member has no Rust member",
  member_extra: "Rust member the model lacks",
  doc_missing: "no doc comment",
  type_missing: "model shape has no Rust type",
  builder_method_missing: "builder has no setter for a member",
  operation_input_missing: "operation input has no setter",
  variant_missing: "model variant has no Rust variant",
  variant_extra: "Rust variant the model lacks",
  variant_type: "variant holds a different type",
  client_missing: "model service has no Rust client",
  config_missing: "model service has no Rust config",
  default_with_required: "can be made empty but has a required member",
  "lint.positional_constructor": "constructor takes values in order, not a builder",
  "lint.debug": "public type has no Debug",
  "lint.const_fn": "public const fn",
};
const checkWords = check => CHECK_WORDS[check] || String(check || "").replace(/[._]/g, " ");

// Items grouped by key, biggest group first, then by name.
function groupBy(items, key) {
  const m = new Map();
  for (const x of items) { const k = key(x); (m.get(k) || m.set(k, []).get(k)).push(x); }
  return [...m].map(([k, list]) => ({ key: k, findings: list })).sort((a, b) => b.findings.length - a.findings.length || String(a.key).localeCompare(String(b.key)));
}
// The findings nobody accepted: open first, then proposed, then deferred.
const STATUS_RANK = { open: 0, proposed: 1, deferred: 2 };
const notAccepted = findings => findings.filter(f => f.status !== "accepted")
  .sort((a, b) => (STATUS_RANK[a.status] ?? 0) - (STATUS_RANK[b.status] ?? 0) || a.subject.localeCompare(b.subject));
const byReason = findings => groupBy(findings.filter(f => f.status === "accepted"), f => f.accepted || "no reason given");
const byCheck = findings => groupBy(findings, f => f.check);

// The findings or questions whose shape or Rust name has the find box's text in it, ignoring case.
const matches = (x, q) => !q || [x.subject, x.path, x.rust, x.rust_type, x.rust_member].some(s => s && s.toLowerCase().includes(q.toLowerCase()));
const find = (items, q) => items.filter(x => matches(x, q));

// A finding's status as a cell: open fails, proposed and deferred warn, accepted is an exception.
const STATUS_CELL = { open: { state: "fail", text: "open" }, proposed: { state: "warn", text: "proposed" },
  deferred: { state: "warn", text: "deferred" }, accepted: { state: "blue", text: "accepted" } };
const statusCell = f => ({ ...(STATUS_CELL[f.status] || STATUS_CELL.open), title: f.accepted || f.message });
// A group of findings as one cell: its worst status, with the count of that status when it isn't accepted.
function groupCell(findings) {
  const worst = ["open", "proposed", "deferred"].find(s => findings.some(f => f.status === s));
  if (!worst) return { ...STATUS_CELL.accepted, text: findings.length > 1 ? "all accepted" : "accepted" };
  return { ...STATUS_CELL[worst], text: `${C.fmt(findings.filter(f => f.status === worst).length)} ${worst}` };
}

// The line that says what the check is for one crate, like "Compares the mpl crate's public Rust API with the
// Smithy model: each shape, member, setter, getter and doc. 275 differences, all accepted, 22 review questions."
function describe(c) {
  const n = c.findings.length, by = s => c.findings.filter(f => f.status === s).length;
  const counts = !n ? "No differences" : by("accepted") === n ? `${C.plural(n, "difference")}, all accepted`
    : `${C.plural(n, "difference")}: ` + ["open", "proposed", "deferred", "accepted"].filter(by).map(s => `${C.fmt(by(s))} ${s}`).join(", ");
  return `Compares the ${c.crate} crate's public Rust API with the Smithy model: each shape, member, setter, getter and doc. `
    + `${counts}, ${c.questions.length ? C.plural(c.questions.length, "review question") : "no review questions"}.`;
}

// The CI run that uploaded an artifact: artifactOnMain's artifacts name it in workflow_run, artifactsOnCommit's in run.
function runUrl(repo, art) {
  const id = (art.workflow_run && art.workflow_run.id) || art.run;
  return id ? `https://github.com/${repo}/actions/runs/${id}` : null;
}

function load(lib, source, onUpdate = () => {}) {
  const key = lib + "|" + source;
  if (loads.has(key)) return loads.get(key);
  const data = { loading: true, error: null, crates: {} };
  const impls = C.implementationsOf(lib).filter(i => i.conformance !== undefined);
  for (const i of impls) data.crates[i.lang] = null;
  const done = (async () => {
    await Promise.all(impls.map(async impl => {
      try {
        const arts = (await Promise.all(impl.conformance.map(name => C.artifactFor(impl.repo, name, source)))).filter(Boolean);
        data.crates[impl.lang] = await Promise.all(arts.map(async art => ({ crate: art.name.replace(/^smithy-conformance-/, ""),
          ...await readReport(impl.repo, art), run: runUrl(impl.repo, art), at: art.created_at,
          sha: (art.workflow_run && art.workflow_run.head_sha) || null })));
      } catch (e) {
        data.error = e.message || String(e);
        data.crates[impl.lang] = [];
      }
      onUpdate(data);
    }));
    data.loading = false;
    onUpdate(data);
    return data;
  })();
  loads.set(key, done);
  return done;
}

// One crate's result in the grid's words: "fail" when its report fails or a finding is still open, "pass"
// when it passes, and "couldn't read" when the report has no result line.
const resultOf = c => c.result === "FAIL" || c.open.length ? "fail" : c.result === "PASS" ? "pass" : "couldn't read";
// One crate's line in a cell's tooltip, like "esdk: fail, 1 open finding".
const crateTitle = c => `${c.crate}: ${resultOf(c)}${c.open.length ? `, ${C.plural(c.open.length, "open finding")}` : ""}`;
// One crate's result as a cell, the same state and word as the grid's cell.
const crateCell = c => {
  const r = resultOf(c);
  return { state: r === "pass" ? "pass" : r === "fail" ? "fail" : "err", text: r, title: crateTitle(c) };
};

function cells(data, lang) {
  const crates = data && data.crates ? data.crates[lang] : undefined;
  if (crates === undefined) return { conformance: { state: "na", text: "—", title: "doesn't apply" } };
  if (crates === null) return { conformance: { state: "load", text: "" } };
  if (!crates.length) return { conformance: data.error ? { state: "err", text: "couldn't read", title: data.error } : { state: "none", text: "", title: "not set up" } };
  const failed = crates.filter(c => resultOf(c) === "fail").length;
  const unread = crates.filter(c => resultOf(c) === "couldn't read").length;
  const title = crates.map(crateTitle).join("\n");
  if (failed) return { conformance: { state: "fail", text: `${failed} of ${crates.length} fail`, title } };
  if (unread) return { conformance: { state: "err", text: "couldn't read", title } };
  return { conformance: { state: "pass", text: "pass", title } };
}

// The libraries and languages the Smithy conformance page's grid shows: Checks.gridOf's, less the libraries
// none of whose shown code has a conformance check (DB-ESDK, S3EC), like the All checks page's rows.
function gridOf(scope, lib = "", lang = "") {
  const g = C.gridOf(scope, lib, lang);
  const libs = g.libs.filter(l => g.impls.some(i => i.lib === l && i.conformance !== undefined));
  const impls = g.impls.filter(i => libs.includes(i.lib));
  return { libs, langs: [...new Set(impls.map(i => i.lang))].sort(), impls };
}

const summary = { load, cells, gridOf, runUrl, resultOf, crateTitle, crateCell, parseReport, parseArtifact, rustPath,
  checkWords, notAccepted, byReason, byCheck, find, statusCell, groupCell, describe };
if (typeof module !== "undefined") module.exports = summary;
else Checks.summaries.conformance = summary;
})();
