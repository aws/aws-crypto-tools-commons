// Every check page loads howto.js with a key that has lines.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const { PAGES } = require("./howto.js");

const pages = ["all-checks/index.html", "api-examples/types.html", "code/index.html", "conformance/index.html",
  "components/index.html", "duvet/index.html", "examples/index.html", "proofs/index.html", "test-servers/coverage.html",
  "test-servers/fuzz.html", "test-servers/index.html", "test-servers/mutation.html", "test-servers/stateful.html", "test-servers/upset.html"];

test("every check page has How to read this", () => {
  for (const page of pages) {
    const html = fs.readFileSync(path.join(__dirname, page), "utf8");
    const key = (html.match(/<script src="\.\.\/howto\.js" data-page="([^"]+)"><\/script>/) || [])[1];
    assert.ok(key, `${page} doesn't load howto.js`);
    assert.ok(PAGES[key] && PAGES[key].length, `${page}: no lines for ${key}`);
  }
  assert.ok(PAGES.branches.length, "Branch coverage has no lines");
});
