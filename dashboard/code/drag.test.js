// Run with: node --test dashboard/code/drag.test.js
// Tests Checks.dragWidth, the drag handles of the code pane and All checks, with a handle, a window and
// localStorage made by hand: a drag moves the width by as far as the pointer moves, within min and max,
// keeps it, and a double-click goes back to the default.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const C = require("../checks.js");

// An element that only keeps its listeners and classes.
function fakeElement() {
  const el = { on: {}, classList: { add() {}, remove() {} } };
  el.contains = x => x === el;
  el.addEventListener = (type, fn) => { el.on[type] = fn; };
  return el;
}

test("dragging a handle changes the width by as far as the pointer moves, and it is kept", () => {
  const store = new Map(), win = {};
  global.localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
  global.document = { body: fakeElement() };
  global.addEventListener = (type, fn) => { win[type] = fn; };
  global.removeEventListener = type => { delete win[type]; };
  const handle = fakeElement();
  const set = [];
  C.dragWidth(handle, null, { key: "w", from: "left", min: 100, max: 500, width: () => 300, set: px => set.push(px) });
  assert.deepStrictEqual(set, [], "nothing kept yet: the page's default stays");

  handle.on.mousedown({ target: handle, button: 0, clientX: 1000, preventDefault() {} });
  win.mousemove({ clientX: 950 });
  assert.strictEqual(set.at(-1), 350, "the handle is on the left, so moving left makes it wider");
  win.mousemove({ clientX: 500 });
  assert.strictEqual(set.at(-1), 500, "no wider than max");
  win.mousemove({ clientX: 1400 });
  assert.strictEqual(set.at(-1), 100, "no narrower than min");
  win.mouseup();
  assert.strictEqual(win.mousemove, undefined);
  assert.strictEqual(store.get("w"), "100");

  // The next page starts at the kept width, and a double-click forgets it.
  const again = fakeElement();
  const set2 = [];
  C.dragWidth(again, null, { key: "w", set: px => set2.push(px) });
  assert.deepStrictEqual(set2, [100]);
  again.on.dblclick({ target: again });
  assert.deepStrictEqual(set2, [100, null]);
  assert.strictEqual(store.has("w"), false);
  delete global.localStorage; delete global.document; delete global.addEventListener; delete global.removeEventListener;
});
