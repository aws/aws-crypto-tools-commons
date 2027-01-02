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

// The parts of a findings.json entry the page shows. status is accepted, proposed, deferred or open. The
// tool adds source (where the Rust item is), model (the shape's Smithy text and file) and documented (the
// config.toml entry that records why it differs) when it can; each is null when it doesn't.
const slim = f => ({ id: f.id, check: f.check, subject: f.subject || "", message: f.message || "", expected: f.expected || "",
  observed: f.observed || "", path: rustPath(f), where: f.where || "", rust_type: f.rust_type || "", rust_member: f.rust_member || "",
  status: f.status || "open", accepted: f.accepted || "", source: f.source || null, model: f.model || null, documented: f.documented || null });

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
  }, "conf3");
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

// ---------- a difference as code ----------
// Each difference shows as two short blocks of code, the model's above the Rust code's, so a reader sees
// what the model says and what the crate has, with the part that differs marked. A block is a list of
// lines, and a line a list of parts: a plain string, or [kind, text] where kind is "hi" for the part that
// differs and "dim" for a comment, like "// no get_kms_key_id()".

// A finding's subject in pieces. "materialProviders#CreateAwsKmsKeyringInput$kmsClient#kms_client" is the
// kmsClient member of the CreateAwsKmsKeyringInput shape, checked on the Rust method kms_client.
function parseSubject(subject) {
  const m = String(subject || "").match(/^([^#$]+)#([^#$]+)(?:\$([^#]+))?(?:#(.+))?$/);
  return m ? { ns: m[1], shape: m[2], member: m[3] || "", method: m[4] || "" } : { ns: "", shape: subject || "", member: "", method: "" };
}

// The shape the model's member targets, from the finding's message, like KmsClientReference from
// "`kms_client` should take materialProviders#KmsClientReference values". Option<> and & are Rust's, not
// the model's, so they are left off.
function modelTarget(f) {
  const m = String(f.message || "").match(/(?:should take|should return|targets|should carry one) ([&\w.#<>]+)/);
  if (!m) return "";
  return m[1].replace(/^&/, "").replace(/^Option</, "").replace(/>$/, "").replace(/^[\w.]+#/, "");
}

// The Rust type a finding is on, by its short name, and the method, member or variant it is about.
const rustTypeOf = f => f.rust_type || (f.where || "").split("::").pop() || "";
const rustMemberOf = f => f.rust_member || parseSubject(f.subject).method || parseSubject(f.subject).member;
// observed for a variant reads like "['KmsKeyArn']": the types the variant holds.
const heldTypes = s => String(s || "").replace(/[[\]']/g, "");

function modelCode(f) {
  const { shape, member } = parseSubject(f.subject), target = modelTarget(f);
  const at = member ? `${shape}.${member}` : shape;
  // A member and the shape it targets, with the target marked; with no target, the member is what differs.
  const typed = target ? [`${at}: `, ["hi", target]] : member ? [`${shape}.`, ["hi", member]] : [["hi", shape]];
  switch (f.check) {
    case "member_extra":
    case "variant_extra": return [[shape, ["dim", `  // no ${rustMemberOf(f)}`]]];
    case "doc_missing": return [...String(f.expected).split("\n").map(l => [["hi", `/// ${l.trim()}`]]), [at]];
    case "type_missing":
    case "client_missing":
    case "config_missing": return [[["hi", shape]]];
    case "default_with_required": {
      const req = (String(f.message).match(/but (\w+) is required/) || [])[1] || member;
      return [[`${shape}.`, ["hi", req], ["dim", "  // required"]]];
    }
  }
  if (String(f.check).startsWith("lint.")) return [[["dim", "// not in the model: a rule for public Rust code"]]];
  return [typed];
}

function rustCode(f) {
  const t = rustTypeOf(f), m = rustMemberOf(f), obs = f.observed;
  switch (f.check) {
    case "setter_type": return [[`${t}::${m}(self, input: `, ["hi", obs], ") -> Self"]];
    case "getter_type": return [[`${t}::${m}(&self) -> `, ["hi", obs]]];
    case "member_type": return [[`${t}.${m}: `, ["hi", obs]]];
    case "variant_type": return [[`${t}::${m}(`, ["hi", heldTypes(obs)], ")"]];
    case "builder_method_missing":
    case "operation_input_missing": return [[t, ["dim", `  // no ${m}()`]]];
    case "member_missing": return [[t, ["dim", `  // no ${m}`]]];
    case "variant_missing": return [[t, ["dim", `  // no ${m} variant`]]];
    case "member_extra": return [[`${t}.`, ["hi", m]]];
    case "variant_extra": return [[`${t}::`, ["hi", m]]];
    case "doc_missing": return [[["dim", "// no doc comment"]], [f.rust_member ? `${t}::${m}` : t || f.path]];
    case "type_missing":
    case "client_missing":
    case "config_missing": return [[["dim", `// no ${f.rust_type || parseSubject(f.subject).shape}`]]];
    case "default_with_required": {
      const req = (String(f.message).match(/but (\w+) is required/) || [])[1] || "";
      return [[["hi", `${t}::default()`], ...(req ? [["dim", `  // leaves ${req} empty`]] : [])]];
    }
    case "lint.positional_constructor": return [[`${t}::${m}(`, ["hi", obs.replace(/\s*->.*$/, "")], ")"]];
    case "lint.debug": return [[`pub struct ${t}`, ["dim", "  // no Debug"]]];
    case "lint.const_fn": return [["pub ", ["hi", "const"], ` fn ${t}::${m}()`]];
  }
  return [[f.path || t, ...(obs ? [": ", ["hi", obs]] : [])]];
}

// A finding's two blocks. The config entry that documents a difference can hold a hand-written example
// of each side, which says it better than lines made from the finding, so those win when both are there.
function codeOf(f) {
  const d = f.documented;
  if (d && d.example_strict && d.example_ours) {
    const lines = s => String(s).replace(/\n+$/, "").split("\n").map(l => [l]);
    return { model: lines(d.example_strict), rust: lines(d.example_ours), example: true };
  }
  const model = f.model && f.model.shape ? String(f.model.shape).split("\n").map(l => [l]) : modelCode(f);
  return { model, rust: rustCode(f), example: false };
}

// What a difference is, in a few plain words, for the top line of its card. A missing builder method
// named get_ is a getter; any other is a setter.
function whatWords(f) {
  if (f.check === "builder_method_missing") return /^get_/.test(rustMemberOf(f)) ? "missing getter" : "missing setter";
  return SHORT_WORDS[f.check] || checkWords(f.check);
}
const SHORT_WORDS = {
  setter_type: "setter takes a different type", getter_type: "getter returns a different type",
  member_type: "member has a different type", variant_type: "variant holds a different type",
  doc_missing: "missing doc comment", member_missing: "missing member", variant_missing: "missing variant",
  operation_input_missing: "missing input setter", type_missing: "missing type", client_missing: "missing client",
  config_missing: "missing config", member_extra: "member the model doesn't have", variant_extra: "variant the model doesn't have",
};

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
// The differences that fail the check (open and proposed ones), the deferred ones, which are tracked and
// don't fail it, and the documented ones by reason.
const sorted = list => list.sort((a, b) => (STATUS_RANK[a.status] ?? 0) - (STATUS_RANK[b.status] ?? 0) || a.subject.localeCompare(b.subject));
const split = findings => ({
  fails: sorted(findings.filter(f => f.status === "open" || f.status === "proposed")),
  deferred: sorted(findings.filter(f => f.status === "deferred")),
  documented: byReason(findings),
});

// The differences a PR is about: those on a Rust item in a file it changes, those its parent doesn't have,
// and those it documents (newIds, the ids newlyDocumented found). files is the Set of paths the PR changes
// in the crate's repository, mainIds the Set of the parent's finding ids.
const changedBy = (findings, files, mainIds, newIds = new Set()) =>
  findings.filter(f => (f.source && files.has(f.source.file)) || !mainIds.has(f.id) || newIds.has(f.id));

// The findings or questions whose shape, Rust name or kind of check has the find box's text in it,
// ignoring case. "doc comment" finds every missing doc comment.
const matches = (x, q) => !q || [x.subject, x.path, x.rust, x.rust_type, x.rust_member, x.check && whatWords(x), x.check && checkWords(x.check), x.kind]
  .some(s => s && s.toLowerCase().includes(q.toLowerCase()));
const find = (items, q) => items.filter(x => matches(x, q));

// A finding's status as a cell: open fails, a person must review a proposed one, deferred passes for now,
// and accepted is an exception.
const STATUS_CELL = { open: { state: "fail", text: "open" }, proposed: { state: "review", text: "proposed" },
  deferred: { state: "deferred", text: "deferred" }, accepted: { state: "blue", text: "accepted" } };
const statusCell = f => ({ ...(STATUS_CELL[f.status] || STATUS_CELL.open), title: f.accepted || f.message });
// A group of findings as one cell: its worst status, with the count of that status when it isn't accepted.
function groupCell(findings) {
  const worst = ["open", "proposed", "deferred"].find(s => findings.some(f => f.status === s));
  if (!worst) return { ...STATUS_CELL.accepted, text: findings.length > 1 ? "all accepted" : "accepted" };
  const n = findings.filter(f => f.status === worst).length;
  return C.valued({ ...STATUS_CELL[worst], text: `${C.fmt(n)} ${worst}` }, n, worst);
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
  const data = { lib, loading: true, error: null, crates: {} };
  const impls = C.implementationsOf(lib).filter(i => i.conformance !== undefined);
  for (const i of impls) data.crates[i.lang] = null;
  const done = (async () => {
    await Promise.all(impls.map(async impl => {
      try {
        await C.discoverFor(impl, source);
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

// Code built from Dafny has its API generated from the Smithy model by smithy-dafny.
const GENERATED = { state: "gen", text: "generated", sub: "from the model",
  title: "smithy-dafny generates this API from the Smithy model, so it matches the model by construction." };
const NO_CHECK = { state: "none", text: "", title: "Nothing compares this code's API with the Smithy model." };

function cells(data, lang) {
  const crates = data && data.crates ? data.crates[lang] : undefined;
  if (crates === undefined) {
    const impl = data && data.lib ? C.implementationOf(data.lib, lang) : null;
    return { conformance: impl && impl.dafny ? GENERATED : NO_CHECK };
  }
  if (crates === null) return { conformance: { state: "load", text: "" } };
  if (!crates.length) return { conformance: data.error ? { state: "err", text: "couldn't read", title: data.error, error: data.error } : { state: "none", text: "", title: "not set up" } };
  const failed = crates.filter(c => resultOf(c) === "fail").length;
  const unread = crates.filter(c => resultOf(c) === "couldn't read").length;
  const title = crates.map(crateTitle).join("\n");
  if (failed) return { conformance: C.valued({ state: "fail", text: `${failed} of ${crates.length} fail`, title }, failed, `of ${crates.length} fail`) };
  if (unread) return { conformance: { state: "err", text: "couldn't read", title: title, error: title } };
  return { conformance: { state: "pass", text: "pass", title } };
}

// ---------- what a PR documents ----------
// A documented difference is accepted or deferred in config.toml, so it doesn't fail the check. One that a
// PR documents and its parent doesn't (the parent has it open, or doesn't have it) needs a person to read
// its reason, even though the check passes.
const isDocumented = f => f.status === "accepted" || f.status === "deferred";
// The findings of prCrate that are documented there and not in parentCrate, the same crate on the parent.
// With no parentCrate there is nothing to compare, so none.
function newlyDocumented(prCrate, parentCrate) {
  if (!prCrate || !parentCrate) return [];
  const before = new Set(parentCrate.findings.filter(isDocumented).map(f => f.id));
  return prCrate.findings.filter(f => isDocumented(f) && !before.has(f.id));
}
// newlyDocumented for every crate of one language: [{crate, finding}], or null when either side's reports
// aren't read yet.
function newlyDocumentedIn(prData, parentData, lang) {
  const pr = prData && prData.crates && prData.crates[lang], parent = parentData && parentData.crates && parentData.crates[lang];
  if (!Array.isArray(pr) || !Array.isArray(parent)) return null;
  return pr.flatMap(c => newlyDocumented(c, parent.find(p => p.crate === c.crate)).map(f => ({ crate: c, finding: f })));
}
// A PR's cell against its parent's. Differences the PR documents make the cell "N to review", whether the
// check passes or not; a failing check still shows as failing, because its open differences come first.
// Else the cell is compared as every check's is (versusMain). label is the parent's name or parentOf's answer.
function vsParent(cell, prData, parentData, lang, label = "main") {
  const name = typeof label === "string" ? label : label.label;
  const parentCell = parentData ? cells(parentData, lang).conformance : null;
  const plain = () => C.versusMain(cell, parentCell, C.ROW.conformance, label);
  const docs = newlyDocumentedIn(prData, parentData, lang);
  if (!docs || !docs.length || cell.state === "fail") return plain();
  const n = docs.length;
  return C.valued({ state: "review", text: `${C.fmt(n)} to review`, sub: `not in ${name}`,
    title: `This PR documents ${C.plural(n, "new difference")} from the Smithy model. Read each reason.\nCompared with ${name}.`
      + (typeof label !== "string" && label.title ? `\n${label.title}` : "") }, n, "to review");
}

// The libraries and languages the Smithy conformance page's grid shows: Checks.gridOf's, less the libraries
// none of whose shown code has the row (S3EC), like the All checks page's rows.
function gridOf(scope, lib = "", lang = "") {
  const g = C.gridOf(scope, lib, lang);
  const libs = g.libs.filter(l => g.impls.some(i => i.lib === l && C.applies(C.ROW.conformance, i)));
  const impls = g.impls.filter(i => libs.includes(i.lib));
  return { libs, langs: [...new Set(impls.map(i => i.lang))].sort(), impls };
}

const summary = { load, cells, gridOf, runUrl, resultOf, crateTitle, crateCell, parseReport, parseArtifact, rustPath,
  checkWords, whatWords, notAccepted, byReason, byCheck, split, changedBy, find, statusCell, groupCell, describe,
  parseSubject, modelTarget, codeOf, newlyDocumented, newlyDocumentedIn, vsParent };
if (typeof module !== "undefined") module.exports = summary;
else Checks.summaries.conformance = summary;
})();
