import api from "@billbull/shared/api/axiosConfig";

// A product's home bin in each warehouse (backend: ProductHomeBinController).
// Rows: [{ warehouseId, warehouseName, binId, binLabel, primary }]

export const getProductHomeBins = async (productId) => {
  const res = await api.get(`/api/products/${productId}/home-bins`);
  return res.data;
};

/** binId = null clears the home bin in that warehouse. Returns the updated rows. */
export const setProductHomeBin = async (productId, warehouseId, binId) => {
  const res = await api.put(`/api/products/${productId}/home-bins/${warehouseId}`, { binId: binId ?? null });
  return res.data;
};
