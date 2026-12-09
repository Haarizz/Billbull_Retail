import api from "./axiosConfig";

// M3 Standalone POS offline MVP (backend: com.billbull.backend.pos.offline.PosOfflineController).
// These requests are never answered from the offline cache (see offline/offlineAdapter.js).
const BASE = "/api/pos/offline";
// offlineBypass is an axios config flag read by the offline adapter; it is not sent to the server.
const LIVE = { offlineBypass: true };

export const getOfflineStatus = async (terminalId) => {
  const res = await api.get(`${BASE}/status`, { ...LIVE, params: { terminalId } });
  return res.data;
};

export const enrollOfflineKey = async ({ terminalId, publicKeySpki }) => {
  const res = await api.post(`${BASE}/keys`, { terminalId, publicKeySpki }, LIVE);
  return res.data;
};

export const getOfflineCatalog = async () => {
  const res = await api.get(`${BASE}/catalog`, LIVE);
  return res.data;
};

export const getSignedOfflineCatalog = async () => {
  const res = await api.get(`${BASE}/catalog/signed`, LIVE);
  return res.data;
};

// Store hubs (administrator only): the server keeps each hub's public key.
export const listStoreHubs = async () => {
  const res = await api.get(`${BASE}/hubs`, LIVE);
  return res.data;
};

export const enrolStoreHub = async ({ name, publicKeySpki }) => {
  const res = await api.post(`${BASE}/hubs`, { name, publicKeySpki }, LIVE);
  return res.data;
};

export const revokeStoreHub = async (hubId, reason) => {
  const res = await api.post(`${BASE}/hubs/${encodeURIComponent(hubId)}/revoke`, { reason }, LIVE);
  return res.data;
};

export const issueOfflineLease = async ({ terminalId, sessionId, catalogVersion }) => {
  const res = await api.post(`${BASE}/leases`, { terminalId, sessionId, catalogVersion }, LIVE);
  return res.data;
};

export const closeOfflineLease = async (leaseId, { summary, sig }) => {
  const res = await api.post(`${BASE}/leases/${leaseId}/close`, { summary, sig }, LIVE);
  return res.data;
};

// Administrator-only (ADMIN / SUPER_ADMIN / BRANCH_ADMIN, enforced server-side). Ends an ACTIVE
// lease without a till settlement so its session can be closed. Records that reach the server
// later under this lease are HELD for review, never posted. The server checks the lease against
// the request's branch, so the lease's branch is sent explicitly (an admin may be on "All").
export const abandonOfflineLease = async (leaseId, reason, { branchId } = {}) => {
  const headers = {};
  if (branchId != null) headers["X-Branch-Id"] = String(branchId);
  const res = await api.post(`${BASE}/leases/${encodeURIComponent(leaseId)}/abandon`, { reason }, { ...LIVE, headers });
  return res.data;
};

export const syncOfflineSales =async (records, { branchId } = {}) => {
  const headers = {};
  if (branchId != null) headers["X-Branch-Id"] = String(branchId);
  const res = await api.post(`${BASE}/sales`, { records }, { ...LIVE, headers, timeout: 60000 });
  return res.data;
};

// Supervisor review of held / blocked offline sales. The server checks each record against the
// request's branch, so the record's branch is sent explicitly.
const branchHeaders = (branchId) => (branchId != null ? { "X-Branch-Id": String(branchId) } : {});

export const getOfflineReviewQueue = async () => {
  const res = await api.get(`${BASE}/sales/review`, LIVE);
  return res.data;
};

export const getOfflineRecordStates = async (recordIds, { branchId } = {}) => {
  const res = await api.post(`${BASE}/sales/states`, { recordIds }, { ...LIVE, headers: branchHeaders(branchId) });
  return res.data;
};

export const postReviewedOfflineSale = async (recordId, reason, { branchId } = {}) => {
  const res = await api.post(`${BASE}/sales/${encodeURIComponent(recordId)}/post`, { reason },
    { ...LIVE, headers: branchHeaders(branchId), timeout: 60000 });
  return res.data;
};

export const resolveReviewedOfflineSale = async (recordId, reason, { branchId } = {}) => {
  const res = await api.post(`${BASE}/sales/${encodeURIComponent(recordId)}/resolve`, { reason },
    { ...LIVE, headers: branchHeaders(branchId) });
  return res.data;
};
