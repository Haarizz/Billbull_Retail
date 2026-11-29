import api from "@billbull/shared/api/axiosConfig";

// Tenant-wide inventory settings (single row). PUT is a partial update: send only the keys
// you change, e.g. { defaultLocationControl: 'BIN_MANAGED' }.

export const getInventorySettings = async () => {
  const res = await api.get("/api/inventory/settings");
  return res.data;
};

export const updateInventorySettings = async (changes) => {
  const res = await api.put("/api/inventory/settings", changes);
  return res.data;
};
