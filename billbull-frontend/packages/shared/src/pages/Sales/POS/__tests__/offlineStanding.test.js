// A till learns from the server that its offline authorisation was ended, and what became of the
// sales it has under review. Real (fake-indexeddb) IndexedDB, mocked API.
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../api/posOfflineApi', () => ({
  closeOfflineLease: vi.fn(),
  enrollOfflineKey: vi.fn(),
  getOfflineCatalog: vi.fn(),
  getOfflineRecordStates: vi.fn(),
  getOfflineStatus: vi.fn(),
  issueOfflineLease: vi.fn(),
  syncOfflineSales: vi.fn(),
}));

import { getOfflineRecordStates, getOfflineStatus } from '../../../../api/posOfflineApi';
import { getAllOutbox, getMeta, putMeta, runTx, __resetOfflineDbForTests } from '../offline/offlineDb';
import {
  checkStanding, getOfflineState, settleLease, __resetOfflineRuntimeForTests, __setStateForTests,
} from '../offline/offlineRuntime';

const lease = { leaseId: 'lease-1', claims: { term: 'T1', sid: 58, br: 1, seqStart: 1 }, verified: true };

const addRow = (rid, seq, syncState) => runTx(['outbox'], 'readwrite', (s) => {
  s.outbox.add({ rid, seq, syncState, record: { rid, seq, br: 1, lid: 'lease-1', totalMinor: 10000 } });
});

async function setUpTill() {
  await putMeta('lease', lease);
  __setStateForTests({ installed: true, connectivity: 'online', lease, till: { terminalId: 'T1' } });
}

describe('offline till standing with the server', () => {
  beforeEach(() => {
    __resetOfflineRuntimeForTests();
    __resetOfflineDbForTests();
    vi.clearAllMocks();
    sessionStorage.setItem('token', 't');
  });

  it('drops a lease the server no longer holds, and keeps the committed sales', async () => {
    await setUpTill();
    await addRow('r1', 1, 'PENDING');
    getOfflineStatus.mockResolvedValue({ enabled: true });

    await checkStanding({ force: true });

    expect(getOfflineState().lease).toBeNull();
    expect(await getMeta('lease')).toBeFalsy();
    expect(getOfflineState().leaseNotice).toMatch(/ended/);
    expect(await getAllOutbox()).toHaveLength(1);
  });

  it('keeps the notice while an affected sale waits for a supervisor, then clears it', async () => {
    await setUpTill();
    await addRow('r1', 1, 'REVIEW');
    getOfflineStatus.mockResolvedValue({ enabled: true });
    getOfflineRecordStates.mockResolvedValue({ records: [{ recordId: 'r1', status: 'HELD' }] });
    await checkStanding({ force: true });
    __setStateForTests({ lease: { ...lease, leaseId: 'lease-2' } }); // a new authorisation has been issued
    getOfflineStatus.mockResolvedValue({ enabled: true, lease: { leaseId: 'lease-2' } });

    await checkStanding({ force: true });
    expect(getOfflineState().leaseNotice).toMatch(/ended/);

    getOfflineRecordStates.mockResolvedValue({ records: [{ recordId: 'r1', status: 'RESOLVED' }] });
    await checkStanding({ force: true });
    expect(getOfflineState().leaseNotice).toBeNull();
  });

  it('keeps a lease the server still holds', async () => {
    await setUpTill();
    getOfflineStatus.mockResolvedValue({ enabled: true, lease: { leaseId: 'lease-1' } });

    await checkStanding({ force: true });

    expect(getOfflineState().lease.leaseId).toBe('lease-1');
    expect(getOfflineState().leaseNotice).toBeNull();
  });

  it('changes nothing when the server cannot be asked', async () => {
    await setUpTill();
    getOfflineStatus.mockRejectedValue(new Error('Network Error'));

    await checkStanding({ force: true });

    expect(getOfflineState().lease.leaseId).toBe('lease-1');
  });

  it('marks reviewed sales posted or closed, so the lease can settle', async () => {
    await setUpTill();
    await addRow('r1', 1, 'REVIEW');
    await addRow('r2', 2, 'REVIEW');
    await addRow('r3', 3, 'REVIEW');
    getOfflineStatus.mockResolvedValue({ enabled: true, lease: { leaseId: 'lease-1' } });
    getOfflineRecordStates.mockResolvedValue({ records: [
      { recordId: 'r1', status: 'POSTED', invoiceId: 9, invoiceNumber: 'INV-9' },
      { recordId: 'r2', status: 'RESOLVED' },
      { recordId: 'r3', status: 'HELD' },
    ] });

    await checkStanding({ force: true });

    expect(getOfflineRecordStates).toHaveBeenCalledWith(['r1', 'r2', 'r3'], { branchId: 1 });
    const rows = await getAllOutbox();
    expect(rows.map((r) => r.syncState)).toEqual(['SYNCED', 'RESOLVED', 'REVIEW']);
    expect(rows[0].invoiceNumber).toBe('INV-9');
    expect(await settleLease()).toBe(false); // r3 is still under review
  });
});
