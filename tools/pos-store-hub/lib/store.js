'use strict';
// The hub's data: one JSON file per thing, written atomically (temp file, fsync, rename). The hub
// holds only copies; the till's outbox stays the original of every sale.
const fs = require('node:fs');
const path = require('node:path');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function createStore(dir) {
  const copiesDir = path.join(dir, 'copies');
  fs.mkdirSync(copiesDir, { recursive: true });

  const read = (file, fallback = null) => {
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (err) {
      if (err.code === 'ENOENT') return fallback;
      throw new Error(`Store hub data file is unreadable: ${file} (${err.message})`);
    }
  };
  const write = (file, value) => {
    const temp = `${file}.${process.pid}.tmp`;
    const fd = fs.openSync(temp, 'w', 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(value));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, file);
  };
  const file = (name) => path.join(dir, `${name}.json`);
  const copyFile = (rid) => {
    if (!UUID.test(rid)) throw new Error('Invalid record id');
    return path.join(copiesDir, `${rid.toLowerCase()}.json`);
  };

  return {
    dir,
    get: (name, fallback) => read(file(name), fallback),
    put: (name, value) => write(file(name), value),
    remove: (name) => fs.rmSync(file(name), { force: true }),
    getCopy: (rid) => read(copyFile(rid)),
    putCopy: (rid, value) => write(copyFile(rid), value),
    removeCopy: (rid) => fs.rmSync(copyFile(rid), { force: true }),
    copies: () => fs.readdirSync(copiesDir).filter((f) => f.endsWith('.json')).map((f) => read(path.join(copiesDir, f))).filter(Boolean),
  };
}

module.exports = { createStore };
