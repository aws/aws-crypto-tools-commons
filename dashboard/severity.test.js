// Tests the severity scale that All checks in Kiro and the Health page fill their cells with.
// Run with: node --test dashboard/severity.test.js
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const S = require("./severity.js");

test("a share's level grows the lower it is: 18% is the strongest, 61% light, and 90% and up has none", () => {
  assert.deepStrictEqual([0, 18, 24, 25, 49, 50, 61, 74, 75, 89, 90, 100].map(S.levelOf), [4, 4, 4, 3, 3, 2, 2, 2, 1, 1, 0, 0]);
  assert.deepStrictEqual([S.classOf({ level: 4 }), S.classOf({ amber: true }), S.classOf({})], ["sev r4", "sev a", ""]);
});

test("the fills are the theme's chart colors mixed with transparent, and the scale names each step once", () => {
  assert.match(S.CSS, /\.sev\.r4 \{ background: color-mix\(in srgb, var\(--vscode-charts-red, var\(--red, #d1242f\)\) 60%, transparent\); \}/);
  assert.match(S.CSS, /\.sev\.a \{ background: color-mix\(in srgb, var\(--vscode-charts-yellow, var\(--amber, #bf8700\)\) 14%, transparent\); \}/);
  const legend = S.legendHtml().replace(/<[^>]+>/g, "|").split("|").filter(x => x.trim());
  assert.deepStrictEqual(legend, ["under 25%", "25 to 49%, or a count under 50%", "50 to 74%", "75 to 89%", "90% and up", " · ", "fails", "needs a look"]);
});

test("a count of a total fills as its share does, but never the strongest red: 2 of 15 is level 3, not 4", () => {
  assert.deepStrictEqual([13, 30, 60, 95].map(S.countLevelOf), [3, 3, 2, 0]);
  assert.match(S.legendHtml(), /<span class="sev a" title="A known bug skip, a check this PR's language lacks, a check that couldn't be read, or a count to look at">needs a look<\/span>/);
  assert.match(S.legendHtml(), /<span class="sev r3" title="A count of a total, like 2 of 15 examples, stops at this shade, even under 25%">/);
});
