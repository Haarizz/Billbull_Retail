'use strict';
// ECDSA P-256 with raw r||s signatures (what WebCrypto and the backend use), and pairing proofs.
const crypto = require('node:crypto');

const sha256Hex = (data) => crypto.createHash('sha256').update(data).digest('hex');

function newKeyPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return {
    privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    spki: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
  };
}

const publicKeyFromSpki = (spkiBase64) => {
  const key = crypto.createPublicKey({ key: Buffer.from(String(spkiBase64), 'base64'), format: 'der', type: 'spki' });
  if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
    throw new Error('Not a P-256 public key');
  }
  return key;
};

const sign = (privatePem, data) => crypto
  .sign('sha256', Buffer.from(data), { key: privatePem, dsaEncoding: 'ieee-p1363' })
  .toString('base64url');

function verify(spkiBase64, data, signature) {
  try {
    return crypto.verify('sha256', Buffer.from(data), { key: publicKeyFromSpki(spkiBase64), dsaEncoding: 'ieee-p1363' },
      Buffer.from(String(signature), 'base64url'));
  } catch {
    return false;
  }
}

/** The text both the cloud deposit and the till requests sign. */
const requestText = (method, path, timestamp, body) => `${method}\n${path}\n${timestamp}\n${sha256Hex(body)}`;

const proof = (code, text) => crypto.createHmac('sha256', code).update(text).digest('base64url');

function sameText(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

module.exports = { sha256Hex, newKeyPair, sign, verify, publicKeyFromSpki, requestText, proof, sameText };
