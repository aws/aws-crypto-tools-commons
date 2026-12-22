// Run with: node --test dashboard/summaries/examples.test.js
// The Examples summary: how a file name matches a keyring, that catalog.json covers every language of
// its libraries, and the cells it makes on main and on a PR, read from a stand-in GitHub.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const C = require("../checks.js");
const E = require("./examples.js");

const CATALOG = JSON.parse(fs.readFileSync(path.join(__dirname, "../examples/catalog.json"), "utf8"));
const KMS = CATALOG.keyrings.find(k => k.feature === "aws-kms");

test("a file name matches a keyring without case, punctuation, extension or the word example", () => {
  assert.strictEqual(E.norm("src/examples/java/RawAesKeyringExample.java"), "rawaeskeyring");
  assert.strictEqual(E.norm("raw_aes_keyring_example.rs"), "rawaeskeyring");
  assert.ok(E.matches("aws_kms_keyring", "keyring/aws_kms_keyring_example.rs"));
  assert.ok(!E.matches("aws_kms_keyring", "aws_kms_multi_keyring.rs"));
  // A name with a / is the end of the path.
  assert.ok(E.matches("kms-hierarchical-keyring/simple.ts", "kms-hierarchical-keyring/simple.ts"));
  assert.ok(!E.matches("kms-hierarchical-keyring/simple.ts", "simple.ts"));
});

test("a file in a folder under not counts only when a name with a / names it, and the best file is first", () => {
  const place = { folders: ["a", "b"], not: ["old/"], files: { "aws-kms": ["string.cpp", "old/kms.c"] } };
  const files = ["b/aws_kms_keyring.rs", "a/x/aws_kms_keyring.rs", "a/old/aws_kms_keyring.rs", "a/old/kms.c", "a/string.cpp", "a/other.rs"];
  assert.deepStrictEqual(E.examplesOf(place, KMS, files), ["a/string.cpp", "a/old/kms.c", "a/x/aws_kms_keyring.rs", "b/aws_kms_keyring.rs"]);
});

test("the features a server turns on are the ones its head supports and its base doesn't", () => {
  const cfg = fs => JSON.stringify({ supportedFeatures: fs });
  assert.deepStrictEqual(E.addedOf(cfg(["raw-aes", "aws-kms"]), cfg(["raw-aes"])), ["aws-kms"]);
  assert.deepStrictEqual(E.addedOf(cfg(["raw-aes"]), null), ["raw-aes"]);
  assert.deepStrictEqual(E.addedOf(null, cfg(["raw-aes"])), []);
});

test("the catalog has a place for every language of its libraries, and only known keyrings", () => {
  assert.deepStrictEqual(Object.keys(CATALOG.libraries).sort(), [...C.EXAMPLE_LIBRARIES].sort());
  for (const [lib, l] of Object.entries(CATALOG.libraries)) {
    assert.deepStrictEqual(Object.keys(l.languages).sort(), C.implementationsOf(lib).map(i => i.lang).sort(), lib);
    for (const lang of Object.keys(l.languages)) assert.ok(E.placeOf(CATALOG, lib, lang), `${lib} ${lang}`);
    assert.strictEqual(E.keyringsOf(CATALOG, lib).length, l.keyrings.length, lib);
    assert.strictEqual(l.product, C.LIBRARY[lib].product);
  }
  // Each keyring's feature is a test server feature, so a PR that turns it on is seen.
  const features = new Set(["esdk", "mpl"].flatMap(p =>
    JSON.parse(fs.readFileSync(path.join(__dirname, `../../${p}/test-server/config/feature-set.json`), "utf8")).features));
  for (const k of CATALOG.keyrings) assert.ok(features.has(k.feature), k.feature);
  for (const p of Object.values(CATALOG.places)) for (const f of Object.keys(p.files || {})) assert.ok(CATALOG.keyrings.some(k => k.feature === f), f);
});

