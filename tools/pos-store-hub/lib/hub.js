'use strict';
// What the hub does: pair tills, keep byte-identical copies of their signed sales, count stock for
// claims, and hold the shared catalogue. It never creates, edits or signs a sale.
const crypto = require('node:crypto');
const { canonicalize } = require('./jcs');
const { verify, proof, sameText, requestText, publicKeyFromSpki } = require('./crypto');

const CLAIM_TTL_MS = 2 * 60 * 1000;
const PAIRING_TTL_MS = 10 * 60 * 1000;
const PAIRING_ATTEMPTS = 5;
const TILL_SKEW_S = 10 * 60;
const KEEP_SETTLED_MS = 7 * 24 * 60 * 60 * 1000;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

class Refusal extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function createHub({ store, now = () => Date.now() }) {
  const claims = new Map(); // claimId -> { lines, expires }

  const identity = () => {
    const id = store.get('identity');
    if (!id) throw new Error('The hub is not initialised. Run: init');
    return id;
  };
  const tills = () => store.get('tills', {});

  // ── pairing ───────────────────────────────────────────────────────────────────────────────

  function createPairingCode() {
    const bytes = crypto.randomBytes(10);
    const code = Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
    store.put('pairing', { code, expires: now() + PAIRING_TTL_MS, attempts: 0 });
    return code;
  }

  /**
   * The till proves it knows the code AND which certificate it is talking to, without sending the
   * code; the hub answers with its own proof. Someone in the middle holds a different certificate,
   * so neither proof verifies.
   */
  function pair({ terminalId, kid, spki, proof: tillProof } = {}) {
    const { tlsFingerprint, name, branchId, tenant } = identity();
    if (!branchId || !tenant) throw new Refusal(409, 'HUB_NOT_ENROLLED', 'The hub is not enrolled with the cloud yet.');
    const pairing = store.get('pairing');
    if (!pairing || pairing.expires < now() || pairing.attempts >= PAIRING_ATTEMPTS) {
      store.remove('pairing');
      throw new Refusal(403, 'PAIRING_CODE_EXPIRED', 'No pairing code is active. Create a new one on the hub.');
    }
    if (typeof terminalId !== 'string' || typeof kid !== 'string' || typeof spki !== 'string') {
      throw new Refusal(400, 'PAIRING_INVALID', 'terminalId, kid and spki are required.');
    }
    const expected = proof(pairing.code, `till|${tlsFingerprint}|${terminalId}|${kid}|${spki}`);
    if (!sameText(expected, tillProof)) {
      store.put('pairing', { ...pairing, attempts: pairing.attempts + 1 });
      throw new Refusal(403, 'PAIRING_REFUSED', 'The pairing code is wrong.');
    }
    publicKeyFromSpki(spki);
    const all = tills();
    for (const [otherKid, till] of Object.entries(all)) if (till.terminalId === terminalId) delete all[otherKid];
    all[kid] = { terminalId, spki, pairedAt: new Date(now()).toISOString() };
    store.put('tills', all);
    store.remove('pairing');
    return { proof: proof(pairing.code, `hub|${tlsFingerprint}|${kid}`), name, branchId, tenant };
  }

  /** Every other till call is signed with the till's offline key. Returns the till. */
  function authenticate(method, path, headers, body) {
    const kid = headers['x-till-kid'];
    const ts = headers['x-timestamp'];
    const till = kid && Object.prototype.hasOwnProperty.call(tills(), kid) ? tills()[kid] : null;
    if (!till || !ts || !verify(till.spki, requestText(method, path, ts, body), headers['x-signature'])) {
      throw new Refusal(401, 'TILL_NOT_PAIRED', 'This till is not paired with the hub.');
    }
    if (Math.abs(now() / 1000 - Number(ts)) > TILL_SKEW_S) {
      throw new Refusal(401, 'TILL_CLOCK_SKEW', 'The till and hub clocks differ by too much.');
    }
    return { kid, ...till };
  }

  // ── sale copies ───────────────────────────────────────────────────────────────────────────

  function addCopy(till, { record, sig, claimId } = {}) {
    const { branchId, tenant } = identity();
    if (!record || typeof sig !== 'string') throw new Refusal(400, 'RECORD_INVALID', 'record and sig are required.');
    if (record.kid !== till.kid || record.term !== till.terminalId) {
      throw new Refusal(403, 'RECORD_NOT_YOURS', 'The record was not made by this till.');
    }
    if (record.br !== branchId || record.ten !== tenant) {
      throw new Refusal(403, 'WRONG_BRANCH', 'This hub serves another branch.');
    }
    let bytes;
    try {
      bytes = canonicalize(record);
    } catch (err) {
      throw new Refusal(400, 'RECORD_INVALID', err.message);
    }
    if (!verify(till.spki, bytes, sig)) throw new Refusal(400, 'SIGNATURE_INVALID', 'The record signature does not verify.');
    let existing;
    try {
      existing = store.getCopy(record.rid);
    } catch (err) {
      throw new Refusal(400, 'RECORD_INVALID', err.message);
    }
    if (existing) {
      if (canonicalize(existing.record) !== bytes) throw new Refusal(409, 'DUPLICATE_CONFLICT', 'A different record already uses this id.');
    } else {
      store.putCopy(record.rid, { record, sig, receivedAt: now(), cloud: null, settledAt: null });
    }
    if (claimId) claims.delete(String(claimId));
    return { stored: true };
  }

  // ── stock ─────────────────────────────────────────────────────────────────────────────────

