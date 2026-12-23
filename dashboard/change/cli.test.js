// Copyright Amazon.com Inc. or its affiliates. All Rights Reserved.
// SPDX-License-Identifier: Apache-2.0
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { load } = require("./cli.js");

// cli.js loads the page's scripts in its own list. A script that starts to need a global the list doesn't load
// fails here, not in an agent's run.
test("the page's data scripts load in Node and give the read, links and problems", () => {
  const w = load("no-token");
  for (const name of ["Checks", "Compare", "ChangeRead", "ChangeLinks", "ChangeKinds", "ChangeProblems"]) assert.ok(w[name], `${name} isn't loaded`);
  assert.strictEqual(typeof w.ChangeRead.read, "function");
  assert.ok(w.ChangeProblems.KIND["no-rule"], "problems.js has no no-rule kind");
  assert.ok(w.ChangeProblems.KIND["no-reason"], "problems.js has no no-reason kind");
});

// Each script in the list loads the scripts it needs by their browser global; in Node it names them in a
// require. Every one it names must be in the list too, or its global is missing when a read needs it.
test("every script that a listed script needs is in the list", () => {
  const fs = require("fs"), path = require("path"), { DATA } = require("./cli.js");
  const root = path.join(__dirname, "..");
  for (const src of DATA) {
    const text = fs.readFileSync(path.join(root, src), "utf8");
    for (const [, dep] of text.matchAll(/node \? require\("([^"]+\.js)"\)/g)) {
      const rel = path.relative(root, path.join(root, path.dirname(src), dep)).split(path.sep).join("/");
      assert.ok(DATA.includes(rel), `${src} needs ${rel}, which cli.js doesn't load`);
    }
  }
});
