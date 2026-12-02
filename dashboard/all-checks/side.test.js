// Run with: node --test dashboard/all-checks/side.test.js
// Tests how the column beside the All checks grid sums up CI runs.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const S = require("./side.js");

const run = (id, workflow_id, name, created_at, status, conclusion = null) => ({ id, workflow_id, name, created_at, status, conclusion });
const NOW = Date.parse("2026-12-02T12:00:00Z");

test("daily CI shows the newest scheduled run of each workflow that still has a schedule", async () => {
  // GitHub names a run of a file it couldn't read after the file, so run 1 is still CI's.
  const runs = [run(1, 10, ".github/workflows/ci.yml", "2026-11-01T00:00:00Z", "completed", "failure"),
    run(2, 10, "CI", "2026-12-02T00:00:00Z", "completed", "success"),
    run(3, 20, "Benchmarks", "2026-10-30T00:00:00Z", "completed", "success")];
  const workflows = [{ id: 10, name: "CI", path: "ci.yml", state: "active" }, { id: 20, name: "Benchmarks", path: "bench.yml", state: "active" }];
  // The benchmarks' file no longer has a schedule: only a check of the event name is left.
  const files = { "ci.yml": "on:\n  schedule:\n    - cron: '0 15 * * *'\n", "bench.yml": "on:\n  workflow_dispatch:\njobs:\n  if: github.event_name != 'schedule'\n" };
  const got = await S.dailyCi(runs, workflows, async path => files[path]);
  assert.deepStrictEqual(got.map(r => [r.id, r.name]), [[2, "CI"]]);
});

test("a scheduled run's cell says passed, failed or running, and stopped after a week without one", () => {
  const at = "2026-12-02T00:00:00Z";
  assert.deepStrictEqual(S.runCell(run(1, 1, "CI", at, "completed", "success"), NOW), { state: "pass", text: "passed" });
  assert.deepStrictEqual(S.runCell(run(1, 1, "CI", at, "completed", "timed_out"), NOW), { state: "fail", text: "failed" });
  assert.deepStrictEqual(S.runCell(run(1, 1, "CI", at, "queued"), NOW), { state: "load", text: "running" });
  assert.deepStrictEqual(S.runCell(run(1, 1, "CI", at, "completed", "cancelled"), NOW), { state: "zero", text: "cancelled" });
  assert.deepStrictEqual(S.runCell(run(1, 1, "CI", "2026-11-20T00:00:00Z", "completed", "success"), NOW),
    { state: "fail", text: "stopped", title: "no scheduled run for 12 days" });
});

test("a PR's checks cell uses the CI line's words", () => {
  assert.deepStrictEqual(S.checksCell({ failed: [{ name: "Build" }], running: 2, total: 9 }), { state: "fail", text: "1 failed", title: "Build" });
  assert.deepStrictEqual(S.checksCell({ failed: [], running: 2, total: 9 }), { state: "load", text: "2 running" });
  assert.deepStrictEqual(S.checksCell({ failed: [], running: 0, total: 9 }), { state: "pass", text: "all 9 pass" });
});
