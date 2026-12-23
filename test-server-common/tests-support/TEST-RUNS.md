# Test run files

`TestRunLog` writes one JSON file for each run of a test server test: every call the test sent to a language server,
what came back, and every request a fake service like MockKms answered, in the order they started.
The dashboard's run pages draw them as messages between the test, the servers and the fake services.

Each SDK's test client gets `TestRunLog.interceptor(endpoint)`, which records each call.
Each SDK's tests build turns on JUnit's extension autodetection, so `TestRunLog`, as a JUnit extension,
marks each test as running before it starts and writes its file after it ends.
A call made on a thread that the test started, like a stateful test's parallel calls, goes to that test.
A JUnit dynamic test, like the ESDK's vector tests, gets no extension callbacks, so it gets no file.
Recording never changes or fails a test: a recording error is dropped.

The test server builds set the `testserver.testRuns` system property to `build/test-results/test-runs`,
so the files are part of the `<product>-test-server-reports` artifact. Without the property nothing is recorded.

A file is written for every failing run, up to 200 for each test class on each server.
`testserver.testRuns.keepPassing` caps the passing and skipped runs written for each test class on each server; 0, the default,
writes all of them. The ESDK's build sets it to 20, since its tests run thousands of times each.

## Where

`<dir>/<servers>/<test class>.<test method>.<n>.json`, for example
`java-v1+python-v1/MaterialsRoundTripTests.roundTrip.12.json`.
`<servers>` is the label of each server the test called, in the order it first called them, joined by `+`.
`<n>` is the invocation's number in a parameterized test, or 1.

## Fields

- `schema`: 1. A reader skips a file with another number.
- `testClass`, `test`: the test's class and method.
- `displayName`: the invocation's name in the test report, like `[raw-aes] round trip AES-256 java-v1->python-v1`.
- `uniqueId`: JUnit's id of the invocation.
- `servers`: the label of each server the test called, in the order it first called them.
- `result`: `passed`, `failed` or `skipped`. A known bug's run is skipped.
- `message`: for a failed or skipped run, the error's type and message.
- `calls`: each call, in the order it started:
  - `kind`: `server` for a call to a language server, `service` for a request a fake service answered.
  - `party`: the server's label, like `java-v1`, or the service's name, like `MockKms`.
  - `op`: the operation, like `EncryptMessage` or `GenerateDataKey`.
  - `start`, `end`: milliseconds after the test started.
  - `file`, `line`: for a server call, the file and line of the test's own source that sent it, when the call was made on the test's thread.
    A shared test, like a `KeyringContract` method, is in its interface's file.
  - `input`, `output`: a server call's input and output shapes as objects of their set members.
    A blob is `{base64, size, sha256}`: its first 64 KB, its full size in bytes, and the SHA-256 of all of it, in hex.
  - `error`: what a server call threw instead of an output: `{type, message, fields}`, where `fields` holds a modeled error's members.
  - `request`: a service's request, as the service read it. A string past 64 KB is cut and ends in `...`.
    A service's `output`, or its `error` when it answered with one, is its reply.
