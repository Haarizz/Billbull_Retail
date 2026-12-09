import api from "@billbull/shared/api/axiosConfig";

// ================= LPO =================

export const getLpos = async (status) => {
  const res = await api.get("/api/lpos", {
    params: status ? { status } : {},
  });
  return res.data;
};

export const getLposPage = async ({ page = 0, size = 30, search = "", status = "", dateFrom = "", dateTo = "", vendor = "" } = {}) => {
  const params = { page, size, search };
  if (status) params.status = status;
  if (dateFrom) params.dateFrom = dateFrom;
  if (dateTo) params.dateTo = dateTo;
  if (vendor) params.vendor = vendor;
  const res = await api.get("/api/lpos/page", { params });
  return res.data;
};

// Per-status counts. With no filters: all dates (tab badges). With filters: the same
// search/date/vendor narrowing as getLposPage, so summary cards match the list.
export const getLpoStatusCounts = async ({ search = "", dateFrom = "", dateTo = "", vendor = "" } = {}) => {
  const params = {};
  if (search) params.search = search;
  if (dateFrom) params.dateFrom = dateFrom;
  if (dateTo) params.dateTo = dateTo;
  if (vendor) params.vendor = vendor;
  const res = await api.get("/api/lpos/counts", { params });
  return res.data;
};

export const getLpoSuggestions = async () => {
  const res = await api.get("/api/lpos/suggestions");
  return res.data;
};

export const getLpoByNumber = async (lpoNumber) => {
  const res = await api.get(`/api/lpos/${lpoNumber}`);
  return res.data;
};

export const createLpo = async (payload) => {
  const res = await api.post("/api/lpos", payload);
  return res.data;
};

export const updateLpo = async (lpoNumber, payload) => {
  const res = await api.put(`/api/lpos/${lpoNumber}`, payload);
  return res.data;
};

export const submitLpoForApproval = async (id) => {
  return api.post(`/api/lpos/${id}/submit`);
};

// The approver is taken from the signed-in user on the server; remarks are optional.
export const approveLpo = async (id, remarks = "") => {
  return api.post(`/api/lpos/${id}/approve`, { remarks });
};

export const rejectLpo = async (id, remarks = "") => {
  return api.post(`/api/lpos/${id}/reject`, { remarks });
};

// Emails an approved LPO to the vendor: htmlBody is the message, pdfHtml the print
// HTML the server turns into the PDF attachment. An APPROVED LPO becomes
// SENT_TO_VENDOR unless markSent is false. Resolves { message, markedSent }.
export const sendLpoEmail = async (
  id,
  { toEmail = "", subject = "", htmlBody = "", inlineAttachments = [], pdfHtml, markSent = true } = {}
) => {
  try {
    const res = await api.post(`/api/lpos/${id}/send-email`, {
      toEmail, subject, htmlBody, inlineAttachments, pdfHtml, markSent,
    });
    return res.data;
  } catch (err) {
    const data = err?.response?.data;
    throw new Error((typeof data === "string" && data) || data?.message || "Failed to send email");
  }
};

// Marks an APPROVED LPO as sent to the vendor without emailing it.
export const markLpoSentToVendor = async (id) => {
  return api.post(`/api/lpos/${id}/send-to-vendor`);
};

export const deleteLpo = async (lpoNumber) => {
  await api.delete(`/api/lpos/${lpoNumber}`);
};
// ================= STOCK POST =================

export const postLpoStock = async (id) => {
  return api.post(`/api/lpos/${id}/post-stock`);
};

// ================= ADVANCE PAYMENT =================

export const createLpoAdvancePayment = async (id, payload) => {
  const res = await api.post(`/api/lpos/${id}/advance-payment`, payload);
  return res.data;
};

export const getLpoPaymentVouchers = async (id) => {
  const res = await api.get(`/api/lpos/${id}/payment-vouchers`);
  return res.data;
};

// Location control of the delivery warehouse (and line placements, if lines are sent). Read-only.
// payload: { warehouseId, headerBinId, lines: [{ key, productId, itemCode, binId }] }
export const previewLpoLocations = async (payload) => {
  const res = await api.post("/api/lpos/location-preview", payload);
  return res.data;
};
