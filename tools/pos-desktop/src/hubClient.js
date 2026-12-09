'use strict';
// The till's only way to the shop's store hub. The till page is https and the hub has a self-signed
// certificate, so the page cannot call it; this does, from the main process, and pins the
// certificate: nothing is sent until the connection's fingerprint matches the one saved at pairing.
// Limited on purpose to a private-network address and the hub's own paths.
const tls = require('node:tls');
const http = require('node:http');
const net = require('node:net');

const PATHS = new Set(['/health', '/pair', '/sales', '/claims', '/claims/release', '/catalog', '/status']);
const BEFORE_PINNING = new Set(['/health', '/pair']);
const METHODS = new Set(['GET', 'POST', 'PUT']);
const HEADERS = new Set(['content-type', 'x-till-kid', 'x-timestamp', 'x-signature']);
const MAX_BODY = 8 * 1024 * 1024;

/** A shop address: a private IPv4, loopback, a .local name or a plain computer name. */
function isShopHost(host) {
  const name = String(host).toLowerCase();
  if (net.isIPv4(name)) {
    const [a, b] = name.split('.').map(Number);
    return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
  }
  if (name === 'localhost') return true;
  return /^[a-z0-9-]+(\.local)?$/.test(name);
}

function parseHubUrl(text) {
  const url = new URL(String(text));
  if (url.protocol !== 'https:' || url.username || url.password || !isShopHost(url.hostname)) {
    throw new Error('The store hub address must be https://<shop computer>:<port>');
  }
  return { host: url.hostname, port: Number(url.port || 19780) };
}

function check({ url, fingerprint, method, path, headers = {}, body = '' }) {
  if (!METHODS.has(method)) throw new Error('Method not allowed');
  if (!PATHS.has(path)) throw new Error('Path not allowed');
  if (!fingerprint && !BEFORE_PINNING.has(path)) throw new Error('This till is not paired with a store hub');
  if (Buffer.byteLength(String(body)) > MAX_BODY) throw new Error('The request is too large');
  const clean = {};
  for (const [key, value] of Object.entries(headers)) {
    if (HEADERS.has(key.toLowerCase())) clean[key.toLowerCase()] = String(value);
  }
  return { ...parseHubUrl(url), headers: clean };
}

/** Resolves { status, body, fingerprint }. `fingerprint` given = it must match, or nothing is sent. */
function hubRequest(request, { connect = tls.connect } = {}) {
  const { fingerprint, method, path } = request;
  const body = String(request.body ?? '');
  const timeoutMs = Math.min(Number(request.timeoutMs) || 1500, 30000);
  const { host, port, headers } = check(request);
  return new Promise((resolve, reject) => {
    let done = false;
    let socket;
    const finish = (fn, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket?.destroy();
      fn(value);
    };
    const timer = setTimeout(() => finish(reject, new Error('HUB_TIMEOUT')), timeoutMs);
    socket = connect({ host, port, rejectUnauthorized: false, servername: net.isIP(host) ? '' : host }, () => {
      const seen = socket.getPeerCertificate()?.fingerprint256;
      if (!seen || (fingerprint && seen !== fingerprint)) {
        finish(reject, new Error('HUB_CERT_MISMATCH'));
        return;
      }
      const req = http.request({
        createConnection: () => socket,
        host,
        port,
        method,
        path,
        headers: { ...headers, 'content-length': Buffer.byteLength(body), connection: 'close' },
      }, (res) => {
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > MAX_BODY) finish(reject, new Error('The hub answer is too large'));
          else chunks.push(chunk);
        });
        res.on('end', () => finish(resolve, { status: res.statusCode, body: Buffer.concat(chunks).toString('utf8'), fingerprint: seen }));
        res.on('error', (err) => finish(reject, err));
      });
      req.on('error', (err) => finish(reject, err));
      req.end(body);
    });
    socket.on('error', (err) => finish(reject, err));
  });
}

module.exports = { hubRequest, parseHubUrl, isShopHost };
