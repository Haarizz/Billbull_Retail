package com.billbull.backend.purchase.grn;

import java.util.List;

import com.billbull.backend.security.AuditLogService;
import com.billbull.backend.security.ModulePermissionService;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import jakarta.validation.Valid;

@RestController
@RequestMapping("/api/grns")
@PreAuthorize("isAuthenticated()")
public class GrnController {

    private static final String MODULE = "purchases.grn";

    private final GrnService service;
    private final AuditLogService auditLogService;
    private final ModulePermissionService modulePermissionService;

    public GrnController(GrnService service, AuditLogService auditLogService,
                         ModulePermissionService modulePermissionService) {
        this.service = service;
        this.auditLogService = auditLogService;
        this.modulePermissionService = modulePermissionService;
    }

    @GetMapping
    public List<GrnListResponse> list() {
        modulePermissionService.requireCanView(MODULE);
        return service.list();
    }

    @GetMapping("/page")
    public com.billbull.backend.util.PageResponse<GrnListResponse> page(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "30") int size,
            @RequestParam(required = false) String search,
            @RequestParam(required = false) String status) {
        modulePermissionService.requireCanView(MODULE);
        return com.billbull.backend.util.PaginationUtil.paginate(service.list(), page, size, search, status);
    }

    @GetMapping("/{id}")
    public GrnDetailResponse get(@PathVariable Long id) {
        modulePermissionService.requireCanView(MODULE);
        return service.get(id);
    }

    @PostMapping
    @PreAuthorize("isAuthenticated()")
    public GrnDetailResponse create(@RequestBody @Valid GrnSaveRequest req) {
        modulePermissionService.requireCanCreate(MODULE);
        return service.saveOrUpdate(null, req);
    }

    @PutMapping("/{id}")
    @PreAuthorize("isAuthenticated()")
    public GrnDetailResponse update(
            @PathVariable Long id,
            @RequestBody @Valid GrnSaveRequest req) {
        modulePermissionService.requireCanEdit(MODULE);
        return service.saveOrUpdate(id, req);
    }

    @DeleteMapping("/{id}")
    @PreAuthorize("hasRole('ADMIN')")
    public void delete(@PathVariable Long id) {
        modulePermissionService.requireCanEdit(MODULE);
        service.delete(id);
    }

    /** Where each line would be put away, for the GRN editor. Read-only. */
    @PostMapping("/location-preview")
    public com.billbull.backend.inventory.warehouse.ReceivingLocationPreview.Response locationPreview(
            @RequestBody com.billbull.backend.inventory.warehouse.ReceivingLocationPreview.Request req) {
        modulePermissionService.requireCanView(MODULE);
        return service.previewLocations(req);
    }

    /* QC FLOW */

    @PostMapping("/{id}/submit-qc")
    @PreAuthorize("isAuthenticated()")
    public void submitQc(@PathVariable Long id) {
        modulePermissionService.requireCanEdit(MODULE);
        service.submitQc(id);
    }

    @PostMapping("/{id}/approve-qc")
    @PreAuthorize("isAuthenticated()")
    public void approveQc(@PathVariable Long id,
            @RequestBody(required = false) java.util.Map<String, String> payload) {
        modulePermissionService.requireCanEdit(MODULE);
        service.approveQc(id, payload != null ? payload.get("remarks") : null);
    }

    /** QC rejection sends the GRN back to DRAFT for correction; body {"remarks": "..."} is required. */
    @PostMapping("/{id}/reject-qc")
    @PreAuthorize("isAuthenticated()")
    public void rejectQc(@PathVariable Long id,
            @RequestBody(required = false) java.util.Map<String, String> payload) {
        modulePermissionService.requireCanEdit(MODULE);
        service.rejectQc(id, payload != null ? payload.get("remarks") : null);
    }

    /* STOCK POST — ONLY HERE */

    @PostMapping("/{id}/post")
    @PreAuthorize("isAuthenticated()")
    public void post(@PathVariable Long id, @RequestBody(required = false) GrnPostRequest req) {
        modulePermissionService.requireCanEdit(MODULE);
        service.postGrn(id, req);
    }
}
