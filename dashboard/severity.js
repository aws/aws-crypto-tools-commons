// dashboard/severity.js: how far a value is below its bar, as a cell's background fill. All checks in Kiro
// (the extension's html.js) and the Health page both draw their fills from here, so a share reads the same
// everywhere. A share fills red, stronger the lower it is; a known bug skip, or a count that is short of its
// total like "7 of 15" examples, fills a light amber; a failing check fills the strongest red.
// The colors are the theme's chart colors mixed with transparent, so they read in light and dark themes; the
// web page, which has no Kiro theme, falls back to checks.css's own red and amber.
(() => {
"use strict";
// [under this share, level]: under 25% is the strongest red, and 90% and up has no fill.
const STEPS = [[25, 4], [50, 3], [75, 2], [90, 1]];
// How much of the red each level mixes in.
const RED = [0, 12, 24, 40, 60], AMBER = 14;
const levelOf = pct => { for (const [under, level] of STEPS) if (pct < under) return level; return 0; };
// The class of a cell: "sev r3" for a red of level 3, "sev a" for amber, "" for no fill.
const classOf = ({ level = 0, amber = false } = {}) => level ? `sev r${level}` : amber ? "sev a" : "";
const red = "var(--vscode-charts-red, var(--red, #d1242f))", yellow = "var(--vscode-charts-yellow, var(--amber, #bf8700))";
const mix = (color, n) => `color-mix(in srgb, ${color} ${n}%, transparent)`;
const CSS = RED.slice(1).map((n, i) => `.sev.r${i + 1} { background: ${mix(red, n)}; }`).join(" ")
  + ` .sev.a { background: ${mix(yellow, AMBER)}; } .sev a { color: inherit; } .sev.r4 { font-weight: 600; }`
  + ` .scale { font-size: 11px; color: var(--vscode-descriptionForeground, var(--dim)); margin: 2px 0 12px; }`
  + ` .scale span { padding: 0 6px; margin-right: 2px; border-radius: 2px; }`;
// The scale, once, small: each red level with the shares it covers, then amber.
function legendHtml() {
  const reds = STEPS.map(([under, level], i) => `<span class="sev r${level}">${i ? `${STEPS[i - 1][0]} to ${under - 1}%` : `under ${under}%`}</span>`);
  return `<p class="scale">${reds.join("")}<span>${STEPS[STEPS.length - 1][0]}% and up</span> · <span class="sev r4">fails</span><span class="sev a">known bug, or short of its total</span></p>`;
}
const Severity = { STEPS, levelOf, classOf, CSS, legendHtml };
if (typeof module !== "undefined") module.exports = Severity;
else window.Severity = Severity;
})();
