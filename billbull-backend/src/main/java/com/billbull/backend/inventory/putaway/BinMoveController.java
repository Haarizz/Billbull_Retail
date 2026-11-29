package com.billbull.backend.inventory.putaway;

import java.util.List;

import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import com.billbull.backend.security.ModulePermissionService;

/** Putaway out of RECEIVING and bin-to-bin moves inside one warehouse. */
@RestController
@RequestMapping("/api/bin-moves")
@PreAuthorize("isAuthenticated()")
public class BinMoveController {

    private static final String MODULE = "inventory.stock";

    private final BinMoveService service;
    private final ModulePermissionService modulePermissionService;

    public BinMoveController(BinMoveService service, ModulePermissionService modulePermissionService) {
        this.service = service;
        this.modulePermissionService = modulePermissionService;
    }

    /** Stock waiting in the warehouse's RECEIVING bin. */
    @GetMapping("/pending")
    public BinMoveDtos.BinContents pending(@RequestParam Long warehouseId) {
        modulePermissionService.requireCanView(MODULE);
        return service.pendingPutaway(warehouseId);
    }

    /** Receiving backlog per visible warehouse, with the overdue threshold (dashboard card). */
    @GetMapping("/receiving-summary")
    public BinMoveDtos.ReceivingOverview receivingSummary() {
        modulePermissionService.requireCanView(MODULE);
        return service.receivingOverview();
    }

    /** Movable stock in any bin. */
    @GetMapping("/bins/{binId}")
    public BinMoveDtos.BinContents binContents(@PathVariable Long binId) {
        modulePermissionService.requireCanView(MODULE);
        return service.binContents(binId);
    }

    /** Recent moves in a warehouse, newest first. */
    @GetMapping
    public List<BinMoveDtos.MoveResponse> history(@RequestParam Long warehouseId) {
        modulePermissionService.requireCanView(MODULE);
        return service.history(warehouseId);
    }

    @PostMapping
    public BinMoveDtos.MoveResponse move(@RequestBody BinMoveDtos.MoveRequest req) {
        modulePermissionService.requireCanCreate(MODULE);
        String username = SecurityContextHolder.getContext().getAuthentication() != null
                ? SecurityContextHolder.getContext().getAuthentication().getName()
                : null;
        return service.move(req, username);
    }
}
