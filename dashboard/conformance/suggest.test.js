// Run with: node --test dashboard/conformance/suggest.test.js
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const S = require("./suggest.js");

const CONFIG = [
  "[smithy]",
  'version = "1.74.1"',
  "",
  "[[deviation]]",
  'id = "*_type:keyStore#KeyStoreConfig$*Client*"',
  'reason = "AWS SDK clients are already cheap to clone and share; no extra handle."',
  'what_differs = "The model wraps the AWS clients in a shared handle."',
  'justification = "AWS SDK clients are already cheap to clone and share."',
  'later = "breaking"',
  "[[deviation]]",
  'id = "doc_missing:*"',
  "reason = '''",
  "Our doc wording is kept;",
  "the model's has typos.'''",
  'justification = "Ours are clearer."',
  "[[rename]]",
  'shape = "ns#Op"',
  'reason = "r"',
  "[[deviation]]",
  'id = "doc_missing:keyStore#Foo"',
  'reason = "overlaps the glob above"',
  "",
].join("\n");
const cfg = S.parseConfig(CONFIG);

test("a finding's entry is the one deviation whose id glob matches it, as conform.py picks it", () => {
  assert.ok(S.fnmatch("setter_type:keyStore#KeyStoreConfig$ddbClient", "*_type:keyStore#KeyStoreConfig$*Client*"));
  assert.ok(!S.fnmatch("setter_type:keyStore#KeyStoreConfig$ddb", "*_type:keyStore#KeyStoreConfig$*Client*"));
  assert.ok(S.fnmatch("a?c", "a[?]c") && !S.fnmatch("abc", "a[?]c"));
  assert.ok(S.fnmatch("abc", "a[!x]c") && !S.fnmatch("axc", "a[!x]c"));
  assert.ok(S.fnmatch("a[c", "a[c"));
  // Case matters, as in fnmatchcase.
  assert.ok(!S.fnmatch("DOC_missing:x", "doc_missing:*"));
  const e = S.entryFor(cfg, { id: "getter_type:keyStore#KeyStoreConfig$kmsClient" });
  assert.strictEqual(e.start, 3);
  assert.strictEqual(e.fields.reason.value, "AWS SDK clients are already cheap to clone and share; no extra handle.");
  // Two entries match: the finding is open, and no entry explains it.
  assert.strictEqual(S.entryFor(cfg, { id: "doc_missing:keyStore#Foo" }), null);
  assert.strictEqual(S.hitsFor(cfg, "doc_missing:keyStore#Foo").length, 2);
  // An entry named by the finding wins over the glob order.
  assert.strictEqual(S.entryFor(cfg, { id: "doc_missing:keyStore#Foo", deviation: "doc_missing:keyStore#Foo" }).start, 18);
  // A rename's reason is not a deviation's.
  assert.strictEqual(S.entryFor(cfg, { id: "ns#Op" }), null);
});

test("a reason's lines: one line, or a triple-quoted value over several", () => {
  const one = cfg.entries[0].fields.reason;
  assert.deepStrictEqual([one.start, one.end, one.prefix, one.suffix], [5, 5, "reason = ", ""]);
  const many = cfg.entries[1].fields.reason;
  assert.deepStrictEqual([many.start, many.end], [11, 13]);
  assert.strictEqual(many.value, "Our doc wording is kept;\nthe model's has typos.");
  assert.strictEqual(cfg.entries[1].end, 14);
  const plan = S.rewordPlan(cfg, cfg.entries[1], "Ours read better.", new Set([12, 13, 14]));
  assert.deepStrictEqual(plan.old, ["reason = '''", "Our doc wording is kept;", "the model's has typos.'''"]);
  assert.deepStrictEqual(plan.new, ['reason = "Ours read better."']);
  assert.deepStrictEqual([plan.start, plan.end, plan.kind], [12, 14, "suggestion"]);
});

test("typed text is a TOML basic string that can't end the string or add a key", () => {
  assert.strictEqual(S.tomlString('  say "hi" \\ there\nreason = "x"\tok  '), '"say \\"hi\\" \\\\ there reason = \\"x\\" ok"');
  const text = 'a"\nid = "*"\\';
  const parsed = S.parseConfig(`[[deviation]]\nreason = ${S.tomlString(text)}\n`);
  assert.deepStrictEqual(Object.keys(parsed.entries[0].fields), ["reason"]);
  assert.strictEqual(parsed.entries[0].fields.reason.value, 'a" id = "*"\\');
});

