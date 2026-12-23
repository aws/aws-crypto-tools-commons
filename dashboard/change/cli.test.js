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
