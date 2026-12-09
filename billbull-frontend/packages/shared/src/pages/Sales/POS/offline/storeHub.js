/**
 * The till's side of the optional Store Hub (desktop till only; see docs/standalone-pos/STORE_HUB.md).
 *
 * The hub keeps a second copy of this till's pending sales, counts the shop's stock and passes the
 * catalogue around. It is never needed: a sale exists once this till has saved it, and when the hub
 * does not answer the till sells exactly as it does without one.
 *
 * Requests are signed with the till's offline key and carried by the desktop app, which pins the
 * hub's certificate (window.billbullDesktop.hubRequest). A browser till has no bridge, so no hub.
 */
import { sha256Hex, toBase64Url, verifyLeaseJws } from './offlineCrypto';
import { deleteMeta, getAllOutbox, getMeta, putMeta, updateOutboxSync } from './offlineDb';

const META_KEY = 'hub';
const CLAIM_TIMEOUT_MS = 1500;
const CALL_TIMEOUT_MS = 5000;
const CATALOG_TIMEOUT_MS = 15000;
const CATALOG_MAX_AGE_S = 30 * 60;

let context = { getKey: () => null, getDevice: () => null, onChange: () => {} };
let config = null; // { url, fingerprint, name, branchId, kid }
const status = { supported: false, paired: false, name: null, url: null, reachable: null, error: null, uncopied: 0, warning: null };

const bridge = () => (typeof window !== 'undefined' ? window.billbullDesktop?.hubRequest : null) || null;
const publish = (patch) => { Object.assign(status, patch); context.onChange(); };
export const getHubStatus = () => ({ ...status, supported: !!bridge() });

export function configureStoreHub(next) {
  context = { ...context, ...next };
}

export async function loadStoreHub() {
  config = await getMeta(META_KEY);
  publish({ paired: !!config, name: config?.name || null, url: config?.url || null });
  await countUncopied();
}

/** Paired, and for the key the till signs with now (a re-enrolled till must pair again). */
const usable = () => !!bridge() && !!config && !!context.getKey() && context.getDevice()?.keyId === config.kid;

const encoder = new TextEncoder();
const signText = async (text) => toBase64Url(new Uint8Array(await globalThis.crypto.subtle.sign(
  { name: 'ECDSA', hash: 'SHA-256' }, context.getKey(), encoder.encode(text))));

