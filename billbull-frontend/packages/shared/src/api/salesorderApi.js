import api from "./axiosConfig";

const BASE_URL = "/api/sales/sales-orders";

// QA-040: send the designed-template SO email.
export const sendSalesOrderEmail = async (
  id,
  { toEmail = "", subject = "", htmlBody = "", inlineAttachments = [], pdfHtml } = {}
) => {
  try {
    const res = await api.post(`${BASE_URL}/${id}/send-email`, {
      toEmail, subject, htmlBody, inlineAttachments, pdfHtml,
    });
    return res.data;
  } catch (err) {
    // Plain-text bodies from the send-email handlers; JSON { message } from the global handler.
    const data = err?.response?.data;
    throw new Error((typeof data === "string" && data) || data?.message || "Failed to send email");
  }
};

// --------------------
// GET ALL SALES ORDERS
// --------------------
export const getAllSalesOrders = async () => {
  const res = await api.get(BASE_URL);
  return res.data;
};

export const getSalesOrdersPage = async ({ page = 0, size = 30, search = "", status = "", fromDate, toDate } = {}) => {
  const res = await api.get(`${BASE_URL}/page`, { params: { page, size, search, status, fromDate, toDate } });
  return res.data;
};

export const getSalesOrderStats = async () => {
  const res = await api.get(`${BASE_URL}/stats`);
  return res.data;
};

// --------------------
// GET BY ID
// --------------------
export const getSalesOrderById = async (id) => {
  const res = await api.get(`${BASE_URL}/${id}`);
  return res.data;
};

/**
 * QA-032: Receipt Vouchers linked to a Sales Order (advance receipts).
 * Returns an array, ordered newest-first.
 */
export const getSalesOrderReceiptVouchers = async (id) => {
  const res = await api.get(`${BASE_URL}/${id}/receipt-vouchers`);
  return Array.isArray(res.data) ? res.data : [];
};

export const getNextSalesOrderNumber = async () => {
  const res = await api.get(`${BASE_URL}/next-number`);
  return res.data.soNumber;
};

// --------------------
// CREATE OR UPDATE
// --------------------
export const saveSalesOrder = async (payload) => {
  const res = await api.post(BASE_URL, payload);
  return res.data;
};

// --------------------
// DELETE
// --------------------
export const deleteSalesOrder = async (id) => {
  await api.delete(`${BASE_URL}/${id}`);
};

// --------------------
// UPDATE STATUS
// --------------------
// Legacy: the backend now accepts only CONFIRMED and CANCELLED here (the till cancels through
// it); every other status is set by payments, delivery notes and invoices.
export const updateSalesOrderStatus = async (id, status) => {
  const res = await api.put(
    `${BASE_URL}/${id}/status`,
    null,
    { params: { status } }
  );
  return res.data;
};

// Confirm a draft: stock check, batch picks and reservation (409 if not a draft).
export const confirmSalesOrder = async (id) => {
  const res = await api.post(`${BASE_URL}/${id}/confirm`);
  return res.data;
};

// Cancel an order not yet delivered or invoiced. Reason required (400); a live delivery note,
// an advance still held, or a delivered/invoiced order are refused (409).
export const cancelSalesOrder = async (id, reason) => {
  const res = await api.post(`${BASE_URL}/${id}/cancel`, { remarks: reason ?? null });
  return res.data;
};

export const saveSalesOrderBatchSelection = async (orderId, itemId, payload) => {
  const res = await api.post(`${BASE_URL}/${orderId}/items/${itemId}/batch-selection`, payload);
  return res.data;
};

export const clearSalesOrderBatchSelection = async (orderId, itemId) => {
  const res = await api.delete(`${BASE_URL}/${orderId}/items/${itemId}/batch-selection`);
  return res.data;
};

// --------------------
// UPLOAD ATTACHMENT
// --------------------
export const uploadSalesOrderAttachment = async (id, file) => {
  const formData = new FormData();
  formData.append("file", file);

  const res = await api.post(`${BASE_URL}/${id}/attachments`, formData, {
    headers: {
      "Content-Type": "multipart/form-data",
    },
  });
  return res.data;
};
