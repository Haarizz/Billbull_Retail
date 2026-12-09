import api from "@billbull/shared/api/axiosConfig";

// ================= GOODS RETURN VOUCHER (GRV) =================
// Goods sent back to a vendor against a posted GRN or a posted stock-receiving
// purchase invoice. Backend: purchase/returns (PurchaseReturnController).

const BASE = "/api/purchase/grv";

export const getGrvs = async (status) => {
  const res = await api.get(BASE, { params: status ? { status } : {} });
  return res.data;
};

export const getGrvById = async (id) => {
  const res = await api.get(`${BASE}/${id}`);
  return res.data;
};

export const getGrvReasons = async () => {
  const res = await api.get(`${BASE}/reasons`);
  return res.data;
};

export const getNextGrvNumber = async () => {
  const res = await api.get(`${BASE}/next-number`);
  return res.data?.grvNumber;
};

/** Posted GRNs / purchase invoices goods can be returned against. type: GRN | PURCHASE_INVOICE | "" */
export const searchGrvSources = async ({ q = "", vendorId, type } = {}) => {
  const params = { q };
  if (vendorId) params.vendorId = vendorId;
  if (type) params.type = type;
  const res = await api.get(`${BASE}/sources`, { params });
  return res.data;
};

/** Received lines with returnable quantities, serials and batches for one source. */
export const getGrvEligibility = async (sourceType, sourceId, excludeGrvId) => {
  const params = { sourceType, sourceId };
  if (excludeGrvId) params.excludeGrvId = excludeGrvId;
  const res = await api.get(`${BASE}/eligibility`, { params });
  return res.data;
};

export const createGrv = async (payload) => {
  const res = await api.post(BASE, payload);
  return res.data;
};

export const updateGrv = async (id, payload) => {
  const res = await api.put(`${BASE}/${id}`, payload);
  return res.data;
};

/** Takes the goods out of stock and posts the debit note / GRN-clearing journal. */
export const postGrv = async (id) => {
  const res = await api.post(`${BASE}/${id}/post`, {});
  return res.data;
};

export const cancelGrv = async (id, reason) => {
  const res = await api.post(`${BASE}/${id}/cancel`, { reason });
  return res.data;
};

/** Puts the goods back into stock and posts the mirror-image journal. */
export const reverseGrv = async (id, reason) => {
  const res = await api.post(`${BASE}/${id}/reverse`, { reason });
  return res.data;
};
