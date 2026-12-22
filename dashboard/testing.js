// Helpers for the dashboard pages' node tests.
"use strict";

// A zip of stored (not compressed) files, like an artifact download.
function zipOf(files) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const n = Buffer.from(name), data = Buffer.from(text), local = Buffer.alloc(30), central = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(n.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, n, data);
    centrals.push(central, n);
    offset += local.length + n.length + data.length;
  }
  const dir = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  const all = Buffer.concat([...locals, dir, end]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.length);
}

// Waits until a page has drawn what it will: the elements' HTML stays the same for 60 ms, after at least one
// turn of the event loop. A fixed wait fails when the machine is busy and the page is still reading. The cap,
// 10 s, is for a page that never stops drawing; the test's own check then says what it shows.
async function settled(els, { quiet = 60, cap = 10e3 } = {}) {
  const now = () => Object.values(els).map(e => e && e.innerHTML).join("\u0000");
  const end = Date.now() + cap;
  let seen = null, since = Date.now();
  await new Promise(r => setTimeout(r, 0));
  while (Date.now() < end) {
    const h = now();
    if (h !== seen) { seen = h; since = Date.now(); }
    else if (Date.now() - since >= quiet) return;
    await new Promise(r => setTimeout(r, 10));
  }
}

module.exports = { zipOf, settled };
