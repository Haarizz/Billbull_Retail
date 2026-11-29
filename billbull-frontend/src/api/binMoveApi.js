import api from "@billbull/shared/api/axiosConfig";

// Putaway out of a warehouse's Receiving area, and bin-to-bin moves inside one warehouse.
// Backend: inventory.putaway.BinMoveController (/api/bin-moves).

/** Stock waiting in the warehouse's Receiving bin: { warehouseId, binId, binLabel, receiving, locationControl, rows }. */
export const getPendingPutaway = async (warehouseId) => {
  const res = await api.get("/api/bin-moves/pending", { params: { warehouseId } });
  return res.data;
};

/** Movable stock in any bin (same shape as getPendingPutaway). */
export const getBinContents = async (binId) => {
  const res = await api.get(`/api/bin-moves/bins/${binId}`);
  return res.data;
};

/** Recent moves in a warehouse, newest first. */
export const getBinMoveHistory = async (warehouseId) => {
  const res = await api.get("/api/bin-moves", { params: { warehouseId } });
  return res.data;
};

/**
 * payload: { warehouseId, remarks, lines: [{ productId, batchNumber, serialNumber, expiryDate,
 *            quantity, fromBinId, toBinId, setAsHomeBin }] }
 */
export const createBinMove = async (payload) => {
  const res = await api.post("/api/bin-moves", payload);
  return res.data;
};

/** Receiving backlog per visible warehouse: { alertDays, warehouses: [{ warehouseId, warehouseName,
 *  lines, units, overdueLines, overdueUnits, oldestDays }] }. */
export const getReceivingSummary = async () => {
  const res = await api.get("/api/bin-moves/receiving-summary");
  return res.data;
};
