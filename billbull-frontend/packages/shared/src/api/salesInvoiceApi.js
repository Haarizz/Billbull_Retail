import api from "./axiosConfig";

const BASE_URL = "/api/sales/invoices";

export const getSalesInvoiceStats = async () => {
  const res = await api.get(`${BASE_URL}/stats`);
  return res.data;
};

// QA-040: ship a designed-template HTML body + CID inline attachments to the
// backend, which forwards via JavaMail. htmlBody empty → backend rejects.
// pdfKind "POS_RECEIPT" (the till's Email Receipt) only changes the attachment name.
export const sendSalesInvoiceEmail = async (
  id,
  { toEmail = "", subject = "", htmlBody = "", inlineAttachments = [], pdfHtml, pdfKind } = {}
) => {
  try {
    const res = await api.post(`${BASE_URL}/${id}/send-email`, {
      toEmail, subject, htmlBody, inlineAttachments, pdfHtml, pdfKind,
    });
    return res.data;
  } catch (err) {
    // Plain-text bodies from the send-email handlers; JSON { message } from the global handler.
    const data = err?.response?.data;
    throw new Error((typeof data === "string" && data) || data?.message || "Failed to send email");
  }
};

// --------------------
// GET ALL SALES INVOICES
// --------------------
export const getAllSalesInvoices = async () => {
    const res = await api.get(BASE_URL);
    return res.data;
};

export const getSalesInvoicesPage = async ({ page = 0, size = 30, search = "", status = "", fromDate, toDate } = {}) => {
    const res = await api.get(`${BASE_URL}/page`, { params: { page, size, search, status, fromDate, toDate } });
    return res.data;
};

// --------------------
// GET BY ID
// --------------------
export const getSalesInvoiceById = async (id) => {
    const res = await api.get(`${BASE_URL}/${id}`);
    return res.data;
};

// --------------------
// CREATE OR UPDATE
// --------------------
export const saveSalesInvoice = async (payload) => {
    const res = await api.post(BASE_URL, payload);
    return res.data;
};

// --------------------
// DELETE
// --------------------
export const deleteSalesInvoice = async (id) => {
    await api.delete(`${BASE_URL}/${id}`);
};

// --------------------
// GET NEXT INVOICE NUMBER
// --------------------
export const getNextInvoiceNumber = async () => {
    const res = await api.get(`${BASE_URL}/next-number`);
    return res.data.invoiceNumber;
};

// --------------------
// UPDATE STATUS
// --------------------
// Legacy: the backend now accepts only CANCELLED here (with a reason); use cancelSalesInvoice.
export const updateInvoiceStatus = async (id, status) => {
    const res = await api.put(
        `${BASE_URL}/${id}/status`,
        null,
        { params: { status } }
    );
    return res.data;
};

// Cancel an invoice with a required reason (400 without one). A draft is withdrawn; a confirmed
// invoice has its ledger and delivery note reversed. Refused (409) when it has payments, returns,
// was sold at the till, invoices an order or delivery note, or its business day is closed.
export const cancelSalesInvoice = async (id, reason) => {
    const res = await api.post(`${BASE_URL}/${id}/cancel`, { remarks: reason ?? null });
    return res.data;
};

export const saveSalesInvoiceBatchSelection = async (invoiceId, itemId, payload) => {
    const res = await api.post(`${BASE_URL}/${invoiceId}/items/${itemId}/batch-selection`, payload);
    return res.data;
};

export const clearSalesInvoiceBatchSelection = async (invoiceId, itemId) => {
    const res = await api.delete(`${BASE_URL}/${invoiceId}/items/${itemId}/batch-selection`);
    return res.data;
};

// --------------------
// RECORD PAYMENT
// --------------------
export const recordInvoicePayment = async (id, amount) => {
    const payload = typeof amount === 'object' && amount !== null ? amount : { amount };
    const endpoint = payload.paymentMode || payload.paymentReference || payload.paymentDate
        ? `${BASE_URL}/${id}/payment-detailed`
        : `${BASE_URL}/${id}/payment`;
    const res = await api.post(endpoint, payload);
    return res.data;
};

// --------------------
// GET ITEM PRICE HISTORY
// --------------------
export const getItemPriceHistory = async (itemCode, customerCode, abortSignal) => {
    try {
        const res = await api.get(`${BASE_URL}/price-history/${encodeURIComponent(itemCode)}`, {
            params: { customerCode: customerCode || '' },
            signal: abortSignal
        });
        return res.data;
    } catch (error) {
        if (error.name === 'AbortError' || error.name === 'CanceledError' || error.code === 'ERR_CANCELED') {
            return null; // Return null intentionally to handle in UI
        }
        console.error("Failed to fetch item price history", error);
        throw error;
    }
};

// --------------------
// GET CUSTOMER OUTSTANDING BALANCE
// Returns { outstanding, invoiceOutstanding, openingBalance }
// --------------------
export const getCustomerOutstanding = async (customerCode) => {
    const res = await api.get(`${BASE_URL}/outstanding`, { params: { customerCode } });
    return res.data;
};
