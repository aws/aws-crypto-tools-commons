// dashboard/severity.js: how far a value is below its bar, as a cell's background fill. All checks in Kiro
// (the extension's html.js) and the Health page both draw their fills from here, so a share reads the same
// everywhere.
// A percent fills red, stronger the lower it is. A count of a total, like "2 of 15" examples, fills the same way,
// but never past the third step: the strongest red is kept for percents under 25% and for checks that fail.
// A failing check, or a count of things to fix, fills the strongest red.
// Anything else that needs a look fills a light amber: a known bug skip, a check a PR's language lacks, a check that
// couldn't be read, or a count to look at, like test annotations with no code.
// The colors are the theme's chart colors mixed with transparent, so they read in light and dark themes. The web
// page, which has no Kiro theme, falls back to checks.css's own red and amber.
(() => {
"use strict";
// [under this share, level]: under 25% is the strongest red, and 90% and up has no fill.
const STEPS = [[25, 4], [50, 3], [75, 2], [90, 1]];
// How much of the red each level mixes in.
const RED = [0, 12, 24, 40, 60], AMBER = 14;
const levelOf = pct => { for (const [under, level] of STEPS) if (pct < under) return level; return 0; };
// The strongest level a count of a total can have, and its level: as its share's, at most countCap.
const countCap = 3;
const countLevelOf = pct => Math.min(countCap, levelOf(pct));
// The class of a cell: "sev r3" for a red of level 3, "sev a" for amber, "" for no fill.
const classOf = ({ level = 0, amber = false } = {}) => level ? `sev r${level}` : amber ? "sev a" : "";
const red = "var(--vscode-charts-red, var(--red, #d1242f))", yellow = "var(--vscode-charts-yellow, var(--amber, #bf8700))";
const mix = (color, n) => `color-mix(in srgb, ${color} ${n}%, transparent)`;
const CSS = RED.slice(1).map((n, i) => `.sev.r${i + 1} { background: ${mix(red, n)}; }`).join(" ")
  + ` .sev.a { background: ${mix(yellow, AMBER)}; } .sev a { color: inherit; } .sev.r4 { font-weight: 600; }`
  + ` .scale { font-size: 11px; color: var(--vscode-descriptionForeground, var(--dim)); margin: 2px 0 12px; }`
  + ` .scale span { padding: 0 6px; }`;
const AMBER_TIP = "A known bug skip, a check this PR's language lacks, a check that couldn't be read, or a count to look at";
const COUNT_TIP = "A count of a total, like 2 of 15 examples, stops at this shade, even under 25%";
// The scale, once, small: each red level with the shares it covers, then amber.
function legendHtml() {
  // A count's shade covers every share under its step's top, like "or a count under 50%".
  const countUnder = (STEPS.find(([, level]) => level === countCap) || [0])[0];
  const reds = STEPS.map(([under, level], i) => `<span class="sev r${level}"${level === countCap ? ` title="${COUNT_TIP}"` : ""}>${i ? `${STEPS[i - 1][0]} to ${under - 1}%` : `under ${under}%`}${level === countCap ? `, or a count under ${countUnder}%` : ""}</span>`);
  return `<p class="scale">${reds.join("")}<span>${STEPS[STEPS.length - 1][0]}% and up</span> · <span class="sev r4">fails</span><span class="sev a" title="${AMBER_TIP}">needs a look</span></p>`;
}
const Severity = { STEPS, levelOf, countLevelOf, classOf, CSS, legendHtml };
if (typeof module !== "undefined") module.exports = Severity;
else window.Severity = Severity;
})();
