'use strict';
// The hub's only two calls to the cloud, both signed with the hub's key: deposit copies (stored,
// never posted) and read the branch's stock snapshot.
const { sign, requestText } = require('./crypto');

const DEPOSIT_PATH = '/api/pos/offline/hub/deposits';
const SNAPSHOT_PATH = '/api/pos/offline/hub/snapshot';
const BATCH = 50;
const SNAPSHOT_EVERY_MS = 60 * 1000;
const SNAPSHOT_TIMEOUT_MS = 2 * 60 * 1000; // the cloud counts the whole catalogue

/** https only, except a loopback address for testing on one machine. */
function checkCloudUrl(text) {
  const url = new URL(text);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('The cloud address must start with https://');
  }
  return url.origin;
}

function createCloud({ hub, fetchImpl = fetch, now = () => Date.now(), timeoutMs = 20000, snapshotEveryMs = SNAPSHOT_EVERY_MS }) {
  let snapshotAt = 0;

  async function post(path, payload, limitMs = timeoutMs) {
    const { cloudUrl, hubId, privateKey } = hub.identity();
    const body = JSON.stringify(payload);
    const ts = String(Math.floor(now() / 1000));
    const res = await fetchImpl(cloudUrl + path, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Hub-Id': hubId,
        'X-Hub-Timestamp': ts,
        'X-Hub-Signature': sign(privateKey, requestText('POST', path, ts, body)),
      },
      body,
      signal: AbortSignal.timeout(limitMs),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`${data.code || `HTTP ${res.status}`}: ${data.message || 'the cloud refused the request'}`);
    return data;
  }

  /** Deposits what the cloud lacks; refreshes the stock snapshot when it is due or something changed. */
  async function sync() {
    if (!hub.identity().cloudUrl) return { deposited: 0 };
    const waiting = hub.undeposited();
    let deposited = 0;
    for (let i = 0; i < waiting.length; i += BATCH) {
      const batch = waiting.slice(i, i + BATCH);
      const data = await post(DEPOSIT_PATH, { records: batch.map((c) => ({ record: c.record, sig: c.sig })) });
      hub.noteDeposit(data.results);
      deposited += batch.length;
    }
    if (deposited || now() - snapshotAt >= snapshotEveryMs) {
      hub.applySnapshot(await post(SNAPSHOT_PATH, { heldRecordIds: hub.unsettledIds().slice(0, 2000) }, SNAPSHOT_TIMEOUT_MS));
      snapshotAt = now();
    }
    return { deposited };
  }

  return { sync };
}

module.exports = { createCloud, checkCloudUrl, DEPOSIT_PATH, SNAPSHOT_PATH };
