package com.billbull.backend.inventory.warehouse;

import java.util.List;

import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import com.billbull.backend.security.ModulePermissionService;

/** A product's home bin in each warehouse. */
@RestController
@RequestMapping("/api/products/{productId}/home-bins")
@PreAuthorize("isAuthenticated()")
public class ProductHomeBinController {

    private static final String MODULE = "inventory.product";

    public record SetHomeBinRequest(Long binId) {
    }

    private final ProductHomeBinService service;
    private final ModulePermissionService modulePermissionService;

    public ProductHomeBinController(ProductHomeBinService service, ModulePermissionService modulePermissionService) {
        this.service = service;
        this.modulePermissionService = modulePermissionService;
    }

    @GetMapping
    public List<ProductHomeBinService.HomeBinView> list(@PathVariable Long productId) {
        modulePermissionService.requireCanView(MODULE);
        return service.list(productId);
    }

    /** Body { binId } sets the home bin in that warehouse; { binId: null } clears it. */
    @PutMapping("/{warehouseId}")
    public List<ProductHomeBinService.HomeBinView> set(
            @PathVariable Long productId,
            @PathVariable Long warehouseId,
            @RequestBody(required = false) SetHomeBinRequest req) {
        modulePermissionService.requireCanEdit(MODULE);
        return service.set(productId, warehouseId, req != null ? req.binId() : null);
    }
}
