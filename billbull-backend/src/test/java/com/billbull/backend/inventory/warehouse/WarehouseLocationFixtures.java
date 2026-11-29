package com.billbull.backend.inventory.warehouse;

import com.billbull.backend.inventory.product.Product;
import com.billbull.backend.inventory.product.ProductInventoryPolicy;

/** Warehouse → zone → locator → bin fixtures shared by location-control tests. */
public final class WarehouseLocationFixtures {

    private WarehouseLocationFixtures() {
    }

    public static Warehouse warehouse(Long id, String name) {
        Warehouse w = new Warehouse();
        w.setId(id);
        w.setName(name);
        return w;
    }

    /** A bin with its own zone and locator inside {@code warehouse}; ids derive from the bin id. */
    public static Bin bin(Long id, String code, Warehouse warehouse) {
        Zone zone = new Zone();
        zone.setId(id * 10);
        zone.setCode("Z-" + code);
        zone.setName("Zone " + code);
        zone.setWarehouse(warehouse);
        Locator locator = new Locator();
        locator.setId(id * 10 + 1);
        locator.setCode("L-" + code);
        locator.setName("Rack " + code);
        locator.setZone(zone);
        Bin bin = new Bin();
        bin.setId(id);
        bin.setCode(code);
        bin.setName("Bin " + code);
        bin.setStatus("Active");
        bin.setLocator(locator);
        return bin;
    }

    public static Product productWithHomeBin(Bin home) {
        Product product = new Product();
        ProductInventoryPolicy policy = new ProductInventoryPolicy();
        policy.setBin(home);
        product.setInventory(policy);
        return product;
    }
}
