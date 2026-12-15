// Run with: node --test dashboard/code/pane.test.js
// Tests the parts of the code pane's stack of windows that need no browser: each window's share of the
// pane's height, the drag of the edge between two windows, and a window's head.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const Pane = require("./pane.js");

const near = (got, want) => assert.deepStrictEqual(got.map(x => Math.round(x * 1000) / 1000), want);

test("windows share the height equally until the reader drags the split for that count of windows", () => {
  near(Pane.sizesFor(1), [1]);
  near(Pane.sizesFor(3), [0.333, 0.333, 0.333]);
  near(Pane.sizesFor(2, [0.3, 0.7]), [0.3, 0.7]);
  // Shares kept for another count of windows, or broken ones, don't apply.
  near(Pane.sizesFor(3, [0.3, 0.7]), [0.333, 0.333, 0.333]);
  near(Pane.sizesFor(2, [0, 1]), [0.5, 0.5]);
});

test("dragging the edge between two windows moves only those two, and neither gets too small", () => {
  // Three windows over 900px: the edge between the first two moves down by 90px.
  near(Pane.moveSplit([1 / 3, 1 / 3, 1 / 3], 0, 90, 900), [0.433, 0.233, 0.333]);
  // As far down as it goes: the second window keeps 80px.
  near(Pane.moveSplit([0.5, 0.5], 0, 2000, 1000), [0.92, 0.08]);
  near(Pane.moveSplit([0.5, 0.5], 0, -2000, 1000), [0.08, 0.92]);
  // Two windows smaller than twice the least height stay at half each.
  near(Pane.moveSplit([0.05, 0.05, 0.9], 0, 50, 1000), [0.05, 0.05, 0.9]);
});

test("a window's head names the file, links to it, says its line, and has × to close the window", () => {
  const h = Pane.html({ repo: "o/r", sha: "abc", file: "src/a.rs", line: 2, marks: new Map(), note: "Line coverage 50%" }, ["a", "b"]);
  assert.match(h, /^<div class="code-head"><h3><a href="https:\/\/github.com\/o\/r\/blob\/abc\/src\/a.rs#L2" target="_blank">src\/a.rs<\/a><\/h3><div class="dim win-note">Line coverage 50%<\/div><button class="close" data-code-close title="Close">×<\/button><\/div>/);
  // The legend and the hint are the pane's, once over all windows, not each window's.
  assert.doesNotMatch(h, /legend|Click a line/);
  assert.match(h, /<tr class="here" id="code-L2" data-line="2">/);
});

test("a generated file's head names it with no link, because GitHub has no copy of it", () => {
  const h = Pane.html({ repo: "o/r", sha: "abc", file: "gen/A.java", line: 1, marks: new Map(), generated: true }, ["a"]);
  assert.match(h, /^<div class="code-head"><h3>gen\/A\.java<\/h3>/);
  assert.doesNotMatch(h, /github\.com/);
});
