// dashboard/summaries/examples.js: whether each keyring has an example, in each language. The keyrings,
// and where each language's examples are, are in ../examples/catalog.json, which says how a file name
// matches a keyring. This file lists the files in those folders on GitHub and matches them.
// On main the folders are read on each repository's default branch. For a PR, a folder in the PR's
// repository is read at the PR's head, and the keyrings the PR adds are the test server features it
// turns on: in the server's feature-config.json at the head and not at the PR's merge base.
// Load it after ../test-servers/loader.js and ../checks.js.
(() => {
"use strict";
const node = typeof module !== "undefined";
const C = node ? require("../checks.js") : window.Checks;
const CATALOG_URL = node ? null : new URL("../examples/catalog.json", document.currentScript.src).href;

// ---------- matching file names ----------
// A file name as the catalog compares it: no folder, no extension, no case, no punctuation, and no word
// "example", so RawAesKeyringExample.java and raw_aes_keyring_example.rs are both "rawaeskeyring".
const norm = name => String(name).split("/").pop().replace(/\.[^.]*$/, "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/examples?/g, "");
// Whether a catalog name matches a file, by its path in its folder (rel). A name with a / in it is the
// end of the path; any other name is a file name, which norm compares.
const matches = (name, rel) => name.includes("/") ? rel.toLowerCase().endsWith(name.toLowerCase()) : norm(name) === norm(rel);

// One library's keyrings, in the catalog's order: [{feature, name, files}].
function keyringsOf(catalog, lib) {
  const l = catalog.libraries[lib];
  return l ? l.keyrings.map(f => catalog.keyrings.find(k => k.feature === f)).filter(Boolean) : [];
}
// Where one language's examples of a library are: the catalog's place, with its id. null when none.
function placeOf(catalog, lib, lang) {
  const id = catalog.libraries[lib] && catalog.libraries[lib].languages[lang];
  return id && catalog.places[id] ? { id, ...catalog.places[id] } : null;
}
// The example files of one keyring in a place, best first. files is every file in the place's folders,
// by its path in the repository. A file in a folder under not counts only when a name with a / names it.
// The best file is in the first folder, then the fewest folders down, then by name.
function examplesOf(place, keyring, files) {
  const names = [...keyring.files, ...((place.files || {})[keyring.feature] || [])];
  const out = [];
  place.folders.forEach((dir, at) => {
    for (const path of files) {
      if (!path.startsWith(dir + "/")) continue;
      const rel = path.slice(dir.length + 1);
      const skipped = (place.not || []).some(n => rel.startsWith(n));
      if (names.some(n => matches(n, rel) && (!skipped || n.includes("/")))) out.push({ path, at, depth: rel.split("/").length });
    }
  });
  return out.sort((a, b) => a.at - b.at || a.depth - b.depth || a.path.localeCompare(b.path)).map(x => x.path);
}
// The features one server turns on in a PR: in its feature-config.json at the head and not at the base.
// head and base are the files' text; base is null when the server is new in the PR.
function addedOf(head, base) {
  const on = text => (text ? JSON.parse(text).supportedFeatures : null) || [];
  const was = new Set(on(base));
  return on(head).filter(f => !was.has(f));
}

// ---------- reading GitHub ----------
const once = new Map();
const memo = (key, fn) => once.get(key) || once.set(key, fn()).get(key);
const catalog = () => memo("catalog", async () => {
  if (node) return JSON.parse(require("fs").readFileSync(require("path").join(__dirname, "../examples/catalog.json"), "utf8"));
  const res = await fetch(CATALOG_URL, { cache: "no-cache" });
  if (!res.ok) throw new Error(`couldn't read the catalog: ${res.status}`);
  return res.json();
});
// Every file under one folder of a repository at ref, by its path in the repository. A folder that
// isn't there has none.
const filesIn = (repo, ref, dir) => memo(`tree:${repo}@${ref}:${dir}`, async () => {
  try {
    const got = await ghJson(`repos/${repo}/git/trees/${encodeURIComponent(`${ref}:${dir}`)}?recursive=1`);
    return got.tree.filter(t => t.type === "blob").map(t => `${dir}/${t.path}`);
  } catch (e) {
    if (C.notFound(e)) return [];
    throw e;
  }
});
// The commit a PR's head is compared with: where its branch left its base.
const mergeBase = p => memo(`base:${p.repo}#${p.n}`, async () => {
  try { return (await ghJson(`repos/${p.repo}/compare/${p.pr.base.sha}...${p.pr.head.sha}`)).merge_base_commit.sha; }
  catch { return p.pr.base.sha; }
});
const rawOrNull = (repo, path, ref) => ghRaw(repo, path, ref).catch(e => { if (C.notFound(e)) return null; throw e; });
// The test servers of a product, from commons server-config.json: on main, or at a commons PR's head.
const serversOf = (product, prs) => {
  const commons = prs.find(p => p.repo === C.COMMONS_REPO);
  const ref = commons ? commons.pr.head.sha : "main";
  return memo(`servers:${product}@${ref}`, async () => JSON.parse(await ghRaw(C.COMMONS_REPO, `${product}/test-server/config/server-config.json`, ref)).entries);
};
const slug = url => String(url).match(/github\.com[:/](.+?)(?:\.git)?$/)[1];

// data for one library and PR box value:
//   lib, source   what was asked for
//   state         "load", "done", "na" (the catalog has no keyrings of this library) or "err"
//   error         why state is "err"
//   keyrings      the library's keyrings, from the catalog
//   cols          per language: {lang, place, repo, ref, files, found, added, error}
//                   ref     what the folders were read at: a PR's head, or the default branch
//                   found   feature -> the example files, best first; null until the folders are read
//                   added   the features the PR turns on in this language's test server; null on main
//                           and until read, [] when the PR turns none on
const loads = new Map();
function load(lib, source = "", onUpdate = () => {}) {
  const key = lib + "|" + source;
  if (!loads.has(key)) {
    const data = { lib, source, state: "load", error: null, keyrings: [], cols: {} };
    const listeners = new Set();
    const tell = () => listeners.forEach(fn => fn(data));
    const promise = read(data, tell).then(() => { tell(); return data; }, e => {
      Object.assign(data, { state: "err", error: e.message || String(e) });
      loads.delete(key);
      tell();
      return data;
    });
    loads.set(key, { promise, listeners });
  }
  const entry = loads.get(key);
  entry.listeners.add(onUpdate);
  return entry.promise;
}

async function read(data, tell) {
  const cat = await catalog();
  const lib = cat.libraries[data.lib];
  if (!lib) return Object.assign(data, { state: "na" });
  data.keyrings = keyringsOf(cat, data.lib);
  const prs = data.source ? await C.prsFor(data.source) : [];
  const langs = Object.keys(lib.languages);
  for (const lang of langs) {
    const place = placeOf(cat, data.lib, lang);
    data.cols[lang] = { lang, place, repo: place.repo, ref: null, files: null, found: null, added: data.source ? null : undefined, error: null };
  }
  tell();
  const keyringSet = new Set(lib.keyrings);
  const examples = langs.map(async lang => {
    const col = data.cols[lang];
    try {
      const pr = prs.find(p => p.repo === col.repo);
      col.ref = pr ? pr.pr.head.sha : await C.defaultBranch(col.repo);
      col.files = (await Promise.all(col.place.folders.map(dir => filesIn(col.repo, col.ref, dir)))).flat();
      col.found = Object.fromEntries(data.keyrings.map(k => [k.feature, examplesOf(col.place, k, col.files)]));
    } catch (e) { col.error = e.message || String(e); }
    tell();
  });
  const added = !data.source ? [] : [(async () => {
    const servers = await serversOf(lib.product, prs);
    await Promise.all(langs.map(async lang => {
      const col = data.cols[lang];
      try {
        const s = servers.find(e => e.language === lang);
        const pr = s && prs.find(p => p.repo === slug(s.serverLocation.url));
        if (!pr) { col.added = []; return; }
        const path = `${s.configPath}/feature-config.json`;
        const [head, base] = await Promise.all([rawOrNull(pr.repo, path, pr.pr.head.sha), mergeBase(pr).then(sha => rawOrNull(pr.repo, path, sha))]);
        col.added = addedOf(head, base).filter(f => keyringSet.has(f));
        col.config = { repo: pr.repo, sha: pr.pr.head.sha, path };
      } catch (e) { col.error = e.message || String(e); }
      tell();
    }));
  })()];
  await Promise.all([...examples, ...added]);
  data.state = "done";
}

// ---------- cells ----------
const nameOf = (data, feature) => (data.keyrings.find(k => k.feature === feature) || { name: feature }).name;
// The Examples cell of one language on All checks. On main: how many of the keyrings have an example.
// On a PR: ✓ when every keyring the PR adds has one, ✗ when one has none, and – when it adds none.
function cells(data, lang) {
  if (!data || !C.implementationOf(data.lib, lang)) return { examples: { state: "empty" } };
  if (data.state === "na") return { examples: { state: "na", text: "", title: "no keyrings of this library in the catalog" } };
  if (data.error) return { examples: { state: "err", text: "couldn't read", title: data.error, error: data.error } };
  const col = data.cols && data.cols[lang];
  if (!col) return { examples: { state: data.state === "load" ? "load" : "na", text: "" } };
  if (col.error) return { examples: { state: "err", text: "couldn't read", title: col.error, error: col.error } };
  if (!col.found || col.added === null) return { examples: { state: "load", text: "" } };
  const missing = data.keyrings.filter(k => !col.found[k.feature].length);
  if (!data.source) {
    const n = data.keyrings.length - missing.length, of = data.keyrings.length;
    // facts.share puts "2 of 15" on the same severity scale as a share like "13%".
    return { examples: C.valued({ state: n === of ? "pass" : n ? "part" : "zero", f: of ? n / of : 0, text: `${C.fmt(n)} of ${C.fmt(of)}`, facts: { share: { n, of } },
      title: `${C.fmt(n)} of ${C.fmt(of)} keyrings have an example in ${lang}` + (missing.length ? `\nNo example: ${missing.map(k => k.name).join(", ")}` : "") }, n, `of ${C.fmt(of)}`) };
  }
  if (!col.added.length) return { examples: { state: "zero", text: "–", title: "This PR adds no keyring" } };
  const none = col.added.filter(f => !col.found[f].length);
  if (none.length) return { examples: { state: "fail", text: "✗", title: `This PR adds ${none.map(f => `the ${nameOf(data, f)}`).join(", ")} with no example` } };
  return { examples: { state: "pass", text: "✓", title: `This PR adds ${col.added.map(f => `the ${nameOf(data, f)}`).join(", ")}, and its example` } };
}

const summary = { load, cells, norm, matches, keyringsOf, placeOf, examplesOf, addedOf, catalog };
if (node) module.exports = summary;
else C.summaries.examples = summary;
})();