  const linesOf = (lines) => (Array.isArray(lines) ? lines : [])
    .filter((l) => typeof l?.code === 'string' && Number.isInteger(l?.qty) && l.qty > 0);

  /** Sold but not yet reflected in the cloud's figures: every copy the snapshot does not settle. */
  function pendingQuantities() {
    const pending = new Map();
    for (const copy of store.copies()) {
      // A record the cloud refused will never move stock.
      if (copy.settledAt || copy.cloud?.status === 'REJECTED') continue;
      for (const l of linesOf(copy.record.lines)) pending.set(l.code, (pending.get(l.code) || 0) + l.qty);
    }
    return pending;
  }

  function claimedQuantities(except) {
    const claimed = new Map();
    for (const [id, claim] of claims) {
      if (claim.expires < now()) { claims.delete(id); continue; }
      if (id === except) continue;
      for (const l of claim.lines) claimed.set(l.code, (claimed.get(l.code) || 0) + l.qty);
    }
    return claimed;
  }

  function claim(till, { claimId, lines } = {}) {
    if (typeof claimId !== 'string' || !claimId) throw new Refusal(400, 'CLAIM_INVALID', 'claimId is required.');
    const wanted = new Map();
    for (const l of linesOf(lines)) wanted.set(l.code, (wanted.get(l.code) || 0) + l.qty);
    const snapshot = store.get('snapshot');
    const shortfalls = [];
    if (snapshot) {
      const pending = pendingQuantities();
      const claimed = claimedQuantities(claimId);
      for (const [code, qty] of wanted) {
        if (!Object.prototype.hasOwnProperty.call(snapshot.stock, code)) continue;
        const available = snapshot.stock[code] - (pending.get(code) || 0) - (claimed.get(code) || 0);
        if (qty > available) shortfalls.push({ code, requested: qty, available: Math.max(0, available) });
      }
    }
    const blocked = !!snapshot?.stockCheckRequired && shortfalls.length > 0;
    if (!blocked) {
      claims.set(claimId, { lines: [...wanted].map(([code, qty]) => ({ code, qty })), expires: now() + CLAIM_TTL_MS });
    }
    return { ok: !blocked, counted: !!snapshot, shortfalls, snapshotAt: snapshot?.generatedAt || null };
  }

  const release = (till, { claimId } = {}) => ({ released: claims.delete(String(claimId)) });

  // ── catalogue (verified by the tills, which hold the server key) ──────────────────────────

  function putCatalog(till, { payload, jws } = {}) {
    if (typeof payload !== 'string' || typeof jws !== 'string') throw new Refusal(400, 'CATALOG_INVALID', 'payload and jws are required.');
    let branch;
    try {
      branch = JSON.parse(payload).branchId;
    } catch {
      throw new Refusal(400, 'CATALOG_INVALID', 'The catalogue is not JSON.');
    }
    if (branch !== identity().branchId) throw new Refusal(403, 'WRONG_BRANCH', 'This hub serves another branch.');
    store.put('catalog', { payload, jws, storedAt: now() });
    return { stored: true };
  }

  function getCatalog() {
    const catalog = store.get('catalog');
    if (!catalog) throw new Refusal(404, 'NO_CATALOG', 'The hub has no catalogue yet.');
    return catalog;
  }

  // ── what the cloud has ────────────────────────────────────────────────────────────────────

  /** Copies the cloud does not hold yet, grouped by till key, each in sequence order. */
  function undeposited() {
    return store.copies()
      .filter((c) => !c.cloud)
      .sort((a, b) => a.record.kid.localeCompare(b.record.kid) || a.record.seq - b.record.seq);
  }

  function noteDeposit(results) {
    for (const r of results || []) {
      if (!r.recordId || r.status === 'RETRY') continue;
      const copy = store.getCopy(r.recordId);
      if (copy) store.putCopy(r.recordId, { ...copy, cloud: { status: r.status, code: r.code || null, at: now() } });
    }
  }

  const unsettledIds = () => store.copies().filter((c) => !c.settledAt).map((c) => c.record.rid);

  /** Only a snapshot settles a copy: its stock figures already include those sales. */
  function applySnapshot(snapshot) {
    store.put('snapshot', {
      generatedAt: snapshot.generatedAt, stock: snapshot.stock || {}, stockCheckRequired: !!snapshot.stockCheckRequired,
    });
    for (const rid of snapshot.settledRecordIds || []) {
      const copy = store.getCopy(rid);
      if (copy && !copy.settledAt) store.putCopy(rid, { ...copy, settledAt: now() });
    }
    for (const copy of store.copies()) {
      if (copy.settledAt && copy.cloud && now() - copy.settledAt > KEEP_SETTLED_MS) store.removeCopy(copy.record.rid);
    }
  }

  function summary() {
    const all = store.copies();
    const snapshot = store.get('snapshot');
    const terminals = {};
    for (const c of all) {
      const t = (terminals[c.record.term] ||= { copies: 0, notInCloud: 0, awaitingPost: 0 });
      t.copies += 1;
      if (!c.cloud) t.notInCloud += 1;
      if (!c.settledAt) t.awaitingPost += 1;
    }
    return { snapshotAt: snapshot?.generatedAt || null, pairedTills: Object.values(tills()).map((t) => t.terminalId), terminals };
  }

  return {
    identity, createPairingCode, pair, authenticate, addCopy, claim, release, putCatalog, getCatalog,
    undeposited, noteDeposit, unsettledIds, applySnapshot, summary,
  };
}

module.exports = { createHub, Refusal };
