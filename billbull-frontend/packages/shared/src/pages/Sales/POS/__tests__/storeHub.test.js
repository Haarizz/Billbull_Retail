// The till against the REAL hub logic (tools/pos-store-hub) through a fake desktop bridge, with
// real WebCrypto signatures and fake-indexeddb: pairing, claims, copies, shared catalogue.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { webcrypto } from 'node:crypto';
import { generateSigningKey, sha256Hex, toBase64Url } from '../offline/offlineCrypto';
import { getAllOutbox, putMeta, __resetOfflineDbForTests } from '../offline/offlineDb';
import { loadCatalogIndex, clearCatalogIndex } from '../offline/offlineCatalog';
import { __resetOfflineRuntimeForTests, __setStateForTests } from '../offline/offlineRuntime';
import { commitOfflineSale } from '../offline/offlineSale';
import {
  catalogFromHub, claimStock, configureStoreHub, copyPendingSales, getHubStatus, pairStoreHub, shareCatalog,
  __resetStoreHubForTests,
} from '../offline/storeHub';

if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });

const require = createRequire(import.meta.url);
const hubDir = resolve(process.cwd(), '../tools/pos-store-hub');
const { createStore } = require(join(hubDir, 'lib/store.js'));
const { createHub, Refusal } = require(join(hubDir, 'lib/hub.js'));
const { init } = require(join(hubDir, 'server.js'));

const CATALOG = {
  version: 'v1', generatedAt: new Date().toISOString(), branchId: 1,
  tax: { taxEnabled: true, taxInclusive: true, branchDefaultVatRate: 5 },
  products: [{ id: 2, code: 'A1', name: 'Switch', barcodes: [], retailPrice: 100, taxRate: 5, salesTax: 5, unitName: 'PCS' }],
  salespersons: { required: false, lookups: [] },
};
const payload = {
  customerCode: 'WALK-IN', priceLevelId: null, taxInclusive: true, billDiscountAmount: 0,
  paymentAllocations: [{ type: 'CASH', amount: 100 }],
  items: [{ itemCode: 'A1', itemName: 'Switch', quantity: 1, unit: 'PCS', price: 100, discount: 0, taxRate: 5 }],
};

let hub;
let store;
let online;
let device;
let serverKeys;

/** What the desktop app does, minus TLS: hand the request to the hub's own handlers. */
function fakeBridge() {
  return async ({ method, path, body = '', headers = {} }) => {
    if (!online) return { error: 'HUB_TIMEOUT' };
    const ok = (value) => ({ status: 200, body: JSON.stringify(value), fingerprint: hub.identity().tlsFingerprint });
    try {
      if (path === '/health') return ok({ ok: true });
      const json = body ? JSON.parse(body) : {};
      if (path === '/pair') return ok(hub.pair(json));
      const till = hub.authenticate(method, path, headers, Buffer.from(body));
      const routes = {
        'POST /claims': () => hub.claim(till, json), 'POST /claims/release': () => hub.release(till, json),
        'POST /sales': () => hub.addCopy(till, json), 'PUT /catalog': () => hub.putCatalog(till, json),
        'GET /catalog': () => hub.getCatalog(), 'GET /status': () => hub.summary(),
      };
      return ok(routes[`${method} ${path}`]());
    } catch (err) {
      if (!(err instanceof Refusal)) throw err;
      return { status: err.status, body: JSON.stringify({ code: err.code, message: err.message }) };
    }
  };
}

async function serverSigned(catalog, over = {}) {
  const text = JSON.stringify(catalog);
  const part = (o) => toBase64Url(new TextEncoder().encode(JSON.stringify(o)));
  const input = `${part({ alg: 'ES256' })}.${part({ typ: 'bb.pos.offline.catalog', ten: 't', br: 1, sha256: await sha256Hex(new TextEncoder().encode(text)), iat: Math.floor(Date.now() / 1000), ...over })}`;
  const sig = await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, serverKeys.privateKey, new TextEncoder().encode(input));
  return { payload: text, jws: `${input}.${toBase64Url(new Uint8Array(sig))}` };
}