// ---------- a stand-in GitHub ----------
const RUST = "aws/aws-crypto-tools-rust", BASE = "b".repeat(40);
const tree = (repo, ref, dir) => `repos/${repo}/git/trees/${encodeURIComponent(`${ref}:${dir}`)}?recursive=1`;
const blobs = names => ({ tree: names.map(p => ({ path: p, type: "blob" })) });
const MPL_SERVERS = { entries: [{ language: "rust", configPath: "mpl/test-server", serverLocation: { url: `git@github.com:${RUST}.git` } }] };
const cfg = features => JSON.stringify({ supportedFeatures: features });
// replies: API path -> JSON; raws: "repo|path|ref" -> text. Any other read is a 404.
function github(replies, raws) {
  global.ghJson = async p => { if (!(p in replies)) throw Object.assign(new Error(`GitHub 404 for ${p}`), { status: 404 }); return structuredClone(replies[p]); };
  global.ghRaw = async (repo, p, ref) => { const k = `${repo}|${p}|${ref}`; if (!(k in raws)) throw Object.assign(new Error(`GitHub 404 for ${k}`), { status: 404 }); return raws[k]; };
}
// Every repository's default branch is main, and only esdk/examples in aws-crypto-tools-rust has files.
const mainRepos = Object.fromEntries([...new Set(Object.values(CATALOG.places).map(p => p.repo))].map(r => [`repos/${r}`, { default_branch: "main" }]));

test("on main, a language's cell counts the keyrings that have an example", async () => {
  github({ ...mainRepos, [tree(RUST, "main", "esdk/examples")]: blobs(["raw_aes_keyring.rs", "hierarchical_keyring.rs", "custom_cmm.rs"]) }, {});
  const data = await E.load("MPL", "");
  assert.strictEqual(data.state, "done");
  const cell = E.cells(data, "rust").examples;
  assert.deepStrictEqual([cell.state, cell.text], ["part", "2 of 13"]);
  // The share, so Kiro's All checks fills "2 of 13" like 15%.
  assert.deepStrictEqual(cell.facts.share, { n: 2, of: 13 });
  assert.deepStrictEqual(data.cols.rust.found["raw-aes"], ["esdk/examples/raw_aes_keyring.rs"]);
  assert.deepStrictEqual([E.cells(data, "java-native").examples.state, E.cells(data, "java-native").examples.text], ["zero", "0 of 13"]);
});

// A PR to aws-crypto-tools-rust that turns aws-kms on in the MPL's rust server. withExample says whether its
// head has esdk/examples/aws_kms_keyring.rs. n is the PR's number, so each test reads its own PR.
function pr(n, { turnsOn = ["aws-kms"], withExample }) {
  const HEAD = String(n).repeat(40);
  const files = ["raw_aes_keyring.rs", ...(withExample ? ["aws_kms_keyring.rs"] : [])];
  github({
    ...mainRepos,
    [`repos/${RUST}/pulls/${n}`]: { head: { sha: HEAD }, base: { sha: BASE }, body: "" },
    [`repos/${RUST}/compare/${BASE}...${HEAD}`]: { merge_base_commit: { sha: BASE } },
    [tree(RUST, HEAD, "esdk/examples")]: blobs(files),
  }, {
    [`${C.COMMONS_REPO}|mpl/test-server/config/server-config.json|main`]: JSON.stringify(MPL_SERVERS),
    [`${RUST}|mpl/test-server/feature-config.json|${HEAD}`]: cfg(["raw-aes", ...turnsOn]),
    [`${RUST}|mpl/test-server/feature-config.json|${BASE}`]: cfg(["raw-aes"]),
  });
  return `${RUST}#${n}`;
}

test("a PR that adds a keyring and its example is ✓", async () => {
  const data = await E.load("MPL", pr(1, { withExample: true }));
  assert.deepStrictEqual(data.cols.rust.added, ["aws-kms"]);
  assert.deepStrictEqual([E.cells(data, "rust").examples.state, E.cells(data, "rust").examples.text], ["pass", "✓"]);
});

test("a PR that adds a keyring with no example is a red ✗", async () => {
  const data = await E.load("MPL", pr(2, { withExample: false }));
  const cell = E.cells(data, "rust").examples;
  assert.deepStrictEqual([cell.state, cell.text, cell.title], ["fail", "✗", "This PR adds the AWS KMS keyring with no example"]);
});

test("a PR that adds no keyring says –, and so does a language whose server it doesn't change", async () => {
  const data = await E.load("MPL", pr(3, { turnsOn: [], withExample: false }));
  assert.deepStrictEqual([E.cells(data, "rust").examples.state, E.cells(data, "rust").examples.text], ["zero", "–"]);
  assert.strictEqual(E.cells(data, "go").examples.text, "–");
});

test("a library with no keyrings in the catalog doesn't apply", async () => {
  github({}, {});
  const data = await E.load("Primitives", "");
  assert.strictEqual(E.cells(data, "rust").examples.state, "na");
});
