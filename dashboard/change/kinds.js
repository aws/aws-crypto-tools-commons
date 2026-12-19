// dashboard/change/kinds.js: the one registry of kinds, which problems.js and things.js both read.
// An entry is a thing kind (things.js says its fields), the problem kinds about it (problems.js says theirs), or
// both: add({id, name, relations, ..., problems: [{id, group, severity, text, find}]}). So a new kind of thing,
// with the problems a reader finds in it, is one entry. A problem kind with find(links) answers its problems,
// each without its kind, and problems.js adds them like its own.
(() => {
"use strict";
const node = typeof module !== "undefined";
const things = [], problems = [], thing = {}, problem = {};
function add(entry) {
  const { problems: ps = [], ...k } = entry;
  if (k.relations) { things.push(k); thing[k.id] = k; }
  for (const p of ps) { problems.push(p); problem[p.id] = p; }
  return entry;
}
// Takes an entry out again, as a test that adds one must.
function remove(entry) {
  const { problems: ps = [], ...k } = entry;
  if (thing[k.id] === entry || things.some(t => t.id === k.id)) { things.splice(things.findIndex(t => t.id === k.id), 1); delete thing[k.id]; }
  for (const p of ps) { problems.splice(problems.indexOf(p), 1); delete problem[p.id]; }
}
const api = { add, remove, things, problems, thing, problem };
if (node) module.exports = api;
else window.ChangeKinds = api;
})();
