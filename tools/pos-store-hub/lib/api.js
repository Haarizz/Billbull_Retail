'use strict';
// The shop-network API (HTTPS, certificate pinned by each till).
const https = require('node:https');
const { Refusal } = require('./hub');

const MAX_BODY = 8 * 1024 * 1024; // the shared catalogue is the large one

function createApi({ hub, tls, log = () => {} }) {
  const routes = {
    'POST /claims': (till, body) => hub.claim(till, body),
    'POST /claims/release': (till, body) => hub.release(till, body),
    'POST /sales': (till, body) => hub.addCopy(till, body),
    'PUT /catalog': (till, body) => hub.putCatalog(till, body),
    'GET /catalog': () => hub.getCatalog(),
    'GET /status': () => hub.summary(),
  };

  const send = (res, status, value) => {
    const text = JSON.stringify(value);
    res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text), 'Cache-Control': 'no-store' });
    res.end(text);
  };

  const readBody = (req) => new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) { reject(new Refusal(413, 'TOO_LARGE', 'The request is too large.')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });

  async function handle(req, res) {
    try {
      const path = req.url.split('?')[0];
      if (req.method === 'GET' && path === '/health') return send(res, 200, { ok: true, product: 'billbull-store-hub', protocol: 1 });
      // The pending view is for whoever sits at the hub PC.
      if (req.method === 'GET' && path === '/pending') {
        if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) {
          throw new Refusal(403, 'LOCAL_ONLY', 'Open this on the hub computer.');
        }
        return send(res, 200, hub.summary());
      }
      const body = await readBody(req);
      const json = () => {
        try {
          return body.length ? JSON.parse(body.toString('utf8')) : {};
        } catch {
          throw new Refusal(400, 'BAD_JSON', 'The request is not JSON.');
        }
      };
      if (req.method === 'POST' && path === '/pair') return send(res, 200, hub.pair(json()));
      const route = routes[`${req.method} ${path}`];
      if (!route) throw new Refusal(404, 'NOT_FOUND', 'Unknown request.');
      const till = hub.authenticate(req.method, path, req.headers, body);
      return send(res, 200, route(till, json()));
    } catch (err) {
      if (err instanceof Refusal) return send(res, err.status, { code: err.code, message: err.message });
      log(`request failed: ${err.stack || err}`);
      return send(res, 500, { code: 'HUB_ERROR', message: 'The store hub failed to handle the request.' });
    }
  }

  return https.createServer({ key: tls.key, cert: tls.cert }, handle);
}

module.exports = { createApi };
