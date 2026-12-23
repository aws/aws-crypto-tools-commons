// dashboard/change/audit.js: a test run, message by message. Each test server test writes a run file for each run
// (test-server-common/tests-support/TEST-RUNS.md): every call it sent to a language server and what came back, and
// every request MockKms answered. This file cuts a run file to what its page shows (compactRun), reads an ESDK
// message's parts from its bytes (parseMessage), and turns a run into a walk to step through (walkOf): one step per
// call, each lighting its arrow in a graph of the test's parts (flowOf, flowSvg): the test, each language's server,
// the fake services, the values the test handed from one call to the next and the outside services the inputs name
// but no call reaches; partAt says what a part is and holds at a step.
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
// A run file, cut to what its page shows, or null for a file of another schema. file is its name under
// test-runs/, like "java-v1+go-v1/RawAesKeyringTest.onEncryptOnDecryptRoundTrip.4.json".
function compactRun(json, lib, file = "") {
  if (!json || json.schema !== 1 || !Array.isArray(json.calls)) return null;
  const { name, lang } = nameOf(json.displayName);
  return { lib, cls: String(json.testClass || "").split(".").pop(), method: String(json.test || ""), display: String(json.displayName || ""), name, lang,
    ...(file ? { file } : {}), servers: (json.servers || []).map(String), result: String(json.result || ""), message: String(json.message || "").slice(0, 600),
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

// ---------- a run's end ----------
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
// ---------- a run as a flow ----------
// A run's flow: a box per part of the test (the test, each language's server, each fake service, each value the
// test handed from one call to another, and each outside service the inputs name but no call reaches) and a step
// per call, from its caller to the part it calls. cases.js walkHtml draws it: the graph with the step's arrow and
// boxes lit, the steps under it, and the picked part on the right.
const LIBS = { MPL: "Material Providers Library", ESDK: "AWS Encryption SDK", "DB-ESDK": "AWS Database Encryption SDK", primitives: "cryptographic primitives" };
const LANGS = { java: "Java", python: "Python", go: "Go", net: ".NET", rust: "Rust", "rust-dafny": "Rust built from Dafny", js: "JavaScript", c: "C", "rust-cpp": "C++ over Rust" };
const langOf = party => LANGS[langName(party)] || langName(party);
// A field's name in words: "encryptedDataKeys" -> "encrypted data keys"; a list's item drops its plural s.
const fieldName = k => String(k).replace(/\[\d+\]$/, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/s$/, (s, i, all) => /\[\d+\]$/.test(k) && !/ss$/.test(all) ? "" : s);
// Values worth following from call to call: blobs and structures, never plain strings or numbers. -> [{path, key, v}]
function valuesIn(v, path = "", out = [], depth = 0) {
  if (!v || typeof v !== "object" || depth > 4) return out;
  if (v.blob) { out.push({ path, key: `b:${v.sha256 || `${v.size}:${v.hex || v.text || ""}`}`, v }); return out; }
  if (Array.isArray(v)) { v.forEach((x, i) => valuesIn(x, `${path}[${i}]`, out, depth + 1)); return out; }
  if (path && Object.keys(v).length >= 2) out.push({ path, key: `o:${JSON.stringify(v)}`, v });
  for (const [k, x] of Object.entries(v)) valuesIn(x, path ? `${path}.${k}` : k, out, depth + 1);
  return out;
}
// Each value a call returned that a later call was sent: the test handed it on. A value inside another one the test
// handed on the same way is part of that one. -> [{name, path, made: call index, used: [call index], v}]
function recordsOf(calls) {
  const out = [];
  calls.forEach((c, i) => {
    if (c.kind !== "server" || !c.output) return;
    const found = [];
    for (const o of valuesIn(c.output)) {
      const used = calls.map((d, j) => j > i && d.kind === "server" && valuesIn(d.input).some(x => x.key === o.key) ? j : -1).filter(j => j >= 0);
      if (!used.length || found.some(f => o.path.startsWith(`${f.path}.`) || o.path.startsWith(`${f.path}[`))) continue;
      found.push({ name: fieldName(o.path.split(".").pop()), path: o.path, made: i, used, v: o.v });
    }
    out.push(...found);
  });
  return out.slice(0, 6);
}
// The outside services the inputs name: a KMS key, a DynamoDB table, an S3 bucket. -> [{kind, name, steps}]
function outsidesOf(calls) {
  const by = new Map();
  const walk = (v, k, i) => {
    if (typeof v === "string") {
      const what = /^arn:aws:kms:/.test(v) ? "KMS key" : /tablename$/i.test(k) ? "DynamoDB table" : /^bucket(name)?$/i.test(k) ? "S3 bucket" : "";
      if (what) { const x = by.get(`${what}|${v}`) || by.set(`${what}|${v}`, { kind: what, name: v, steps: [] }).get(`${what}|${v}`); if (!x.steps.includes(i)) x.steps.push(i); }
      return;
    }
    if (v && typeof v === "object" && !v.blob) for (const [j, x] of Object.entries(v)) walk(x, Array.isArray(v) ? k : j, i);
  };
  calls.forEach((c, i) => { if (c.kind === "server") walk(c.input, "", i); });
  // One box per kind: a run that names three KMS keys has one KMS box listing them.
  const kinds = new Map();
  for (const x of by.values()) (kinds.get(x.kind) || kinds.set(x.kind, []).get(x.kind)).push(x);
  return [...kinds].map(([kind, xs]) => ({ kind, names: xs.map(x => x.name), steps: [...new Set(xs.flatMap(x => x.steps))].sort((a, b) => a - b) }));
}
const SERVICE_OF = { "KMS key": /kms/i, "DynamoDB table": /dynamo|ddb/i, "S3 bucket": /s3/i };
// A call's input and output in a few words, for its line in the steps.
function shortWords(v) {
  if (v == null) return "";
  if (v.blob) return blobWords(v);
  if (typeof v !== "object") return String(v);
  const es = Object.entries(v);
  if (!es.length) return "nothing";
  const s = es.map(([k, x]) => `${k} ${x && x.blob ? blobWords(x) : x && typeof x === "object" ? (Array.isArray(x) ? plural(x.length, "item") : "{…}") : String(x)}`).join(", ");
  return s.length > 140 ? `${s.slice(0, 140)}…` : s;
}
function flowOf(run, sourceOf = () => null) {
  const calls = run.calls, end = resultOf(run);
  const hostOf = c => calls.filter(x => x.kind === "server" && x.start <= c.start && c.start <= x.end).pop() || calls.find(x => x.kind === "server");
  const scenario = c => c && c.kind === "server" && c.line ? scenarioAt(sourceOf(c.file), c.line) : "";
  const records = recordsOf(calls), services = [...new Set(calls.filter(c => c.kind === "service").map(c => c.party))];
  const outsides = outsidesOf(calls).filter(o => !services.some(s => SERVICE_OF[o.kind].test(s)));
  const servers = [...new Set([...run.servers, ...calls.filter(c => c.kind === "server").map(c => c.party)])];
  // Three columns: the test; the servers and the values the test handed on; the services.
  const parts = [{ id: "test", label: "the test", sub: run.cls, col: 0 }];
  servers.forEach(s => parts.push({ id: `srv:${s}`, label: `${s} server`, sub: `${LIBS[run.lib] ? `${run.lib}, ` : ""}${langOf(s)}`, col: 1, party: s }));
  records.forEach((r, k) => parts.push({ id: `rec:${k}`, label: r.name, sub: "held by the test", col: 1, record: r }));
  services.forEach(s => parts.push({ id: `svc:${s}`, label: s, sub: /^mock/i.test(s) ? "a fake service" : "a service", col: 2, party: s }));
  outsides.forEach((o, k) => parts.push({ id: `out:${k}`, label: o.kind === "KMS key" ? "KMS" : o.kind, sub: "no call recorded", col: 2, dashed: true, outside: o }));
  const W = [200, 240, 230], X = [10, 290, 610];
  for (const col of [0, 1, 2]) {
    const mine = parts.filter(p => p.col === col), H = 54, GAP = col === 0 ? 0 : 26;
    mine.forEach((p, k) => Object.assign(p, { x: X[col], y: 10 + k * (H + GAP) + (col === 0 ? 60 : 0), w: W[col], h: H }));
  }
  const steps = calls.map((c, i) => {
    const server = c.kind === "server", from = server ? "test" : `srv:${(hostOf(c) || { party: "" }).party}`, to = server ? `srv:${c.party}` : `svc:${c.party}`;
    const made = records.findIndex(r => r.made === i), used = records.map((r, k) => r.used.includes(i) ? k : -1).filter(k => k >= 0);
    const bad = end.bad === c;
    const got = c.error ? (server ? errorWords(c.error) : serviceError(c.error)) : shortWords(c.output);
    const marks = {};
    if (made >= 0) marks[`rec:${made}`] = "new";
    for (const k of used) marks[`rec:${k}`] = "handed on";
    const notes = Object.fromEntries(records.map((r, k) => [`rec:${k}`, i < r.made ? "not made yet" : i === r.made ? `made at step ${r.made + 1}` : `from step ${r.made + 1}`]));
    return { n: i + 1, call: i, from, to, label: c.op, sent: shortWords(c.input), got, bad, error: !!c.error, main: made >= 0 ? `rec:${made}` : to, marks, notes,
      group: server ? scenario(c) : scenario(hostOf(c)), line: server && c.line ? c.line : 0 };
  });
  return { parts, steps, records, outsides, servers, services, end };
}

// A run as a walk (cases.js walkHtml): a step per call, each lighting its arrow and boxes in the run's flow, and the
// result last. A failing run opens at the call that went wrong. sourceOf(file name) gives the lines of the test's
// source file a call was sent from, for the scenario comment it is under, or null.
function walkOf(run, sourceOf = () => null) {
  const flow = flowOf(run, sourceOf), end = flow.end, name = id => (flow.parts.find(p => p.id === id) || { label: id }).label;
  const steps = flow.steps.map((f, k) => {
    const c = run.calls[f.call], server = c.kind === "server";
    const errParts = c.error ? [{ text: `got ${server ? errorWords(c.error) : serviceError(c.error)}` }, ...(server && c.error.fields ? fieldParts(c.error.fields).filter(p => !/^message:/.test(p.text)) : [])] : [];
    const parts = [...fieldParts(c.input).map(p => ({ ...p, text: `sent ${p.text}` })), ...(c.error ? errParts : fieldParts(c.output).map(p => ({ ...p, text: `got ${p.text}` })))];
    return { text: `${k + 1}. ${name(f.from)} → ${name(f.to)}: ${c.op}`, arrow: k, group: f.group, flow: f,
      sub: f.line ? `sent from line ${f.line} of the test` : "", parts,
      state: f.bad ? "bad" : c.error ? (run.result === "failed" ? "warn" : "info") : "ok" };
  });
  steps.push({ text: `${steps.length + 1}. ${end.text}`, sub: end.sub, state: end.state, parts: [], arrow: null, group: "", flow: { main: "test", marks: {}, notes: {}, end: true } });
  const start = end.bad ? Math.max(0, run.calls.indexOf(end.bad)) : 0;
  // Each scenario comment once, with its steps, in the order they ran.
  const groups = [];
  steps.forEach((s, i) => { if (!s.group) return; const g = groups[groups.length - 1]; if (g && g.text === s.group) g.steps.push(i); else groups.push({ text: s.group, steps: [i] }); });
  // One comment over every step says nothing the steps' own lines don't.
  return { steps, flow, run, start, groups: groups.length > 1 ? groups : null };
}

// A part of a flow at step i, for the right side: what it is in one sentence, its properties at that step, the
// calls it took part in so far, and for a value the test handed on, the path its data took.
// -> {title, about, props: [{text, sub}], calls: [{text, sub, state, here}], later, path: [{name, text, sub, reached, step}]}
function partAt(flow, run, id, i) {
  const p = flow.parts.find(x => x.id === id);
  if (!p) return null;
  const st = flow.steps[Math.min(i, flow.steps.length - 1)], last = i >= flow.steps.length;
  const touches = s => s.from === id || s.to === id || (s.marks || {})[id];
  const mine = flow.steps.filter((s, j) => j <= i && touches(s)).slice(-8), later = flow.steps.filter((s, j) => j > i && touches(s)).length;
  const calls = mine.map(s => ({ text: `${s.n}. ${s.label}${s.marks[id] === "new" ? ": made here" : s.marks[id] === "handed on" ? ": handed on here" : ""}`,
    sub: [s.sent && `sent ${s.sent}`, s.got && `got ${s.got}`].filter(Boolean).join(" · "), state: s.bad ? "bad" : s === st && !last ? "here" : "done" }));
  const out = { title: p.label, about: "", props: [], calls, later, path: [] };
  if (id === "test") {
    out.about = `The test ${run.cls}.${run.method}. It calls ${andWords(flow.servers.map(s => `the ${s} server`))} and checks what comes back.`;
    if (last) out.props.push({ text: flow.end.text, sub: flow.end.sub || "", state: flow.end.state });
  } else if (p.party && id.startsWith("srv:")) {
    out.about = `The ${p.party} test server. It runs the ${LIBS[run.lib] || run.lib} for ${langOf(p.party)} and answers the test's calls.`;
  } else if (p.party) {
    out.about = /^mock/i.test(p.party) ? `${p.party}, the test's fake of an AWS service. The server sends it the requests it would send to AWS, and the run records each one.` : `${p.party}, a service the server calls.`;
  } else if (p.outside) {
    const o = p.outside;
    out.about = `${o.names.length === 1 ? `The ${o.kind} ${o.names[0]}` : `${plural(o.names.length, o.kind)}`}, named in the input of ${o.steps.length === 1 ? `step ${o.steps[0] + 1}` : `steps ${o.steps.map(s => s + 1).join(", ")}`}. The run file records no call to it: it holds only the test's calls to the servers${flow.services.length ? ` and ${andWords(flow.services)}'s requests` : ""}.`;
    out.props = o.names.map(n => ({ text: n }));
  } else if (p.record) {
    const r = p.record, mk = run.calls[r.made];
    out.about = i < r.made ? `The ${r.name} the ${mk.party} server returns at step ${r.made + 1}. It doesn't exist yet.`
      : `The ${r.name} the ${mk.party} server returned at step ${r.made + 1}, which the test sent on at ${r.used.length === 1 ? `step ${r.used[0] + 1}` : `steps ${r.used.map(u => u + 1).join(", ")}`}.`;
    if (i >= r.made) out.props = r.v.message ? [{ text: blobWords(r.v) }, ...messageLines(r.v.message).map(text => ({ text }))]
      : r.v.blob ? [{ text: blobWords(r.v), sub: r.v.sha256 ? `sha256 ${String(r.v.sha256).slice(0, 12)}…` : "" }]
      : fieldParts(r.v).map(x => ({ text: x.text, sub: (x.lines || []).join(" · ") }));
    out.path = [{ name: "made", text: `${mk.party} returned it from ${mk.op}`, sub: r.path, step: r.made + 1, reached: i >= r.made },
      ...r.used.map(u => ({ name: "handed on", text: `the test sent it to ${run.calls[u].party}'s ${run.calls[u].op}`, sub: "the same bytes", step: u + 1, reached: i >= u }))];
  }
  return out;
}
const andWords = xs => xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;

// The flow's graph at a step: a box per part, one arrow per pair of parts that call each other, numbered by its
// steps; the step's arrow lit (red when its call went wrong), its two boxes lit, the picked part framed. Each box has
// data-flow-part, so a click picks it (cases.js wireWalks). step is null for the result step: nothing is lit.
// Text cut to a box's width, at about 6.6 pixels a character.
const fit = (t, px) => { const n = Math.max(4, Math.floor(px / 6.6)); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
function flowSvg(flow, step) {
  const at = Object.fromEntries(flow.parts.map(p => [p.id, p]));
  const W = Math.max(...flow.parts.map(p => p.x + p.w)) + 20, H = Math.max(...flow.parts.map(p => p.y + p.h)) + 20;
  const lit = step && !step.end ? new Set([step.from, step.to]) : new Set(), main = step ? step.main : "test";
  let h = `<svg class="flow" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${["dim", "lit", "err"].map(k => `<marker id="fl-${k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" class="head ${k}"/></marker>`).join("")}</defs>`;
  const center = p => [p.x + p.w / 2, p.y + p.h / 2];
  const edge = (p, [tx, ty]) => { const [cx, cy] = center(p), dx = tx - cx, dy = ty - cy; if (!dx && !dy) return [cx, cy];
    const t = Math.min(dx ? (p.w / 2) / Math.abs(dx) : Infinity, dy ? (p.h / 2) / Math.abs(dy) : Infinity); return [cx + dx * t, cy + dy * t]; };
  const groups = new Map();
  flow.steps.forEach(s => { const k = `${s.from}>${s.to}`; (groups.get(k) || groups.set(k, { s, ns: [] }).get(k)).ns.push(s.n); });
  for (const { s, ns } of groups.values()) {
    const a = at[s.from], b = at[s.to];
    if (!a || !b) continue;
    const ca = center(a), cb = center(b), len = Math.hypot(cb[0] - ca[0], cb[1] - ca[1]) || 1;
    const ctl = [(ca[0] + cb[0]) / 2 - (cb[1] - ca[1]) / len * 22, (ca[1] + cb[1]) / 2 + (cb[0] - ca[0]) / len * 22];
    const [x1, y1] = edge(a, ctl), [x2, y2] = edge(b, ctl), on = !!step && ns.includes(step.n), bad = on && step.bad;
    const label = on ? `${step.n}. ${step.label.length > 30 ? `${step.label.slice(0, 29)}…` : step.label}${ns.length > 1 ? ` · ${ns.length} calls in all` : ""}` : ns.length > 4 ? `${ns.length} calls` : ns.join(", ");
    h += `<g class="arrow${on ? " lit" : ""}${bad ? " err" : ""}"><path d="M${x1.toFixed(1)},${y1.toFixed(1)} Q${ctl[0].toFixed(1)},${ctl[1].toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}" marker-end="url(#fl-${bad ? "err" : on ? "lit" : "dim"})"/>`
      + `<text x="${((x1 + 2 * ctl[0] + x2) / 4 + 4).toFixed(1)}" y="${((y1 + 2 * ctl[1] + y2) / 4 - 4).toFixed(1)}">${esc(label)}</text></g>`;
  }
  for (const p of flow.parts) {
    const mark = step && (step.marks || {})[p.id], note = step && (step.notes || {})[p.id];
    const cls = ["frame", lit.has(p.id) ? "on" : "", step && step.bad && p.id === step.to ? "bad" : "", p.dashed ? "dashed" : ""].filter(Boolean).join(" ");
    h += `<g class="box${p.id === main ? " picked" : ""}" data-flow-part="${esc(p.id)}"><rect x="${p.x}" y="${p.y}" width="${p.w}" height="${p.h}" rx="6" class="${cls}"/>`
      + `<rect x="${p.x - 4}" y="${p.y - 4}" width="${p.w + 8}" height="${p.h + 8}" rx="8" class="pick"/>`
      + `<text x="${p.x + 9}" y="${p.y + 17}" class="${lit.has(p.id) ? "on" : ""}">${esc(fit(p.label, p.w - (mark ? 90 : 18)))}</text>`
      + `<text x="${p.x + 9}" y="${p.y + 33}" class="sub">${esc(fit(String(note || p.sub || ""), p.w - 18))}</text>`
      + (mark ? `<text x="${p.x + p.w - 8}" y="${p.y + 17}" text-anchor="end" class="mark">● ${esc(mark)}</text>` : "") + `</g>`;
  }
  return `${h}</svg>`;
}

const esc = s => String(s ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

const node = typeof module !== "undefined";
const ChangeAudit = { parseMessage, nameOf, compactRun, compactValue, scenarioAt, plaintextResult, resultOf, flowOf, walkOf, partAt, flowSvg, messageLines, recordsOf, outsidesOf, errorWords };
if (node) module.exports = ChangeAudit;
else window.ChangeAudit = ChangeAudit;
})();
