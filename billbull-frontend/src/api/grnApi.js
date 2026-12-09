import api from "@billbull/shared/api/axiosConfig";

// ================= GRN =================

export const getGrns = async () => {
  const res = await api.get("/api/grns");
  return res.data;
};

export const getGrnsPage = async ({ page = 0, size = 30, search = "", status = "" } = {}) => {
  const res = await api.get("/api/grns/page", { params: { page, size, search, status } });
  return res.data;
};

export const getGrnById = async (id) => {
  const res = await api.get(`/api/grns/${id}`);
  return res.data;
};

export const createGrn = async (payload) => {
  const res = await api.post("/api/grns", payload);
  return res.data;
};

export const updateGrn = async (id, payload) => {
  const res = await api.put(`/api/grns/${id}`, payload);
  return res.data;
};

export const deleteGrn = async (id) => {
  return api.delete(`/api/grns/${id}`);
};

export const submitGrnForQc = async (id) => {
  return api.post(`/api/grns/${id}/submit-qc`);
};

// QC approval (QC_PENDING -> QC_COMPLETED); remarks are optional.
export const approveGrnQc = async (id, remarks = "") => {
  return api.post(`/api/grns/${id}/approve-qc`, { remarks });
};

// QC rejection sends the GRN back to DRAFT for correction; a reason is required.
export const rejectGrnQc = async (id, remarks) => {
  return api.post(`/api/grns/${id}/reject-qc`, { remarks });
};

// Where each line would be put away under the warehouse's location control. Read-only.
// payload: { warehouseId, headerBinId, lines: [{ key, productId, binId }] }
// returns: { warehouseId, locationControl, receivingBinId, lines: [{ key, productId, binId,
//            binCode, binName, zoneName, locatorName, source }] }
export const previewGrnLocations = async (payload) => {
  const res = await api.post("/api/grns/location-preview", payload);
  return res.data;
};

export const postGrn = async (id, binMappings = null) => {
  // Always send a JSON body (even empty {}) to avoid axios defaulting to
  // application/x-www-form-urlencoded which Spring rejects on @RequestBody endpoints
  const payload = binMappings ? { binMappings } : {};
  return api.post(`/api/grns/${id}/post`, payload);
};
