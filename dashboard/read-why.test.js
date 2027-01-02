// Run with: node --test dashboard/read-why.test.js
// Tests checks.js's words for a read of GitHub that failed (readWhy, readError, whyOf), and that a grid cell
// that couldn't be read shows them, with a Try again button.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const C = require("./checks.js");

// 4:11 PM today in the reader's time zone, as GitHub's x-ratelimit-reset (seconds).
const at411 = () => { const d = new Date(); d.setHours(16, 11, 0, 0); return d.getTime() / 1000; };
// A stand-in for GitHub's answer: status, headers, and a JSON body with message.
const answer = (status, headers = {}, message = "") => ({ status, ok: false, headers: new Headers(headers),
  text: async () => JSON.stringify({ message }) });

test("401 says the GitHub sign-in expired", () => {
  assert.strictEqual(C.readWhy({ status: 401 }), "GitHub sign-in expired: sign in again");
});

test("403 with the rate limit used up says when it resets", () => {
  const headers = new Headers({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(at411()) });
  assert.strictEqual(C.readWhy({ status: 403, headers }), "GitHub's rate limit ran out; it resets at 4:11 PM");
});

test("429 with retry-after is the rate limit too", () => {
  assert.match(C.readWhy({ status: 429, headers: { "retry-after": "60" } }), /^GitHub's rate limit ran out; it resets at \d{1,2}:\d\d [AP]M$/);
});

test("another 403 says GitHub refused, with GitHub's message", () => {
  const headers = { "x-ratelimit-remaining": "4999" };
  assert.strictEqual(C.readWhy({ status: 403, headers, message: "Resource not accessible by integration" }),
    "GitHub refused the read: Resource not accessible by integration");
});

test("404 says not found on GitHub", () => {
  assert.strictEqual(C.readWhy({ status: 404 }), "not found on GitHub");
});

test("5xx says GitHub had an error, with its status", () => {
  assert.strictEqual(C.readWhy({ status: 500 }), "GitHub had an error (500); try again");
  assert.strictEqual(C.readWhy({ status: 502 }), "GitHub had an error (502); try again");
});

test("a fetch that threw says GitHub couldn't be reached", () => {
  assert.strictEqual(C.readWhy({ network: true }), "couldn't reach GitHub");
  assert.strictEqual(C.networkError(new TypeError("fetch failed")).message, "couldn't reach GitHub");
});

test("the extension's server's own reason wins", () => {
  assert.strictEqual(C.readWhy({ status: 502, headers: { "x-ct-why": "couldn't reach GitHub" } }), "couldn't reach GitHub");
});

test("readError's message is the words, and it keeps the status, the reset and GitHub's own answer", async () => {
  const e = await C.readError(answer(403, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(at411()) }, "API rate limit exceeded"), "repos/x");
  assert.deepStrictEqual([e.message, e.status, e.reset, e.rate, e.resetAt], ["GitHub's rate limit ran out; it resets at 4:11 PM", 403, at411() * 1000, true, at411() * 1000]);
  assert.match(e.raw, /^GitHub 403 for repos\/x: .*API rate limit exceeded/);
  const refused = await C.readError(answer(403, {}, "Must have admin rights"), "repos/x");
  assert.deepStrictEqual([refused.message, refused.rate], ["GitHub refused the read: Must have admin rights", undefined]);
});

test("ghFetch throws readError's words for a refused read, and networkError's when fetch throws", async () => {
  const saved = global.fetch;
  try {
    global.fetch = async () => answer(404);
    await assert.rejects(C.ghFetch("https://api.github.com/x"), { message: "not found on GitHub", status: 404 });
    global.fetch = async () => { throw new TypeError("fetch failed"); };
    await assert.rejects(C.ghFetch("https://api.github.com/x"), { message: "couldn't reach GitHub", network: true });
  } finally { global.fetch = saved; }
});

test("whyOf turns the words that older reads kept into the same plain words", () => {
  assert.strictEqual(C.whyOf("GitHub 500 for repos/x: oops"), "GitHub had an error (500); try again");
  assert.strictEqual(C.whyOf('GitHub 403 for repos/x: {"message":"Bad credentials"}'), "GitHub refused the read: Bad credentials");
  assert.strictEqual(C.whyOf("GitHub answered 404"), "not found on GitHub");
  assert.strictEqual(C.whyOf("HTTP 401"), "GitHub sign-in expired: sign in again");
  assert.strictEqual(C.whyOf(new TypeError("Failed to fetch")), "couldn't reach GitHub");
  assert.strictEqual(C.whyOf("GitHub's rate limit ran out (GitHub 403 for repos/x)"), "GitHub's rate limit ran out");
  assert.strictEqual(C.whyOf("verus not installed"), "verus not installed");
});

test("a cell that couldn't be read shows why as text, not only in its tooltip, and has a Try again button", () => {
  const html = C.cellHtml({ state: "err", text: "couldn't read", title: "GitHub 502 for repos/x/actions/runs: bad gateway", error: "GitHub 502 for repos/x/actions/runs: bad gateway" });
  const text = html.replace(/ title="[^"]*"/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'");
  assert.match(text, /couldn't read\s+GitHub had an error \(502\); try again/);
  assert.match(html, /<button class="btn retry" data-retry=""[^>]*>Try again<\/button>/);
  // A cell that reads fine has no Try again.
  assert.doesNotMatch(C.cellHtml({ state: "pass", text: "all good" }), /data-retry/);
});

test("unreadHtml says what couldn't be read and why, then Try again", () => {
  assert.match(C.unreadHtml("Couldn't read the change", new Error("GitHub 401 for graphql")),
    /^Couldn&#39;t read the change: GitHub sign-in expired: sign in again <button[^>]*data-retry[^>]*>Try again<\/button>$/);
});
