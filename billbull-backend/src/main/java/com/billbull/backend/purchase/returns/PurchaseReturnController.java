package com.billbull.backend.purchase.returns;

import com.billbull.backend.security.AuditLogService;
import com.billbull.backend.security.ModulePermissionService;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/**
 * Goods Return Voucher (GRV) API. {@code /api/purchase/returns} is the path the earlier
 * debit-note skeleton used and stays as an alias.
 */
@RestController
@RequestMapping({"/api/purchase/grv", "/api/purchase/returns"})
@PreAuthorize("isAuthenticated()")
public class PurchaseReturnController {

    static final String MODULE = "purchases.grv";

    private final PurchaseReturnService service;
    private final ModulePermissionService modulePermissionService;
    private final AuditLogService auditLogService;

    public PurchaseReturnController(PurchaseReturnService service,
                                    ModulePermissionService modulePermissionService,
                                    AuditLogService auditLogService) {
        this.service = service;
        this.modulePermissionService = modulePermissionService;
        this.auditLogService = auditLogService;
    }

    @GetMapping
    public List<GrvListResponse> list(@RequestParam(required = false) String status) {
        modulePermissionService.requireCanView(MODULE);
        return service.list(status);
    }

    @GetMapping("/{id}")
    public GrvDetailResponse get(@PathVariable Long id) {
        modulePermissionService.requireCanView(MODULE);
        return service.get(id);
    }

    @GetMapping("/reasons")
    public List<Map<String, String>> reasons() {
        modulePermissionService.requireCanView(MODULE);
        return service.reasons();
    }

    @GetMapping("/next-number")
    public Map<String, String> nextNumber() {
        modulePermissionService.requireCanView(MODULE);
        return Map.of("grvNumber", service.previewNumber());
    }

    /** Posted GRNs / stock-receiving purchase invoices that goods can go back against. */
    @GetMapping("/sources")
    public List<GrvSourceResult> sources(@RequestParam(required = false) String q,
                                         @RequestParam(required = false) Long vendorId,
                                         @RequestParam(required = false) String type) {
        modulePermissionService.requireCanView(MODULE);
        return service.searchSources(q, vendorId, type);
    }

    @GetMapping("/eligibility")
    public GrvEligibilityResponse eligibility(@RequestParam GrvSourceType sourceType,
                                              @RequestParam Long sourceId,
                                              @RequestParam(required = false) Long excludeGrvId) {
        modulePermissionService.requireCanView(MODULE);
        return service.eligibility(sourceType, sourceId, excludeGrvId);
    }

    @PostMapping
    public GrvDetailResponse create(@RequestBody GrvSaveRequest req) {
        modulePermissionService.requireCanCreate(MODULE);
        GrvDetailResponse out = service.create(req);
        audit("CREATE", out, "Draft GRV against " + out.sourceNumber);
        return out;
    }

    @PutMapping("/{id}")
    public GrvDetailResponse update(@PathVariable Long id, @RequestBody GrvSaveRequest req) {
        modulePermissionService.requireCanEdit(MODULE);
        GrvDetailResponse out = service.update(id, req);
        audit("UPDATE", out, "Draft GRV edited");
        return out;
    }

    /** Takes the goods out of stock and posts the debit note / GRN-clearing journal. */
    @PostMapping("/{id}/post")
    public GrvDetailResponse post(@PathVariable Long id) {
        modulePermissionService.requireCanEdit(MODULE);
        GrvDetailResponse out = service.post(id);
        audit("POST", out, out.settlementMode + " " + out.grandTotal + " (journal " + out.journalReference + ")");
        return out;
    }

    @PostMapping("/{id}/cancel")
    public GrvDetailResponse cancel(@PathVariable Long id, @RequestBody(required = false) Map<String, String> body) {
        modulePermissionService.requireCanEdit(MODULE);
        GrvDetailResponse out = service.cancel(id, body != null ? body.get("reason") : null);
        audit("CANCEL", out, out.statusReason);
        return out;
    }

    /** Puts the goods back into stock and posts the mirror-image journal. Reason required. */
    @PostMapping("/{id}/reverse")
    public GrvDetailResponse reverse(@PathVariable Long id, @RequestBody(required = false) Map<String, String> body) {
        modulePermissionService.requireCanDelete(MODULE);
        GrvDetailResponse out = service.reverse(id, body != null ? body.get("reason") : null);
        audit("REVERSE", out, out.statusReason);
        return out;
    }

    private void audit(String action, GrvDetailResponse grv, String details) {
        try {
            auditLogService.logDomainEvent("GRV", grv.id != null ? String.valueOf(grv.id) : null, action,
                    grv.grvNumber + (details != null ? " — " + details : ""));
        } catch (RuntimeException ignored) {
            // Auditing is best-effort here; the voucher itself is already committed.
        }
    }
}
