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
  assert.match(S.CSS, /\.sev\.a \{ background: color-mix\(in srgb, var\(--vscode-charts-yellow/);
  const legend = S.legendHtml().replace(/<[^>]+>/g, "|").split("|").filter(x => x.trim());
  assert.deepStrictEqual(legend, ["under 25%", "25 to 49%", "50 to 74%", "75 to 89%", "90% and up", " · ", "fails", "known bug skip, or couldn't read"]);
});
