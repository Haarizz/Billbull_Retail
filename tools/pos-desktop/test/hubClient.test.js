'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const https = require('node:https');
const { hubRequest, parseHubUrl } = require('../src/hubClient');
const { selfSigned } = require('../../pos-store-hub/lib/cert');

test('only https shop addresses are accepted', () => {
  assert.deepEqual(parseHubUrl('https://192.168.1.10:19780'), { host: '192.168.1.10', port: 19780 });
  assert.equal(parseHubUrl('https://shop-pc.local').port, 19780);
  for (const bad of ['http://192.168.1.10', 'https://8.8.8.8', 'https://evil.example.com', 'https://a:b@10.0.0.1', 'https://172.32.0.1']) {
    assert.throws(() => parseHubUrl(bad), /https:\/\/<shop computer>/, bad);
  }
});

test('unknown paths and unpinned calls are refused before connecting', () => {
  const never = { connect: () => assert.fail('must not connect') };
  const base = { url: 'https://127.0.0.1:1', method: 'POST' };
  assert.throws(() => hubRequest({ ...base, path: '/admin', fingerprint: 'x' }, never), /Path not allowed/);
  assert.throws(() => hubRequest({ ...base, path: '/sales' }, never), /not paired/);
});

test('nothing is sent unless the certificate matches the pinned one', async () => {
  const tls = selfSigned();
  const received = [];
  const server = https.createServer({ key: tls.key, cert: tls.cert }, (req, res) => {
    received.push({ url: req.url, kid: req.headers['x-till-kid'], cookie: req.headers.cookie });
    res.end('{"ok":true}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `https://127.0.0.1:${server.address().port}`;
  try {
    const first = await hubRequest({ url, method: 'GET', path: '/health' });
    assert.equal(first.fingerprint, tls.fingerprint256);
    await assert.rejects(hubRequest({ url, method: 'POST', path: '/sales', fingerprint: selfSigned().fingerprint256, body: '{}' }), /HUB_CERT_MISMATCH/);
    const good = await hubRequest({ url, method: 'POST', path: '/sales', fingerprint: tls.fingerprint256, body: '{}', headers: { 'X-Till-Kid': 'k', Cookie: 'secret' } });
    assert.equal(good.status, 200);
    assert.deepEqual(received.map((r) => r.url), ['/health', '/sales']);
    assert.equal(received[1].kid, 'k');
    assert.equal(received[1].cookie, undefined);
  } finally {
    server.close();
  }
});
