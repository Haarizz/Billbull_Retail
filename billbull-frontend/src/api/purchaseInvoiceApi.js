
import api from '@billbull/shared/api/axiosConfig';

export const getPostedPurchaseInvoices = async () => {
  try {
    const response = await api.get(`/api/purchase-invoices/posted-for-payment`);
    return response.data;
  } catch (error) {
    console.error("Error fetching posted purchase invoices", error);
    throw error;
  }
};

export const getInvoices = async () => {
  try {
    const response = await api.get(`/api/purchase-invoices`);
    return response.data;
  } catch (error) {
    console.error("Error fetching purchase invoices", error);
    throw error;
  }
};

export const getInvoicesPage = async ({ page = 0, size = 30, search = "", status = "" } = {}) => {
  try {
    const response = await api.get(`/api/purchase-invoices/page`, { params: { page, size, search, status } });
    return response.data;
  } catch (error) {
    console.error("Error fetching paged purchase invoices", error);
    throw error;
  }
};

export const getInvoiceById = async (id) => {
  try {
    const response = await api.get(`/api/purchase-invoices/${id}`);
    return response.data;
  } catch (error) {
    console.error("Error fetching purchase invoice details", error);
    throw error;
  }
};

export const createDraftInvoice = async (data) => {
  try {
    const response = await api.post(`/api/purchase-invoices/draft`, data);
    return response;
  } catch (error) {
    console.error("Error creating draft invoice", error);
    throw error;
  }
};

export const updateDraftInvoice = async (id, data) => {
  try {
    const response = await api.put(`/api/purchase-invoices/${id}`, data);
    return response;
  } catch (error) {
    console.error("Error updating draft invoice", error);
    throw error;
  }
};

export const submitInvoice = async (id) => {
  try {
    const response = await api.post(`/api/purchase-invoices/${id}/submit`);
    return response.data;
  } catch (error) {
    console.error("Error submitting invoice", error);
    throw error;
  }
};

// Approves and posts (stock + ledger). The approver is the signed-in user; remarks are optional.
export const approveInvoice = async (id, remarks = "") => {
  try {
    const response = await api.post(`/api/purchase-invoices/${id}/approve`, { remarks });
    return response.data;
  } catch (error) {
    console.error("Error approving invoice", error);
    throw error;
  }
};

// Sends a pending invoice back to DRAFT; a reason is required.
export const rejectInvoice = async (id, remarks) => {
  const response = await api.post(`/api/purchase-invoices/${id}/reject`, { remarks });
  return response.data;
};

// Deletes a DRAFT invoice (the server refuses any other status).
export const deleteInvoice = async (id) => {
  await api.delete(`/api/purchase-invoices/${id}`);
};

export const recordPayment = async (id, amount, paymentMode = 'BANK_TRANSFER', bankAccount = null, chequeDate = null, reference = null) => {
  try {
    let url = `/api/purchase-invoices/${id}/payment?amount=${amount}&paymentMode=${paymentMode}`;
    if (bankAccount) url += `&bankAccount=${encodeURIComponent(bankAccount)}`;
    if (chequeDate) url += `&chequeDate=${encodeURIComponent(chequeDate)}`;
    if (reference && String(reference).trim()) url += `&reference=${encodeURIComponent(String(reference).trim())}`;
    const response = await api.post(url);
    return response.data;
  } catch (error) {
    console.error("Error recording payment", error);
    throw error;
  }
};

export const createDraftFromGrn = async (grnId) => {
  try {
    const response = await api.get(`/api/purchase-invoices/draft/from-grn/${grnId}`);
    return response.data;
  } catch (error) {
    console.error("Error creating draft invoice from GRN", error);
    throw error;
  }
};

export const createDraftFromLpo = async (lpoId) => {
  try {
    const response = await api.get(`/api/purchase-invoices/draft/from-lpo/${lpoId}`);
    return response.data;
  } catch (error) {
    console.error("Error creating draft invoice from LPO", error);
    throw error;
  }
};

// Alias for PaymentVoucher.jsx
export const getPostedInvoicesForPayment = getPostedPurchaseInvoices;

// Where each line would be put away under the warehouse's location control. Read-only.
// payload: { warehouseId, headerBinId, lines: [{ key, productId, itemCode, binId }] }
export const previewPurchaseInvoiceLocations = async (payload) => {
  const res = await api.post("/api/purchase-invoices/location-preview", payload);
  return res.data;
};
