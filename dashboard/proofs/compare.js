// dashboard/proofs/compare.js: a PR's proof status next to main's, for the Proofs page.
// Each claim, threat and file of the PR's docs/verification-status.json is matched with main's by its
// sentence, id or path. The page shows the ones that differ from main, or that name a file the PR
// changes, and folds the rest. changed is Checks.prChanges' Map of the Rust PR's changed paths.
// Load it after ../summaries/proofs.js.
(() => {
"use strict";
const P = typeof Checks !== "undefined" ? Checks.summaries.proofs : require("../summaries/proofs.js");

const SAME = { same: true, sub: "same as main" };
// The fns a claim names, in one string, so two claims compare by the code they are about.
const fnsOf = claim => claim.places.map(p => p.path + "::" + (p.name || "")).sort().join("|");
const names = (places, changed) => places.some(p => changed.has(p.path));

// A claim of the PR against main's claim with the same sentence: {same, sub}, sub being the cell's
// second line.
function claimVersus(claim, mainClaims) {
  const m = mainClaims.find(x => x.text === claim.text);
  if (!m) return { same: false, sub: "new" };
  if (m.mark !== claim.mark) return { same: false, sub: `main: ${P.MARKS[m.mark]}` };
  if (fnsOf(m) !== fnsOf(claim)) return { same: false, sub: "main: other fns" };
  return SAME;
}
// The claims main has and the PR doesn't.
const removedClaims = (claims, mainClaims) => mainClaims.filter(m => !claims.some(c => c.text === m.text));
// Whether a claim names a file the PR changes.
const claimTouched = (claim, changed) => names(claim.places, changed);

// A threat row of the PR ({id, best, claims}) against main's row of the same id.
function threatVersus(row, mainRows) {
  const m = mainRows.find(x => x.id === row.id);
  if (!m) return { same: false, sub: "new" };
  if (m.best !== row.best) return { same: false, sub: `main: ${m.best ? P.MARKS[m.best] : P.NOT_PROVEN}` };
  const texts = r => r.claims.map(c => c.text).sort().join("|");
  if (texts(m) !== texts(row)) return { same: false, sub: "main: other claims" };
  return SAME;
}
const threatTouched = (row, changed) => row.claims.some(c => claimTouched(c, changed));

// A file of the PR against main's file of the same path: {same, main}, main being main's line counts
// by kind, or null when main has no such file.
function fileVersus(file, mainFiles) {
  const m = mainFiles.find(x => x.path === file.path);
  if (!m) return { same: false, main: null };
  const kinds = new Set([...Object.keys(file.counts), ...Object.keys(m.counts)]);
  return { same: [...kinds].every(k => (file.counts[k] || 0) === (m.counts[k] || 0)), main: m.counts };
}

// The items a table shows for a PR: those keep says to, or all of them when all is set, and how many
// it leaves out.
function split(items, keep, all) {
  const shown = all ? items : items.filter(keep);
  return { shown, hidden: items.length - shown.length };
}

const compare = { claimVersus, removedClaims, claimTouched, threatVersus, threatTouched, fileVersus, split };
if (typeof module !== "undefined") module.exports = compare;
else window.ProofsCompare = compare;
})();
