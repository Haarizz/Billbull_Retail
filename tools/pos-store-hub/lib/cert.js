'use strict';
// A minimal self-signed X.509 certificate (EC P-256), so the hub needs no OpenSSL or npm package.
// Tills do not check its name or dates: they pin its SHA-256 fingerprint at pairing.
const crypto = require('node:crypto');

function der(tag, content) {
  const n = content.length;
  let length;
  if (n < 0x80) length = Buffer.from([n]);
  else if (n < 0x100) length = Buffer.from([0x81, n]);
  else length = Buffer.from([0x82, n >> 8, n & 0xff]);
  return Buffer.concat([Buffer.from([tag]), length, content]);
}
const seq = (...parts) => der(0x30, Buffer.concat(parts));
const ECDSA_SHA256 = seq(Buffer.from('06082a8648ce3d040302', 'hex'));
const name = (cn) => seq(der(0x31, seq(Buffer.from('0603550403', 'hex'), der(0x0c, Buffer.from(cn, 'utf8')))));
const utcTime = (text) => der(0x17, Buffer.from(text, 'ascii'));

function selfSigned(commonName = 'BillBull Store Hub') {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const serial = crypto.randomBytes(9);
  serial[0] = (serial[0] & 0x7f) | 0x01; // positive, no leading zero
  const tbs = seq(
    der(0x02, serial),
    ECDSA_SHA256,
    name(commonName),
    seq(utcTime('250101000000Z'), utcTime('491231235959Z')),
    name(commonName),
    publicKey.export({ type: 'spki', format: 'der' }),
  );
  const signature = crypto.sign('sha256', tbs, privateKey);
  const certificate = seq(tbs, ECDSA_SHA256, der(0x03, Buffer.concat([Buffer.from([0]), signature])));
  const pem = `-----BEGIN CERTIFICATE-----\n${certificate.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
  return {
    cert: pem,
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
    fingerprint256: new crypto.X509Certificate(pem).fingerprint256,
  };
}

module.exports = { selfSigned };