async function hmac(code, text) {
  const key = await globalThis.crypto.subtle.importKey('raw', encoder.encode(code), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toBase64Url(new Uint8Array(await globalThis.crypto.subtle.sign('HMAC', key, encoder.encode(text))));
}

export class HubRefused extends Error {
  constructor(status_, code, message) {
    super(message || code);
    this.status = status_;
    this.code = code;
  }
}

const parse = (text) => { try { return JSON.parse(text); } catch { return {}; } };

/** A signed call. Throws HubRefused for the hub's answer, Error when it cannot be reached. */
async function call(method, path, payload, { timeoutMs = CALL_TIMEOUT_MS } = {}) {
  const body = payload === undefined ? '' : JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = await signText(`${method}\n${path}\n${timestamp}\n${await sha256Hex(encoder.encode(body))}`);
  const answer = await bridge()({
    url: config.url, fingerprint: config.fingerprint, method, path, body, timeoutMs,
    headers: { 'content-type': 'application/json', 'x-till-kid': config.kid, 'x-timestamp': timestamp, 'x-signature': signature },
  });
  if (!answer || answer.error) {
    publish({ reachable: false, error: answer?.error || 'no answer' });
    throw new Error(answer?.error || 'HUB_UNREACHABLE');
  }
  const data = parse(answer.body);
  if (answer.status < 200 || answer.status >= 300) {
    publish({ reachable: true, error: data.message || data.code || `HTTP ${answer.status}` });
    throw new HubRefused(answer.status, data.code, data.message);
  }
  publish({ reachable: true, error: null });
  return data;
}

// ------------------------------------------------------------------ pairing

/**
 * Pairs with the code shown on the hub. Both sides prove they know the code and see the same
 * certificate, so a machine in the middle cannot pose as the hub; the code itself is never sent.
 */
export async function pairStoreHub(address, code) {
  const send = bridge();
  if (!send) throw new Error('Only the BillBull POS desktop app can use a store hub.');
  const device = context.getDevice();
  if (!device?.keyId || !context.getKey()) throw new Error('Enable offline selling on this till first.');
  const raw = String(address || '').trim();
  const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}${/:\d+$/.test(raw) ? '' : ':19780'}`;
  const secret = String(code || '').trim().toUpperCase();
  if (!secret) throw new Error('Enter the pairing code shown on the hub.');

  const health = await send({ url, method: 'GET', path: '/health', timeoutMs: CALL_TIMEOUT_MS });
  if (health?.error || !health?.fingerprint) throw new Error(`The store hub did not answer (${health?.error || 'no certificate'}).`);
  const fingerprint = health.fingerprint;
  const answer = await send({
    url, fingerprint, method: 'POST', path: '/pair', timeoutMs: CALL_TIMEOUT_MS, headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      terminalId: device.terminalId, kid: device.keyId, spki: device.spki,
      proof: await hmac(secret, `till|${fingerprint}|${device.terminalId}|${device.keyId}|${device.spki}`),
    }),
  });
  if (answer?.error) throw new Error(`The store hub did not answer (${answer.error}).`);
  const data = parse(answer.body);
  if (answer.status !== 200) throw new Error(data.message || 'The store hub refused to pair.');
  if (data.proof !== await hmac(secret, `hub|${fingerprint}|${device.keyId}`)) {
    throw new Error('That machine does not know the pairing code. Do not use this address.');
  }
  if (data.tenant !== device.tenant) throw new Error('That hub belongs to another business.');
  config = { url, fingerprint, name: data.name, branchId: data.branchId, kid: device.keyId };
  await putMeta(META_KEY, config);
  publish({ paired: true, name: data.name, url, reachable: true, error: null });
  await copyPendingSales();
}

export async function unpairStoreHub() {
  config = null;
  await deleteMeta(META_KEY);
  publish({ paired: false, name: null, url: null, reachable: null, error: null, warning: null, uncopied: 0 });
}

// ------------------------------------------------------------------ sale copies

// Recorded per hub (by its certificate), so a replaced hub is sent every pending sale again.
const needsCopy = (row) => row.hubCopiedTo !== config?.fingerprint && row.syncState !== 'SYNCED' && row.record?.kid === config?.kid;

async function countUncopied() {
  const rows = config ? await getAllOutbox() : [];
  publish({ uncopied: rows.filter(needsCopy).length });
}

let copying = null;
/** Sends every pending sale the hub does not have yet, oldest first. Safe to call often. */
export function copyPendingSales() {
  if (copying) return copying;
  copying = (async () => {
    if (!usable()) return;
    try {
      const rows = (await getAllOutbox()).filter(needsCopy);
      for (const row of rows) {
        try {
          await call('POST', '/sales', { record: row.record, sig: row.sig, claimId: row.claimId || null });
          await updateOutboxSync(row.rid, { hubCopiedAt: new Date().toISOString(), hubCopiedTo: config.fingerprint });
        } catch (err) {
          if (!(err instanceof HubRefused)) break; // unreachable: try again later
        }
      }
      // With nothing to send, still notice whether the hub is there.
      if (!rows.length) await call('GET', '/status');
    } catch { /* status already says why */ }
    await countUncopied();
  })().finally(() => { copying = null; });
  return copying;
}

// ------------------------------------------------------------------ stock claims

/**
 * Asks the hub to hold the cart's quantities. Returns null when there is no hub to ask (sell as
 * usual), otherwise { ok, shortfalls }. A hub known to be unreachable is not waited for.
 */
export async function claimStock(claimId, lines) {
  if (!usable() || status.reachable === false) return null;
  try {
    const answer = await call('POST', '/claims', { claimId, lines: lines.map((l) => ({ code: l.code, qty: l.qty })) },
      { timeoutMs: CLAIM_TIMEOUT_MS });
    const short = answer.shortfalls || [];
    publish({
      warning: answer.ok && short.length
        ? `The shop count is short for ${short.map((s) => s.code).join(', ')}. Check the shelf.` : null,
    });
    return answer;
  } catch {
    return null;
  }
}

export async function releaseClaim(claimId) {
  if (!usable() || status.reachable === false) return;
  try { await call('POST', '/claims/release', { claimId }); } catch { /* the claim lapses by itself */ }
}

// ------------------------------------------------------------------ catalogue

/** Accepts a signed catalogue only if the server signed exactly these bytes for this branch. */
export async function verifySignedCatalog({ payload, jws }, branchId) {
  const device = context.getDevice();
  const { claims } = await verifyLeaseJws(jws, device.serverKey.spki);
  if (claims.typ !== 'bb.pos.offline.catalog' || claims.ten !== device.tenant || claims.br !== branchId) {
    throw new Error('The catalogue was signed for something else.');
  }
  if (claims.sha256 !== await sha256Hex(encoder.encode(payload))) throw new Error('The catalogue was altered.');
  const catalog = JSON.parse(payload);
  if (catalog.branchId !== branchId) throw new Error('The catalogue belongs to another branch.');
  return { catalog, issuedAt: claims.iat };
}

/** A fresh, verified catalogue from the hub, or null. */
export async function catalogFromHub(branchId, nowSeconds = Math.floor(Date.now() / 1000)) {
  if (!usable() || status.reachable === false) return null;
  try {
    const signed = await call('GET', '/catalog', undefined, { timeoutMs: CATALOG_TIMEOUT_MS });
    const { catalog, issuedAt } = await verifySignedCatalog(signed, branchId);
    return nowSeconds - issuedAt <= CATALOG_MAX_AGE_S ? catalog : null;
  } catch {
    return null;
  }
}

export async function shareCatalog(signed) {
  if (!usable() || status.reachable === false) return;
  try {
    await call('PUT', '/catalog', { payload: signed.payload, jws: signed.jws }, { timeoutMs: CATALOG_TIMEOUT_MS });
  } catch { /* other tills download it themselves */ }
}

export const isStoreHubPaired = () => usable();

/** For tests only. */
export function __resetStoreHubForTests() {
  config = null;
  copying = null;
  context = { getKey: () => null, getDevice: () => null, onChange: () => {} };
  Object.assign(status, { supported: false, paired: false, name: null, url: null, reachable: null, error: null, uncopied: 0, warning: null });
}
