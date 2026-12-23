"use strict";
const test = require("node:test");
const assert = require("node:assert");
const FileView = require("./fileview.js");

test("a file view is the file around its lines, numbered, with them lit and the view scrolled to them", () => {
  const lines = Array.from({ length: 1000 }, (_, i) => `line ${i + 1} <x>`);
  const h = FileView.html(lines, { line: 500, end: 501 });
  const shown = [...h.matchAll(/data-n="(\d+)"/g)].map(m => +m[1]);
  // A long file shows the 80 lines on each side, so a page with many views stays small.
  assert.deepStrictEqual([shown[0], shown[shown.length - 1], shown.length], [420, 581, 162]);
  // The lines are lit as one block the page scrolls to, and every line's words are escaped.
  assert.ok(h.startsWith('<pre class="fileview" data-scrollto=".txt" data-lines="6">'), h.slice(0, 80));
  assert.ok(h.includes('<span class="txt"><span class="l" data-n="500">line 500 &lt;x&gt;</span><span class="l" data-n="501">line 501 &lt;x&gt;</span></span>'));
  // A caller can mark words in the lit lines itself.
  assert.ok(FileView.html(["a", "b"], { line: 2, end: 2 }, { lit: ["<ins>b</ins>"] }).includes('<span class="txt"><span class="l" data-n="2"><ins>b</ins></span></span>'));
});