test("a justification that says the start of the reason doesn't show, and a reworded reason drops it", () => {
  assert.ok(S.sameStart("AWS SDK clients are already cheap to clone and share; no extra handle.", "aws sdk clients are  already cheap to clone and share."));
  assert.ok(!S.sameStart("Takes the SDK client", "Callers already hold one."));
  assert.strictEqual(S.justificationOf("Takes the SDK client.", "Takes the SDK client"), "");
  assert.strictEqual(S.justificationOf("Takes the SDK client", "Callers already hold one."), "Callers already hold one.");
  const plan = S.rewordPlan(cfg, cfg.entries[0], "The AWS SDK client is passed as is.", new Set());
  // The suggestion spans the reason line to the justification line and keeps what_differs.
  assert.deepStrictEqual([plan.start, plan.end, plan.kind], [6, 8, "comment"]);
  assert.deepStrictEqual(plan.new, ['reason = "The AWS SDK client is passed as is."', 'what_differs = "The model wraps the AWS clients in a shared handle."']);
  assert.strictEqual(plan.old.length, 3);
  // A justification that says something else stays.
  const other = S.parseConfig('[[deviation]]\nid = "x"\nreason = "a"\njustification = "b"\n');
  assert.deepStrictEqual(S.rewordPlan(other, other.entries[0], "c", new Set([3])).new, ['reason = "c"']);
});

test("a suggestion needs every line it replaces in the PR's diff, on its new side", () => {
  const lines = S.diffLines("@@ -837,6 +837,13 @@ x\n later = \"breaking\"\n-old\n+id = \"*\"\n+reason = \"r\"\n context\n\\ No newline at end of file");
  assert.deepStrictEqual([...lines], [837, 838, 839, 840]);
  assert.strictEqual(S.rewordPlan(cfg, cfg.entries[0], "x", new Set([6, 7, 8])).kind, "suggestion");
  assert.strictEqual(S.rewordPlan(cfg, cfg.entries[0], "x", new Set([6, 8])).kind, "comment");
});

const pr = { repo: "aws/aws-crypto-tools-rust", n: 210, sha: "abc" };

test("a suggestion is a review comment on the lines at the PR's head, with only the suggestion block", () => {
  const multi = S.requestFor(pr, S.rewordPlan(cfg, cfg.entries[0], "New reason.", new Set([6, 7, 8])));
  assert.deepStrictEqual(multi, { path: "repos/aws/aws-crypto-tools-rust/pulls/210/comments", body: {
    body: '```suggestion\nreason = "New reason."\nwhat_differs = "The model wraps the AWS clients in a shared handle."\n```',
    commit_id: "abc", path: "scripts/smithy-conformance/config.toml", line: 8, side: "RIGHT", start_line: 6, start_side: "RIGHT" } });
  const one = S.parseConfig('[[deviation]]\nid = "x"\nreason = "a"\n');
  const single = S.requestFor(pr, S.rewordPlan(one, one.entries[0], "use `x`", new Set([3])));
  assert.deepStrictEqual(single.body, { body: '```suggestion\nreason = "use `x`"\n```', commit_id: "abc",
    path: "scripts/smithy-conformance/config.toml", line: 3, side: "RIGHT" });
  // Backticks typed in the reason can't end the block.
  assert.match(S.requestFor(pr, S.rewordPlan(one, one.entries[0], "a ``` b", new Set([3]))).body.body, /^````suggestion\n.*\n````$/s);
});

