// dashboard/change/audit.js: a test run, message by message. Each test server test writes a run file for each run
// (test-server-common/tests-support/TEST-RUNS.md): every call it sent to a language server and what came back, and
// every request MockKms answered. This file cuts a run file to what its page shows (compactRun), reads an ESDK
// message's parts from its bytes (parseMessage), and turns a run into a walk to step through (walkOf): one step per
// message, each lighting its arrow in a sequence diagram of the test, the servers and the fake services
// (sequenceSvg), with the message's payload under it.
//
// read.js reads the run files (runFilesOf), links.js puts each on its test, and things.js draws its page.
// This file has no DOM code and no GitHub reads.
(() => {
"use strict";

// ---------- bytes ----------
const bytesOf = b64 => {
  if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(String(b64 || ""), "base64"));
  const s = atob(String(b64 || "")), out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
};
const hex = (b, from = 0, to = b.length) => Array.from(b.subarray(from, to), x => x.toString(16).padStart(2, "0")).join("");
// UTF-8 text, or null when the bytes aren't readable text.
function textOf(b) {
  let s;
  try { s = new TextDecoder("utf-8", { fatal: true }).decode(b); } catch { return null; }
  return /^[\t\n\r\x20-\x7e\u00a0-\uffff]*$/.test(s) ? s : null;
}

// A key's provider info: its text; or its text then how many bytes follow, as a raw AES key's name is followed by
// its tag length, IV length and IV; or its bytes in hex.
function infoWords(b) {
  const t = textOf(b);
  if (t != null) return t;
  let n = 0;
  while (n < b.length && b[n] >= 0x20 && b[n] < 0x7f) n++;
  return n >= 4 ? `${textOf(b.subarray(0, n))}, then ${b.length - n} bytes` : hex(b);
}

// ---------- the ESDK message format ----------
// Each algorithm suite by id: its name, its IV and tag sizes, and how many bytes of suite data a v2 header has.
const SUITES = {
  0x0014: "AES_128_GCM_IV12_TAG16_NO_KDF", 0x0046: "AES_192_GCM_IV12_TAG16_NO_KDF", 0x0078: "AES_256_GCM_IV12_TAG16_NO_KDF",
  0x0114: "AES_128_GCM_IV12_TAG16_HKDF_SHA256", 0x0146: "AES_192_GCM_IV12_TAG16_HKDF_SHA256", 0x0178: "AES_256_GCM_IV12_TAG16_HKDF_SHA256",
  0x0214: "AES_128_GCM_IV12_TAG16_HKDF_SHA256_ECDSA_P256", 0x0346: "AES_192_GCM_IV12_TAG16_HKDF_SHA384_ECDSA_P384",
  0x0378: "AES_256_GCM_IV12_TAG16_HKDF_SHA384_ECDSA_P384", 0x0478: "AES_256_GCM_HKDF_SHA512_COMMIT_KEY",
  0x0578: "AES_256_GCM_HKDF_SHA512_COMMIT_KEY_ECDSA_P384",
};
const SIGNS = new Set([0x0214, 0x0346, 0x0378, 0x0578]);
// A message's parts, from its bytes (data-format/message-header.md, message-body.md, message-footer.md), or null for
// bytes that aren't a message. A run file keeps a blob's first 64 KB, so a long message's body ends early:
// cut is then true, and the parts read so far are kept.
function parseMessage(b, size = b.length) {
  let at = 0;
  const need = n => { if (at + n > b.length) throw new RangeError("short"); };
  const u8 = () => (need(1), b[at++]);
  const u16 = () => (need(2), at += 2, (b[at - 2] << 8) | b[at - 1]);
  const u32 = () => (need(4), at += 4, ((b[at - 4] << 24) >>> 0) + (b[at - 3] << 16) + (b[at - 2] << 8) + b[at - 1]);
  const take = n => (need(n), at += n, b.subarray(at - n, at));
  const str = n => new TextDecoder().decode(take(n));
  const version = b[0];
  if (version === 1 && b[1] !== 0x80) return null;
  if (version !== 1 && version !== 2) return null;
  const out = { version, suite: null, messageId: "", context: {}, keys: [], contentType: "", frameLength: 0, frames: 0, finalFrame: 0, bodyBytes: 0, signature: 0, size, cut: false };
  try {
    at = version === 1 ? 2 : 1;
    const id = u16();
    if (!SUITES[id]) return null;
    out.suite = { id: `0x${id.toString(16).padStart(4, "0")}`, name: SUITES[id] };
    out.messageId = hex(take(version === 1 ? 16 : 32));
    const aad = u16(), aadEnd = at + aad;
    if (aad) for (let n = u16(), i = 0; i < n; i++) { const k = str(u16()); out.context[k] = str(u16()); }
    if (at !== aadEnd) return null;
    for (let n = u16(), i = 0; i < n; i++) {
      const provider = str(u16()), info = take(u16()), key = take(u16());
      out.keys.push({ provider, info: infoWords(info), size: key.length });
    }
    const type = u8();
    out.contentType = type === 2 ? "framed" : type === 1 ? "not framed" : `type ${type}`;
    if (version === 1) { take(4); const ivLength = u8(); out.frameLength = u32(); take(ivLength + 16); }
    else { out.frameLength = u32(); take(id === 0x0478 || id === 0x0578 ? 32 : 0); take(16); }
    out.headerBytes = at;
    if (type === 2) {
      for (;;) {
        const seq = u32();
        if (seq === 0xffffffff) { u32(); take(12); const n = u32(); take(n + 16); out.finalFrame = n; out.frames++; break; }
        take(12 + out.frameLength + 16);
        out.frames++;
      }
    } else if (type === 1) { take(12); const hi = u32(), lo = u32(); take(hi * 2 ** 32 + lo + 16); }
    out.bodyBytes = at - out.headerBytes;
    if (SIGNS.has(id)) { out.signature = u16(); take(out.signature); }
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    // The header itself must be whole for the bytes to read as a message.
    if (!out.headerBytes) return null;
    out.cut = true;
  }
  return out;
}

// ---------- reading ----------
// A run file's language or pair, from its display name's end, like "java-v1->python-v1": "java>python" for a pair,
// "java" for one server, as the run's results key them; and its name without them, which is its input's name.
const NAME_END = /\s+(?:ref:)?([a-z][a-z-]*?)-v\d+(?:->([a-z][a-z-]*?)-v\d+)?(?:\s+\{\d+\})*$/;
function nameOf(display) {
  const m = String(display || "").match(NAME_END);
  return m ? { name: display.slice(0, m.index), lang: m[2] ? `${m[1]}>${m[2]}` : m[1] } : { name: String(display || ""), lang: "" };
}
// The base64 fields of MockKms's KMS requests and replies, which a run file keeps as text.
const KMS_BLOBS = new Set(["Plaintext", "CiphertextBlob", "CiphertextForRecipient"]);
// A value cut to what a step shows: a blob keeps its size, hash, text or first bytes, and its message's parts when
// it is one; a long string keeps its first 300 characters.
function compactValue(v, key = "") {
  if (v && typeof v === "object" && !Array.isArray(v) && typeof v.base64 === "string" && "size" in v) return compactBlob(bytesOf(v.base64), v.size, v.sha256 || "");
  if (typeof v === "string" && KMS_BLOBS.has(key)) { const b = bytesOf(v); return compactBlob(b, b.length, ""); }
  if (typeof v === "string") return v.length > 300 ? `${v.slice(0, 300)}…` : v;
  if (Array.isArray(v)) return v.slice(0, 50).map(x => compactValue(x));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, compactValue(x, k)]));
  return v;
}
function compactBlob(b, size, sha256) {
  const text = textOf(b), message = text == null ? parseMessage(b, size) : null;
  return { blob: true, size, sha256, ...(text != null ? { text: text.length > 300 ? `${text.slice(0, 300)}…` : text } : { hex: hex(b, 0, Math.min(b.length, 32)) }), ...(message ? { message } : {}) };
}
// A run file, cut to what its page shows, or null for a file of another schema.
function compactRun(json, lib) {
  if (!json || json.schema !== 1 || !Array.isArray(json.calls)) return null;
  const { name, lang } = nameOf(json.displayName);
  return { lib, cls: String(json.testClass || "").split(".").pop(), method: String(json.test || ""), display: String(json.displayName || ""), name, lang,
    servers: (json.servers || []).map(String), result: String(json.result || ""), message: String(json.message || "").slice(0, 600),
    calls: json.calls.map(c => ({ kind: c.kind, party: String(c.party || ""), op: String(c.op || ""), start: +c.start || 0, end: +c.end || 0,
      ...(c.line ? { line: c.line, file: String(c.file || "") } : {}), ...(c.input !== undefined ? { input: compactValue(c.input) } : {}), ...(c.request !== undefined ? { input: compactValue(c.request) } : {}),
      ...(c.output !== undefined ? { output: compactValue(c.output) } : {}), ...(c.error !== undefined ? { error: compactValue(c.error) } : {}) })) };
}