async function setUpTill() {
  const pair = await generateSigningKey();
  serverKeys = await generateSigningKey();
  device = { keyId: 'kid-1', terminalId: 'T1', spki: pair.spki, tenant: 't', serverKey: { spki: serverKeys.spki } };
  const now = Math.floor(Date.now() / 1000);
  const claims = { lid: 'l', ten: 't', br: 1, term: 'T1', sid: 5, kid: 'kid-1', op: 'admin', bd: '2026-11-29', iat: now - 60, exp: now + 3600, maxSales: 50, maxValue: 500000, seqStart: 1, seqEnd: 51 };
  const counter = { leaseId: 'l', nextSeq: 1, count: 0, valueMinor: 0, chainHead: 'GENESIS' };
  await putMeta('counter', counter);
  __setStateForTests({ installed: true, connectivity: 'offline', device, lease: { leaseId: 'l', claims, serverOffsetMs: 0, verified: true }, counter, storage: { ready: true } }, pair.privateKey);
  configureStoreHub({ getKey: () => pair.privateKey, getDevice: () => device });
  loadCatalogIndex(CATALOG);
}

describe('store hub from the till', () => {
  beforeEach(async () => {
    __resetOfflineRuntimeForTests();
    __resetOfflineDbForTests();
    __resetStoreHubForTests();
    clearCatalogIndex();
    store = createStore(mkdtempSync(join(tmpdir(), 'hub-')));
    const identity = init(store, 'Shop hub');
    store.put('identity', { ...identity, branchId: 1, tenant: 't' });
    hub = createHub({ store });
    online = true;
    window.billbullDesktop = { hubRequest: fakeBridge() };
    await setUpTill();
  });
  afterEach(() => { delete window.billbullDesktop; });

  const pairNow = () => pairStoreHub('192.168.1.10', hub.createPairingCode().toLowerCase());

  it('pairs only with the right code', async () => {
    hub.createPairingCode();
    await expect(pairStoreHub('192.168.1.10', 'WRONG')).rejects.toThrow(/code is wrong/);
    await pairNow();
    expect(getHubStatus()).toMatchObject({ paired: true, name: 'Shop hub', url: 'https://192.168.1.10:19780' });
  });

  it('copies a committed sale, byte-identical', async () => {
    await pairNow();
    const { record } = await commitOfflineSale({ payload });
    await copyPendingSales();
    await copyPendingSales();
    expect(store.copies().map((c) => c.record)).toEqual([record]);
    expect((await getAllOutbox())[0].hubCopiedAt).toBeTruthy();
    expect(getHubStatus().uncopied).toBe(0);
  });

  it('sends its pending sales again to a replacement hub', async () => {
    await pairNow();
    await commitOfflineSale({ payload });
    await copyPendingSales();
    store = createStore(mkdtempSync(join(tmpdir(), 'hub-')));
    const identity = init(store, 'New hub');
    store.put('identity', { ...identity, branchId: 1, tenant: 't' });
    hub = createHub({ store });
    await pairNow();
    await copyPendingSales();
    expect(store.copies()).toHaveLength(1);
  });

  it('refuses the sale the shop no longer has when stock checking is on', async () => {
    await pairNow();
    hub.applySnapshot({ generatedAt: 'now', stock: { A1: 1 }, stockCheckRequired: true });
    await commitOfflineSale({ payload });
    await copyPendingSales();
    await expect(commitOfflineSale({ payload })).rejects.toThrow('Store hub: only 0 of Switch left in the shop.');
    expect(await getAllOutbox()).toHaveLength(1);
  });

  it('sells on and copies later when the hub is down', async () => {
    await pairNow();
    hub.applySnapshot({ generatedAt: 'now', stock: { A1: 0 }, stockCheckRequired: true });
    online = false;
    await commitOfflineSale({ payload });
    await copyPendingSales();
    expect(getHubStatus()).toMatchObject({ reachable: false, uncopied: 1 });
    online = true;
    await copyPendingSales();
    expect(store.copies()).toHaveLength(1);
    expect(getHubStatus()).toMatchObject({ reachable: true, uncopied: 0 });
  });

  it('does nothing in a browser till', async () => {
    delete window.billbullDesktop;
    expect(await claimStock('c', [{ code: 'A1', qty: 1 }])).toBeNull();
    await expect(pairStoreHub('x', 'y')).rejects.toThrow(/desktop app/);
  });

  it('takes a catalogue from the hub only if the server signed it for this branch and it is fresh', async () => {
    await pairNow();
    await shareCatalog(await serverSigned(CATALOG));
    expect((await catalogFromHub(1)).products).toHaveLength(1);

    const altered = await serverSigned(CATALOG);
    await shareCatalog({ ...altered, payload: altered.payload.replace('"retailPrice":100', '"retailPrice":1') });
    expect(await catalogFromHub(1)).toBeNull();

    await shareCatalog(await serverSigned(CATALOG, { br: 2 }));
    expect(await catalogFromHub(1)).toBeNull();

    await shareCatalog(await serverSigned(CATALOG, { iat: Math.floor(Date.now() / 1000) - 3600 }));
    expect(await catalogFromHub(1)).toBeNull();
  });
});
