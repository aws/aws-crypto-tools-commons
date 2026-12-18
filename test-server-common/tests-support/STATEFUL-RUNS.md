# Stateful run files

`StatefulRunLog` writes one JSON file for each run of a stateful test, passed or failed.
`Checker.assertOneAtATimeThenParallel` runs each test one call at a time, then in parallel, so a test writes up to two files on each server.
A failed run is shrunk to the fewest calls that still fail, and the shrunk run gets a file of its own.

The test server builds set the `testserver.statefulRuns` system property to `build/test-results/stateful-runs`,
so the files are part of the `<product>-test-server-reports` artifact.
The dashboard's Stateful runs page reads them from there.

## Where

`<dir>/<server label>/<test class>.<test method>.<mode>.json`, for example
`rust-v1/CmcStatefulTest.stormTrackingCacheFollowsStormTrackingRules.parallel.json`.
The mode is `one-at-a-time`, `parallel`, `one-at-a-time-shrunk` or `parallel-shrunk`.

## Fields

- `schema`: 1. A reader skips a file with another number.
- `testClass`, `test`: the test's class and method.
- `language`: the server's label, like `rust-v1`.
- `component`: the model's class name without `Model`, like `StormTrackingCmc`.
- `mode`: `one-at-a-time` or `parallel`.
- `seed`: the driver's seed, as a string, since it does not fit a JavaScript number.
- `callsPerWave`, `waves`: the run's size.
- `passed`: whether some order of the calls fits the model.
- `shrunk`: null, or for a shrunk run `{from, tries, callsBefore}`: the file of the run it came from,
  how many smaller runs shrinking sent, and how many calls that run had.
- `rules`: every rule of the model, `{id, text, allowed, target, quote}`.
  `allowed` is false for a rule that says why a call fails.
  `target` and `quote` are the duvet target and exact text of the spec rule it checks, or `""` where the spec has none.
- `calls`: every call the checker judged, in wave order:
  - `id`: `<wave>.<index>`, its place in the history the checker judged.
  - `wave`, `lane`: its wave, and which of the driver's calls it was, so the parallel calls of one wave are one lane each.
  - `part`: `first` or `second` when the test split one driver call into two, like a get and then a put after a miss.
  - `op`, `input`: the operation's type and fields.
  - `result`: what it returned, as text, or `threw <error>: <message>`. `error` is true when it threw.
  - `start`, `end`: milliseconds after the run's first call started, by the real clock.
  - `startMillis`, `endMillis`: the same, in epoch milliseconds.
  - `clock`, `clockEnd`: the test clock, in epoch milliseconds, when it started and returned.
- `clockSteps`: each step the driver moved the clock while a call was blocked: `{wave, at, clock}`,
  where `at` is when it sent the step, in the same milliseconds as `start`.
- `initial`: the model's state before the first call.
- `order`: the order the checker found, one entry per call: `{call, rule, after}`.
  `call` is a call's `id`, `rule` the id of the rule it matched, and `after` the model's state after it.
  The state before a call is the `after` of the entry before it, or `initial`.
  For a failed run, the order holds the waves before the failing wave and then the longest order of the failing wave that fits.
  For a model with cells, each entry also has `cell`: what the model's state said about the call's key just before it,
  then ` | `, then the kind of call, like `entry in grace period, not in flight, fan-out has room | get`.
- `clockCells`: for a model with cells, the cell of each clock step for each key the run used, like `fresh entry | clock step`.
- `overlaps`: for a model with cells, each pair of calls on one key that overlapped in real time: `{cell, calls}`,
  where `cell` is the key's state before the first of the two in the order, then ` | `, then both kinds of call, like `no entry | get + put`.
- `mode` is `fixed` for a run of `CmcTransitionTest`, which sends one cell's calls one at a time, and `fixedCell` names that cell.
- `failure`: only on a failed run:
  - `wave`: the wave that no order explains.
  - `statesBefore`: how many states the model could be in before that wave.
  - `rejected`: each call of that wave that is not in the order, `{call, rule}`, where `rule` is the rule its outcome breaks after the order.
  - `message`: the first lines of the checker's message.

A state is the model's own record as JSON: records as objects, maps as objects with sorted keys, sets as sorted lists.
Components whose names end in `Nanos` are left out, since the call's times already say when it ran.
A hex string longer than 64 characters, like a message's encrypted data keys, is written as `sha256:` and the first 12 hex digits of its SHA-256 hash, in states, inputs and results alike.