// ---------- a run's words ----------
const plural = (n, w) => `${n} ${n === 1 ? w : `${w}s`}`;
const bytesWords = n => n === 1 ? "1 byte" : `${Number(n).toLocaleString("en-US")} bytes`;
const langName = l => String(l).replace(/-v\d+$/, "");
// A blob in a few words: its text, or its size and first bytes, or the message it is.
function blobWords(v) {
  if (v.message) return `an ESDK message, ${bytesWords(v.size)}`;
  if (v.text != null) return v.text === "" ? "empty" : `“${v.text}”${v.size > 300 ? `, ${bytesWords(v.size)}` : ""}`;
  return `${bytesWords(v.size)}${v.size ? `, starting ${v.hex}` : ""}`;
}
// A value in a few words, for a field's line: a map of strings as "k=v, ...", anything else as short JSON.
function valueWords(v) {
  if (v == null) return "none";
  if (v.blob) return blobWords(v);
  if (typeof v !== "object") return String(v);
  if (!Array.isArray(v) && Object.values(v).every(x => typeof x === "string")) { const es = Object.entries(v); return es.length ? es.map(([k, x]) => `${k}=${x}`).join(", ") : "empty"; }
  const s = JSON.stringify(v, (k, x) => x && x.blob ? blobWords(x) : x);
  return s.length > 200 ? `${s.slice(0, 200)}…` : s;
}
// A message's parts as lines under its field.
function messageLines(m) {
  const ctx = Object.entries(m.context);
  return [
    `version ${m.version}, ${m.suite.name} (${m.suite.id})`,
    `message id ${m.messageId}`,
    `encryption context: ${ctx.length ? ctx.map(([k, v]) => `${k}=${v}`).join(", ") : "none"}`,
    ...m.keys.map((k, i) => `encrypted data key ${i + 1} of ${m.keys.length}: from ${k.provider}, ${bytesWords(k.size)}${k.info ? `, key info ${k.info.length > 120 ? `${k.info.slice(0, 120)}…` : k.info}` : ""}`),
    m.contentType === "framed" ? `framed, ${bytesWords(m.frameLength)} frames: ${plural(m.frames, "frame")}${m.frames ? `, the last holds ${bytesWords(m.finalFrame)}` : ""}` : m.contentType,
    m.signature ? `signed: a ${bytesWords(m.signature)} signature at the end` : "",
    m.cut ? `the run file keeps its first 64 KB of ${bytesWords(m.size)}, so its body is cut there` : "",
  ].filter(Boolean);
}
// A shape's fields as a step's parts: one line each. Under a field go a message's parts, a structure's fields, or
// a list's items.
const itemWords = y => Object.entries(y).map(([j, z]) => `${j}: ${valueWords(z)}`).join(" · ");
const shapes = x => Array.isArray(x) && x.length > 0 && x.every(isShape);
const isShape = x => x && typeof x === "object" && !Array.isArray(x) && !x.blob && !Object.values(x).every(y => typeof y === "string");
function fieldParts(v) {
  if (v == null || typeof v !== "object" || v.blob) return [{ text: valueWords(v) }];
  return Object.entries(v).map(([k, x]) => {
    if (x && x.message) return { text: `${k}: ${blobWords(x)}`, lines: messageLines(x.message) };
    if (isShape(x)) return { text: `${k}:`, lines: Object.entries(x).map(([j, y]) => `${j}: ${shapes(y) ? `${plural(y.length, "item")}: ${y.map(itemWords).join("; ")}` : Array.isArray(y) && !y.length ? "none" : valueWords(y)}`) };
    if (shapes(x)) return { text: `${k}: ${plural(x.length, "item")}`, lines: x.map((y, i) => `${i + 1}. ${itemWords(y)}`) };
    return { text: `${k}: ${Array.isArray(x) && !x.length ? "none" : valueWords(x)}` };
  });
}
const errorWords = e => e ? `${e.type || "error"}${e.message && e.message !== "null" ? `: ${e.message}` : ""}` : "";
// A KMS reply that is an error names its type and message.
const serviceError = e => e && (e.__type || e.message) ? `${e.__type || "error"}${e.message ? `: ${e.message}` : ""}` : valueWords(e);

