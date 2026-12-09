'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const crypto = require('node:crypto');
const { canonicalize } = require('../lib/jcs');
const { createStore } = require('../lib/store');
const { createHub } = require('../lib/hub');
const { createApi } = require('../lib/api');
const { createCloud, checkCloudUrl } = require('../lib/cloud');
const { newKeyPair, sign, verify, proof, requestText } = require('../lib/crypto');
const { init } = require('../server');

function makeHub({ now } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-'));
  const store = createStore(dir);
  const identity = init(store, 'Test hub');
  store.put('identity', { ...identity, cloudUrl: 'https://shop.example', hubId: 'hub-1', branchId: 1, tenant: 't' });
  return { dir, store, hub: createHub({ store, now }), identity: store.get('identity') };
}

function makeTill(hub, identity, terminalId = 'T1', kid = crypto.randomUUID()) {
  const keys = newKeyPair();
  const code = hub.createPairingCode();
  hub.pair({ terminalId, kid, spki: keys.spki, proof: proof(code, `till|${identity.tlsFingerprint}|${terminalId}|${kid}|${keys.spki}`) });
  return { terminalId, kid, spki: keys.spki, privatePem: keys.privatePem };
}

let seq = 1;
function sale(till, lines = [{ code: 'A', qty: 1 }], over = {}) {
  const record = { typ: 'bb.pos.offline.sale', v: 1, rid: crypto.randomUUID(), kid: till.kid, term: till.terminalId, br: 1, ten: 't', seq: seq++, lines, ...over };
  return { record, sig: sign(till.privatePem, canonicalize(record)) };
}

const refusedWith = (code) => (err) => err.code === code;

test('canonical form matches the shared vectors', () => {
  const vectors = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../billbull-backend/src/test/resources/pos-offline/jcs-vectors.json'), 'utf8'));
  for (const v of vectors.vectors) assert.equal(canonicalize(JSON.parse(v.input)), v.expected, v.name);
});

test('pairing needs the code and the certificate the till saw; the code is single use', () => {
  const { hub, identity } = makeHub();
  const keys = newKeyPair();
  const kid = 'k1';
  const code = hub.createPairingCode();
  const ask = (fingerprint, usedCode = code) => ({ terminalId: 'T1', kid, spki: keys.spki, proof: proof(usedCode, `till|${fingerprint}|T1|${kid}|${keys.spki}`) });
  assert.throws(() => hub.pair(ask('AA:BB')), refusedWith('PAIRING_REFUSED'));
  assert.throws(() => hub.pair(ask(identity.tlsFingerprint, 'WRONGCODE1')), refusedWith('PAIRING_REFUSED'));
  const answer = hub.pair(ask(identity.tlsFingerprint));
  assert.equal(answer.proof, proof(code, `hub|${identity.tlsFingerprint}|${kid}`));
  assert.throws(() => hub.pair(ask(identity.tlsFingerprint)), refusedWith('PAIRING_CODE_EXPIRED'));
});

test('a code dies after five wrong tries or ten minutes', () => {
  let clock = 1_000_000;
  const { hub } = makeHub({ now: () => clock });
  hub.createPairingCode();
  const bad = { terminalId: 'T', kid: 'k', spki: 'x', proof: 'no' };
  for (let i = 0; i < 5; i++) assert.throws(() => hub.pair(bad), refusedWith('PAIRING_REFUSED'));
  assert.throws(() => hub.pair(bad), refusedWith('PAIRING_CODE_EXPIRED'));
  hub.createPairingCode();
  clock += 11 * 60 * 1000;
  assert.throws(() => hub.pair(bad), refusedWith('PAIRING_CODE_EXPIRED'));
});

test('only a paired till with a valid signature and clock gets in', () => {
  const { hub, identity } = makeHub();
  const till = makeTill(hub, identity);
  const body = Buffer.from('{}');
  const ts = String(Math.floor(Date.now() / 1000));
  const headers = (over = {}) => ({ 'x-till-kid': till.kid, 'x-timestamp': ts, 'x-signature': sign(till.privatePem, requestText('POST', '/claims', ts, body)), ...over });
  assert.equal(hub.authenticate('POST', '/claims', headers(), body).terminalId, 'T1');
  assert.throws(() => hub.authenticate('POST', '/sales', headers(), body), refusedWith('TILL_NOT_PAIRED'));
  assert.throws(() => hub.authenticate('POST', '/claims', headers({ 'x-till-kid': '__proto__' }), body), refusedWith('TILL_NOT_PAIRED'));
  const old = String(Math.floor(Date.now() / 1000) - 3600);
  assert.throws(() => hub.authenticate('POST', '/claims', { 'x-till-kid': till.kid, 'x-timestamp': old, 'x-signature': sign(till.privatePem, requestText('POST', '/claims', old, body)) }, body), refusedWith('TILL_CLOCK_SKEW'));
});

test('copies are byte-identical, the till\'s own, and kept across a restart', () => {
  const { dir, hub, identity } = makeHub();
  const till = makeTill(hub, identity);
  const other = makeTill(hub, identity, 'T2');
  const s = sale(till);
  hub.addCopy(till, s);
  hub.addCopy(till, s);
  assert.throws(() => hub.addCopy(other, s), refusedWith('RECORD_NOT_YOURS'));
  assert.throws(() => hub.addCopy(till, { record: { ...s.record, lines: [] }, sig: s.sig }), refusedWith('SIGNATURE_INVALID'));
  assert.throws(() => hub.addCopy(till, sale(till, undefined, { br: 2 })), refusedWith('WRONG_BRANCH'));
  assert.throws(() => hub.addCopy(till, sale(till, undefined, { rid: '../escape' })), refusedWith('RECORD_INVALID'));
  const reopened = createStore(dir).copies();
  assert.equal(reopened.length, 1);
  assert.deepEqual(reopened[0].record, s.record);
  assert.ok(verify(till.spki, canonicalize(reopened[0].record), reopened[0].sig));
});

