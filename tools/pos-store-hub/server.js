#!/usr/bin/env node
'use strict';
// BillBull Store Hub. See README.md.
const path = require('node:path');
const os = require('node:os');
const { createStore } = require('./lib/store');
const { createHub } = require('./lib/hub');
const { createApi } = require('./lib/api');
const { createCloud, checkCloudUrl } = require('./lib/cloud');
const { selfSigned } = require('./lib/cert');
const { newKeyPair } = require('./lib/crypto');

const DEFAULT_PORT = 19780;
const SYNC_MS = Number(process.env.BILLBULL_HUB_SYNC_MS) || 20000;

function parseArgs(argv) {
  const options = {};
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) options[argv[i].slice(2)] = argv[++i];
    else rest.push(argv[i]);
  }
  return { command: rest[0] || 'run', options };
}

const dataDir = (options) => path.resolve(options.data || process.env.BILLBULL_HUB_DATA
  || path.join(process.env.ProgramData || os.homedir(), 'BillBullStoreHub'));

/** Creates the hub's keys and certificate once; never replaces existing ones. */
function init(store, name) {
  let identity = store.get('identity');
  if (!identity) {
    const keys = newKeyPair();
    const tls = selfSigned();
    identity = {
      name: name || os.hostname(), privateKey: keys.privatePem, publicKeySpki: keys.spki,
      tlsKey: tls.key, tlsCert: tls.cert, tlsFingerprint: tls.fingerprint256,
      cloudUrl: null, hubId: null, branchId: null, tenant: null,
    };
    store.put('identity', identity);
  }
  return identity;
}

function main(argv) {
  const { command, options } = parseArgs(argv);
  const store = createStore(dataDir(options));
  const hub = createHub({ store });

  if (command === 'init') {
    const identity = init(store, options.name);
    console.log(`Data folder: ${store.dir}\nHub name:    ${identity.name}\nPublic key (enrol this in BillBull Retail):\n${identity.publicKeySpki}`);
    return;
  }
  if (command === 'enroll') {
    const identity = hub.identity();
    for (const key of ['cloud', 'hub-id', 'branch', 'tenant']) if (!options[key]) throw new Error(`--${key} is required`);
    const branchId = Number(options.branch);
    if (!Number.isInteger(branchId)) throw new Error('--branch must be a number');
    store.put('identity', { ...identity, cloudUrl: checkCloudUrl(options.cloud), hubId: options['hub-id'], branchId, tenant: options.tenant });
    console.log('Enrolled.');
    return;
  }
  if (command === 'pair-code') {
    console.log(`Pairing code (valid 10 minutes, one till): ${hub.createPairingCode()}`);
    return;
  }
  if (command === 'status') {
    const { name, cloudUrl, hubId, branchId } = hub.identity();
    console.log(JSON.stringify({ name, cloudUrl, hubId, branchId, ...hub.summary() }, null, 2));
    return;
  }
  if (command !== 'run') throw new Error(`Unknown command "${command}". Use init, enroll, pair-code, status or run.`);

  const identity = init(store, options.name);
  const port = Number(options.port || DEFAULT_PORT);
  const log = (line) => console.log(`${new Date().toISOString()} ${line}`);
  const server = createApi({ hub, tls: { key: identity.tlsKey, cert: identity.tlsCert }, log });
  server.listen(port, options.host || '0.0.0.0', () => log(`store hub listening on port ${port}, data ${store.dir}`));

  const cloud = createCloud({ hub, snapshotEveryMs: Number(process.env.BILLBULL_HUB_SNAPSHOT_MS) || undefined });
  let running = false;
  let lastError = '';
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const { deposited } = await cloud.sync();
      if (deposited) log(`deposited ${deposited} sale copies`);
      if (lastError) log('cloud reachable again');
      lastError = '';
    } catch (err) {
      const message = err.cause?.code || err.message;
      if (message !== lastError) log(`cloud sync failed: ${message}`);
      lastError = message;
    } finally {
      running = false;
    }
  };
  setInterval(tick, SYNC_MS);
  void tick();
}

if (require.main === module) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

module.exports = { init, parseArgs };