// The scenario comment above each line of a test's source, like "valid grant tokens: succeeds": the nearest plain
// comment above the line in the same method. lines is the file, 0-based; line is 1-based.
function scenarioAt(lines, line) {
  if (!lines || !line) return "";
  for (let k = line - 2, seen = 0; k >= 0 && seen < 40; k--, seen++) {
    const l = lines[k].trim();
    if (/^(@|(public|private|protected|static|void|default)\b)/.test(l) || /\)\s*\{$/.test(l) && /\b(void|default)\b/.test(l)) return "";
    if (!l.startsWith("//") || /^\/\/[=#]/.test(l)) continue;
    const block = [];
    for (let j = k; j >= 0 && /^\s*\/\/(?![=#])/.test(lines[j]); j--) block.unshift(lines[j].trim().replace(/^\/\/\s?/, ""));
    return block.filter(Boolean).join(" ");
  }
  return "";
}

// ---------- a run as a walk ----------
// A run's messages in order: each server call is a request from the test and its response, each service request
// one from the server that was waiting on it (the call it falls in) and its reply.
function messagesOf(run) {
  const calls = run.calls, ev = [];
  calls.forEach((c, i) => {
    let from = "The test";
    if (c.kind === "service") { const host = calls.filter(x => x.kind === "server" && x.start <= c.start && c.start <= x.end).pop() || calls.find(x => x.kind === "server"); from = host ? host.party : "The test"; }
    ev.push({ at: c.start, order: 0, i, c, from, to: c.party, request: true }, { at: c.end, order: 1, i, c, from: c.party, to: from, request: false });
  });
  return ev.sort((a, b) => a.at - b.at || a.order - b.order || a.i - b.i);
}
// Whether each plaintext the test encrypted came back the same: each Decrypt's plaintext against the plaintext of
// the Encrypt before it, by hash. null when the run has no such pair.
function plaintextResult(run) {
  const pairs = [];
  let enc = null;
  for (const c of run.calls) {
    if (c.kind !== "server") continue;
    if (/^Encrypt/.test(c.op) && c.input && c.input.plaintext && c.output) enc = c;
    else if (/^Decrypt/.test(c.op) && enc && c.output && c.output.plaintext) { pairs.push({ enc, dec: c }); enc = null; }
  }
  if (!pairs.length) return null;
  const same = (a, b) => a.sha256 && b.sha256 ? a.sha256 === b.sha256 : a.size === b.size && a.text === b.text && a.hex === b.hex;
  const bad = pairs.find(p => !same(p.enc.input.plaintext, p.dec.output.plaintext));
  const p = bad || pairs[0];
  return { same: !bad, sent: p.enc.input.plaintext, back: p.dec.output.plaintext, enc: p.enc, dec: p.dec, pairs: pairs.length };
}
// The run's end in words, a state and the message that went wrong, as its last step says it.
function resultOf(run) {
  const errs = run.calls.filter(c => c.kind === "server" && c.error), p = plaintextResult(run);
  if (run.result === "failed") {
    // The message that went wrong: the first that threw, else the last response.
    const bad = errs[0] || [...run.calls].reverse().find(c => c.kind === "server");
    return { text: "The test fails", sub: run.message, state: "bad", bad };
  }
  if (run.result === "skipped") return { text: "The test skipped this run", sub: run.message, state: "info" };
  if (p) return p.same ? { text: p.pairs > 1 ? `Each of the ${p.pairs} plaintexts came back the same` : "The plaintext came back the same",
    sub: `${p.pairs > 1 ? "the first: " : ""}${blobWords(p.sent)}, from ${langName(p.enc.party)} to ${langName(p.dec.party)}`, state: "ok" }
    : { text: "The plaintext came back different", sub: `sent ${blobWords(p.sent)}, got ${blobWords(p.back)}`, state: "bad" };
  if (errs.length) return { text: "The test expected the error that came back", sub: errorWords(errs[errs.length - 1].error), state: "ok" };
  return { text: "The test passes", sub: "every call returned what it checks", state: "ok" };
}
// A run as a walk (cases.js walkHtml): its sequence diagram, a step per message lighting its arrow, and the
// result last. A failing run opens at the message that went wrong. sourceOf(file name) gives the lines of the
// test's source file a call was sent from, for the scenario comment it is under, or null.
function walkOf(run, sourceOf = () => null) {
  const msgs = messagesOf(run), end = resultOf(run);
  const parties = ["The test", ...new Set(msgs.flatMap(m => [m.from, m.to]).filter(p => p !== "The test"))];
  const scenario = c => c.kind === "server" && c.line ? scenarioAt(sourceOf(c.file), c.line) : "";
  // A service's request falls under the scenario of the server call it is in.
  const under = msgs.map(m => m.c.kind === "server" ? scenario(m.c) : (() => { const host = run.calls.filter(x => x.kind === "server" && x.start <= m.c.start && m.c.start <= x.end).pop(); return host ? scenario(host) : ""; })());
  const steps = msgs.map((m, k) => {
    const c = m.c, server = c.kind === "server", wrong = end.bad === c && !m.request;
    const label = m.request ? c.op : server ? (c.error ? `error: ${c.error.type || "error"}` : `${c.op} result`) : (c.error ? "error reply" : "reply");
    const parts = m.request ? fieldParts(c.input) : c.error ? [{ text: server ? errorWords(c.error) : serviceError(c.error) }, ...(server && c.error.fields ? fieldParts(c.error.fields).filter(p => !/^message:/.test(p.text)) : [])] : fieldParts(c.output);
    return { text: `${k + 1}. ${langName(m.from)} → ${langName(m.to)}: ${label}`, arrow: k, group: under[k],
      sub: m.request && server && c.line ? `sent from line ${c.line} of the test` : "", parts,
      state: wrong ? "bad" : c.error && !m.request ? (run.result === "failed" ? "warn" : "info") : "ok" };
  });
  steps.push({ text: `${steps.length + 1}. ${end.text}`, sub: end.sub, state: end.state, parts: [], arrow: null, group: "" });
  const start = end.bad ? Math.max(0, msgs.findIndex(m => m.c === end.bad && !m.request)) : 0;
  const sequence = { parties: parties.map(langName), arrows: msgs.map(m => ({ from: parties.indexOf(m.from), to: parties.indexOf(m.to), label: m.request ? m.c.op : m.c.error ? "error" : "result", error: !m.request && !!m.c.error })) };
  // Each scenario comment once, with its steps, in the order they ran.
  const groups = [];
  steps.forEach((s, i) => { if (!s.group) return; const g = groups[groups.length - 1]; if (g && g.text === s.group) g.steps.push(i); else groups.push({ text: s.group, steps: [i] }); });
  // One comment over every step says nothing the steps' own lines don't.
  return { steps, sequence, start, groups: groups.length > 1 ? groups : null };
}

// ---------- drawing ----------
// The parties as lanes left to right, a line down from each, and an arrow per message top to bottom. Each arrow
// has data-walk-arrow, so a walk's step lights its own (cases.js wireWalks). seq.lit, when set, is lit at first.
// cases.js CSS styles it.
const esc = s => String(s ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
function sequenceSvg(seq) {
  // A lane is wide enough for the longest label between two neighbors, at about 7 pixels a character.
  const longest = Math.max(0, ...seq.arrows.map((a, k) => `${k + 1}. ${a.label}`.length / Math.max(1, Math.abs(a.to - a.from))));
  const LANE = Math.max(150, Math.ceil(longest * 7 + 24)), TOP = 34, ROW = 30, n = seq.parties.length, width = n * LANE, height = TOP + seq.arrows.length * ROW + 16;
  const x = i => LANE / 2 + i * LANE;
  let h = `<svg class="runseq" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
    + `<defs>${["dim", "lit", "err"].map(k => `<marker id="rs-${k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" markerUnits="userSpaceOnUse" orient="auto"><path d="M0,0 L10,5 L0,10 z" class="head ${k}"/></marker>`).join("")}</defs>`;
  seq.parties.forEach((p, i) => { h += `<g class="lane"><text x="${x(i)}" y="16" text-anchor="middle">${esc(p)}</text><path d="M${x(i)},24 L${x(i)},${height - 6}"/></g>`; });
  seq.arrows.forEach((a, k) => {
    const y = TOP + k * ROW + 12, x1 = x(a.from), x2 = x(a.to), dir = x2 > x1 ? -1 : 1;
    const lit = seq.lit === k, cls = `arrow${a.error ? " err" : ""}${lit ? " lit" : ""}`;
    h += `<g class="${cls}" data-walk-arrow="${k}"><path d="M${x1},${y} L${x2 + dir * 2},${y}" marker-end="url(#rs-${a.error ? "err" : "dim"})"/>`
      + `<text x="${(x1 + x2) / 2}" y="${y - 5}" text-anchor="middle">${esc(`${k + 1}. ${a.label}`)}</text></g>`;
  });
  return `${h}</svg>`;
}


const node = typeof module !== "undefined";
const ChangeAudit = { parseMessage, nameOf, compactRun, compactValue, scenarioAt, messagesOf, plaintextResult, resultOf, walkOf, sequenceSvg, messageLines };
if (node) module.exports = ChangeAudit;
else window.ChangeAudit = ChangeAudit;
})();