test('two tills cannot both claim the last unit when stock checking is on', () => {
  const { hub, identity } = makeHub();
  const one = makeTill(hub, identity, 'T1');
  const two = makeTill(hub, identity, 'T2');
  hub.applySnapshot({ generatedAt: 'now', stock: { A: 1 }, stockCheckRequired: true });
  assert.equal(hub.claim(one, { claimId: 'c1', lines: [{ code: 'A', qty: 1 }] }).ok, true);
  assert.equal(hub.claim(one, { claimId: 'c1', lines: [{ code: 'A', qty: 1 }] }).ok, true, 'a retry of the same claim');
  const second = hub.claim(two, { claimId: 'c2', lines: [{ code: 'A', qty: 1 }] });
  assert.equal(second.ok, false);
  assert.deepEqual(second.shortfalls, [{ code: 'A', requested: 1, available: 0 }]);
  hub.release(one, { claimId: 'c1' });
  assert.equal(hub.claim(two, { claimId: 'c2', lines: [{ code: 'A', qty: 1 }] }).ok, true);
});

test('with stock checking off a shortfall warns; an unknown item is not counted', () => {
  const { hub, identity } = makeHub();
  const till = makeTill(hub, identity);
  hub.applySnapshot({ generatedAt: 'now', stock: { A: 0 }, stockCheckRequired: false });
  const answer = hub.claim(till, { claimId: 'c', lines: [{ code: 'A', qty: 1 }, { code: 'NEW', qty: 9 }] });
  assert.equal(answer.ok, true);
  assert.deepEqual(answer.shortfalls.map((s) => s.code), ['A']);
});

test('a sold copy is subtracted once: until the snapshot says the cloud has posted it', () => {
  const { hub, identity } = makeHub();
  const till = makeTill(hub, identity);
  hub.applySnapshot({ generatedAt: 'a', stock: { A: 2 }, stockCheckRequired: true });
  hub.claim(till, { claimId: 'c1', lines: [{ code: 'A', qty: 1 }] });
  const s = sale(till);
  hub.addCopy(till, { ...s, claimId: 'c1' }); // the claim ends, the copy now holds the unit
  const two = () => hub.claim(till, { claimId: 'p', lines: [{ code: 'A', qty: 2 }] }).ok;
  assert.equal(two(), false);
  hub.noteDeposit([{ recordId: s.record.rid, status: 'POSTED' }]);
  assert.equal(two(), false, 'deposit alone does not change the old snapshot');
  hub.applySnapshot({ generatedAt: 'b', stock: { A: 1 }, stockCheckRequired: true, settledRecordIds: [s.record.rid] });
  assert.equal(hub.claim(till, { claimId: 'q', lines: [{ code: 'A', qty: 1 }] }).ok, true, 'not subtracted twice');
});

test('the cloud sync deposits in sequence order with a valid hub signature, and keeps RETRY copies', async () => {
  const { hub, identity } = makeHub();
  const till = makeTill(hub, identity);
  const first = sale(till);
  const second = sale(till);
  hub.addCopy(till, second);
  hub.addCopy(till, first);
  const calls = [];
  const fetchImpl = async (url, options) => {
    const route = new URL(url).pathname;
    const { 'X-Hub-Timestamp': ts, 'X-Hub-Signature': signature } = options.headers;
    assert.ok(verify(identity.publicKeySpki, requestText('POST', route, ts, options.body), signature));
    const body = JSON.parse(options.body);
    calls.push({ route, body });
    const answer = route.endsWith('deposits')
      ? { results: body.records.map((r, i) => ({ recordId: r.record.rid, status: i === 0 ? 'RECEIVED' : 'RETRY' })) }
      : { generatedAt: 'now', stock: {}, settledRecordIds: [] };
    return { ok: true, json: async () => answer };
  };
  await createCloud({ hub, fetchImpl }).sync();
  assert.deepEqual(calls[0].body.records.map((r) => r.record.seq), [first.record.seq, second.record.seq]);
  assert.deepEqual(hub.undeposited().map((c) => c.record.rid), [second.record.rid]);
});

test('the cloud address must be https', () => {
  assert.equal(checkCloudUrl('https://shop.billbull.app/pos/'), 'https://shop.billbull.app');
  assert.equal(checkCloudUrl('http://127.0.0.1:8090'), 'http://127.0.0.1:8090');
  assert.throws(() => checkCloudUrl('http://192.168.1.4'));
});

test('the HTTPS API serves the certificate the hub reports and refuses unsigned calls', async () => {
  const { hub, identity } = makeHub();
  const server = createApi({ hub, tls: { key: identity.tlsKey, cert: identity.tlsCert } });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const call = (method, route) => new Promise((resolve, reject) => {
    const req = https.request({ host: '127.0.0.1', port: server.address().port, path: route, method, rejectUnauthorized: false, agent: false }, (res) => {
      const fingerprint = res.socket.getPeerCertificate().fingerprint256;
      let text = '';
      res.on('data', (d) => { text += d; });
      res.on('end', () => resolve({ status: res.statusCode, data: JSON.parse(text), fingerprint }));
    });
    req.on('error', reject);
    req.end();
  });
  try {
    const health = await call('GET', '/health');
    assert.equal(health.status, 200);
    assert.equal(health.fingerprint, identity.tlsFingerprint);
    assert.equal((await call('GET', '/status')).status, 401);
    assert.equal((await call('POST', '/claims')).data.code, 'TILL_NOT_PAIRED');
    assert.equal((await call('GET', '/pending')).status, 200);
  } finally {
    server.close();
  }
});