test("lines outside the diff get a comment on the PR with the change as before and after", () => {
  const req = S.requestFor(pr, S.rewordPlan(cfg, cfg.entries[0], "New reason.", new Set()));
  assert.strictEqual(req.path, "repos/aws/aws-crypto-tools-rust/issues/210/comments");
  assert.strictEqual(req.body.body, "Reword this reason in [`config.toml` lines 6–8](https://github.com/aws/aws-crypto-tools-rust/blob/abc/scripts/smithy-conformance/config.toml#L6-L8):\n"
    + "```toml\n# before:\n" + 'reason = "AWS SDK clients are already cheap to clone and share; no extra handle."\n'
    + 'what_differs = "The model wraps the AWS clients in a shared handle."\njustification = "AWS SDK clients are already cheap to clone and share."\n'
    + '# after:\nreason = "New reason."\nwhat_differs = "The model wraps the AWS clients in a shared handle."\n```');
  const one = S.parseConfig('[[deviation]]\nid = "x"\nreason = "a"\n');
  assert.match(S.requestFor(pr, S.rewordPlan(one, one.entries[0], "b", new Set())).body.body, /^Reword this reason in \[`config.toml` line 3\]\(.*#L3\):\n/);
});

test("a new entry goes after the last line of an entry the diff shows, else in a comment", () => {
  // Lines 9 (later, the end of the first deviation) and 18 (the end of the rename) are in the diff.
  const plan = S.addPlan(cfg, "member_type:ns#A$b*", 'Says "why".', new Set([9, 18]));
  assert.deepStrictEqual(plan, { kind: "suggestion", add: true, start: 9, end: 9, old: ['later = "breaking"'],
    new: ['later = "breaking"', "", "[[deviation]]", 'id = "member_type:ns#A$b[*]"', 'reason = "Says \\"why\\"."'] });
  // With no deviation's end in the diff, any entry's end will do.
  assert.strictEqual(S.addPlan(cfg, "x", "y", new Set([18])).start, 18);
  assert.deepStrictEqual(S.requestFor(pr, plan).body, { body: '```suggestion\nlater = "breaking"\n\n[[deviation]]\nid = "member_type:ns#A$b[*]"\nreason = "Says \\"why\\"."\n```',
    commit_id: "abc", path: "scripts/smithy-conformance/config.toml", line: 9, side: "RIGHT" });
  // The escaped id matches only the finding's own id.
  assert.ok(S.fnmatch("member_type:ns#A$b*", S.escapeGlob("member_type:ns#A$b*")));
  assert.ok(!S.fnmatch("member_type:ns#A$bc", S.escapeGlob("member_type:ns#A$b*")));
  const none = S.addPlan(cfg, "x", "y", new Set([2, 6]));
  assert.strictEqual(none.kind, "comment");
  assert.deepStrictEqual(S.requestFor(pr, none), { path: "repos/aws/aws-crypto-tools-rust/issues/210/comments", body: {
    body: 'Add this to [`config.toml`](https://github.com/aws/aws-crypto-tools-rust/blob/abc/scripts/smithy-conformance/config.toml):\n```toml\n[[deviation]]\nid = "x"\nreason = "y"\n```' } });
});

test("each refusal from GitHub says what to do", () => {
  assert.strictEqual(S.errorWords(403, "aws/aws-crypto-tools-rust", 210),
    "Your GitHub token can't comment on aws/aws-crypto-tools-rust. Add a token that can write pull requests on the Settings page.");
  assert.strictEqual(S.errorWords(404, "aws/aws-crypto-tools-rust", 210),
    "GitHub can't find aws/aws-crypto-tools-rust#210 for your token. Add a token that can write pull requests on the Settings page.");
  assert.strictEqual(S.errorWords(422, "aws/aws-crypto-tools-rust", 210),
    "GitHub can't comment on those lines at this commit. Reload the page: the PR may have new commits.");
  assert.strictEqual(S.errorWords(0, "r", 1), "Couldn't reach GitHub.");
});

test("Post sends one POST per drafted entry, and shows the link or why GitHub refused", async () => {
  const sent = [], realFetch = global.fetch;
  let status = 201;
  global.token = () => "secret";
  global.fetch = async (url, opts) => {
    sent.push({ url, method: opts.method, auth: opts.headers.Authorization, body: JSON.parse(opts.body) });
    return { ok: status < 300, status, json: async () => (status < 300 ? { html_url: "https://github.com/c/1" } : { message: "no" }) };
  };
  try {
    const ui = S._ui, key = "aws/aws-crypto-tools-rust|3";
    const p = { ...pr, cfg, inDiff: new Set([6, 7, 8]) };
    ui.known.set(key, { pr: p, entry: cfg.entries[0], original: cfg.entries[0].fields.reason.value });
    ui.drafts.set(key, "New reason.");
    ui.active = { at: "side|mpl|x", keys: [key] };
    await S._submit();
    assert.deepStrictEqual(sent, [{ url: "https://api.github.com/repos/aws/aws-crypto-tools-rust/pulls/210/comments", method: "POST", auth: "Bearer secret",
      body: S.requestFor(p, S.rewordPlan(cfg, cfg.entries[0], "New reason.", p.inDiff)).body }]);
    assert.strictEqual(ui.posted.get(key), "https://github.com/c/1");
    // Posted already: a second click sends nothing.
    await S._submit();
    assert.strictEqual(sent.length, 1);
    ui.posted.clear();
    status = 403;
    await S._submit();
    assert.strictEqual(sent.length, 2);
    assert.match(ui.errors.get(key), /^Your GitHub token can't comment on aws\/aws-crypto-tools-rust\./);
    // The draft stays, to post again.
    assert.strictEqual(ui.drafts.get(key), "New reason.");
  } finally {
    global.fetch = realFetch;
    delete global.token;
    S.setSource("", null);
  }
});

test("on main nothing is editable: the reason is the page's own markup", () => {
  S.setSource("", null);
  const f = { id: "getter_type:keyStore#KeyStoreConfig$kmsClient", status: "accepted" };
  assert.strictEqual(S.reasonHtml({ repo: "aws/aws-crypto-tools-rust", findings: [f], at: "a", html: "<b>r</b>" }), "<b>r</b>");
  assert.strictEqual(S.previewHtml("a", "aws/aws-crypto-tools-rust"), "");
  assert.strictEqual(S.docButtonHtml("aws/aws-crypto-tools-rust", { id: "x", status: "open" }, "a"), "");
});
