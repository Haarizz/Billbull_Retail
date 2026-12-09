package com.billbull.backend.purchase.lpo;

import com.billbull.backend.settings.email.DocumentEmailSender;
import java.util.List;
import java.util.Map;

import com.billbull.backend.purchase.payment.PaymentVoucher;
import com.billbull.backend.security.AuditLogService;
import com.billbull.backend.security.ModulePermissionService;

import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import jakarta.validation.Valid;

@RestController
@RequestMapping("/api/lpos")
public class LpoController {

    private static final String MODULE = "purchases.lpo";

    private final LpoService service;
    private final AuditLogService auditLogService;
    private final ModulePermissionService modulePermissionService;
    private final DocumentEmailSender emailSender;

    public LpoController(LpoService service, AuditLogService auditLogService,
                         ModulePermissionService modulePermissionService) {
        this(service, auditLogService, modulePermissionService, null);
    }

    @org.springframework.beans.factory.annotation.Autowired
    public LpoController(LpoService service, AuditLogService auditLogService,
                         ModulePermissionService modulePermissionService,
                         DocumentEmailSender emailSender) {
        this.service = service;
        this.auditLogService = auditLogService;
        this.modulePermissionService = modulePermissionService;
        this.emailSender = emailSender;
    }

    private LpoSuggestionService suggestionService;

    @org.springframework.beans.factory.annotation.Autowired(required = false)
    void setSuggestionService(LpoSuggestionService suggestionService) {
        this.suggestionService = suggestionService;
    }

    /* ================= SEND TO VENDOR ================= */

    /**
     * Emails the LPO to the vendor: the message as the body and the frontend's print HTML
     * ({@code pdfHtml}) as the PDF attachment, like the sales documents' send-email.
     * Only an approved LPO is sent. Unless {@code markSent} is false, an APPROVED LPO then
     * becomes SENT_TO_VENDOR (stamped EMAIL); the email is already out if that step fails.
     */
    @PostMapping("/{id}/send-email")
    @PreAuthorize("isAuthenticated()")
    @SuppressWarnings("unchecked")
    public ResponseEntity<?> sendEmail(@PathVariable Long id,
                                       @RequestBody(required = false) Map<String, Object> body,
                                       org.springframework.security.core.Authentication auth) {
        modulePermissionService.requireCanExport(MODULE);
        if (emailSender == null) {
            return ResponseEntity.internalServerError().body("Email is not configured on this server");
        }
        try {
            Lpo lpo = service.getForVendorEmail(id);
            String toEmail = body != null ? (String) body.get("toEmail") : null;
            String subject = body != null ? (String) body.get("subject") : null;
            String htmlBody = body != null ? (String) body.get("htmlBody") : null;
            List<Map<String, String>> inlineAttachments = body != null
                    ? (List<Map<String, String>>) body.get("inlineAttachments") : null;
            boolean markSent = body == null || !Boolean.FALSE.equals(body.get("markSent"));

            String num = lpo.getLpoNumber() != null ? lpo.getLpoNumber() : ("LPO-" + id);
            if (subject == null || subject.isBlank()) {
                subject = "Purchase Order " + num + " from " + emailSender.getFromNameForBranch(lpo.getBranchId());
            }
            DocumentEmailSender.PdfAttachment pdf = DocumentEmailSender.PdfAttachment.fromRequest(
                    body, num, "Purchase-Order-" + id);
            emailSender.send(toEmail, subject, htmlBody, inlineAttachments, lpo.getBranchId(), pdf);

            boolean statusChanged = false;
            String note = "";
            if (markSent) {
                try {
                    statusChanged = service.markSentToVendor(id, auth != null ? auth.getName() : null,
                            "EMAIL", toEmail);
                } catch (RuntimeException e) {
                    note = " (status not updated: " + e.getMessage() + ")";
                }
            }
            return ResponseEntity.ok(Map.of(
                    "message", "Email sent successfully to " + toEmail + note,
                    "markedSent", statusChanged));
        } catch (IllegalArgumentException | IllegalStateException e) {
            return ResponseEntity.badRequest().body(e.getMessage());
        } catch (org.springframework.web.server.ResponseStatusException e) {
            throw e;
        } catch (Exception e) {
            return ResponseEntity.internalServerError().body("Failed to send email: " + e.getMessage());
        }
    }

    /** Marks an APPROVED LPO as sent to the vendor without emailing it (handed over another way). */
    @PostMapping("/{id}/send-to-vendor")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<Void> markSentToVendor(@PathVariable Long id,
                                                 org.springframework.security.core.Authentication auth) {
        modulePermissionService.requireCanEdit(MODULE);
        if (!service.markSentToVendor(id, auth != null ? auth.getName() : null, "MANUAL", null)) {
            throw new IllegalStateException("This LPO has already been sent to the vendor");
        }
        return ResponseEntity.ok().build();
    }

    /* CREATE */
    @PostMapping
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<LpoDetailResponse> create(@RequestBody @Valid LpoRequest request) {
        modulePermissionService.requireCanCreate(MODULE);
        return ResponseEntity.ok(service.create(request));
    }

    /** Location control of the delivery warehouse and where each line would be put away. Read-only. */
    @PostMapping("/location-preview")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<com.billbull.backend.inventory.warehouse.ReceivingLocationPreview.Response> locationPreview(
            @RequestBody com.billbull.backend.inventory.warehouse.ReceivingLocationPreview.Request req) {
        modulePermissionService.requireCanView(MODULE);
        return ResponseEntity.ok(service.previewLocations(req));
    }

    /* READ LIST */
    @GetMapping
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<List<LpoListResponse>> list(
            @RequestParam(required = false) LpoStatus status) {
        modulePermissionService.requireCanView(MODULE);
        return ResponseEntity.ok(service.list(status));
    }

    @GetMapping("/page")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<com.billbull.backend.util.PageResponse<LpoListResponse>> page(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "30") int size,
            @RequestParam(required = false) String search,
            @RequestParam(required = false) LpoStatus status,
            @RequestParam(required = false) @org.springframework.format.annotation.DateTimeFormat(iso = org.springframework.format.annotation.DateTimeFormat.ISO.DATE) java.time.LocalDate dateFrom,
            @RequestParam(required = false) @org.springframework.format.annotation.DateTimeFormat(iso = org.springframework.format.annotation.DateTimeFormat.ISO.DATE) java.time.LocalDate dateTo,
            @RequestParam(required = false) String vendor) {
        modulePermissionService.requireCanView(MODULE);
        return ResponseEntity.ok(service.listPage(status, search, dateFrom, dateTo, vendor, page, size));
    }

    /**
     * The newest LPOs for one vendor, backing the global search details panel.
     *
     * <p>Guarded by {@code purchases.lpo} rather than {@code purchases.vendor}: seeing a
     * vendor record does not imply seeing its purchase orders, and the panel renders this
     * section's denial independently of the rest.
     */
    @GetMapping("/recent")
    public java.util.List<VendorRecentLpoResponse> recentForVendor(
            @RequestParam Long vendorId,
            @RequestParam(defaultValue = "5") int size) {
        modulePermissionService.requireCanView(MODULE);
        return service.getRecentForVendor(vendorId, size);
    }

    @GetMapping("/counts")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<Map<String, Long>> counts(
            @RequestParam(required = false) String search,
            @RequestParam(required = false) @org.springframework.format.annotation.DateTimeFormat(iso = org.springframework.format.annotation.DateTimeFormat.ISO.DATE) java.time.LocalDate dateFrom,
            @RequestParam(required = false) @org.springframework.format.annotation.DateTimeFormat(iso = org.springframework.format.annotation.DateTimeFormat.ISO.DATE) java.time.LocalDate dateTo,
            @RequestParam(required = false) String vendor) {
        modulePermissionService.requireCanView(MODULE);
        return ResponseEntity.ok(service.statusCounts(search, dateFrom, dateTo, vendor));
    }

    /* READ SINGLE */
    @GetMapping("/{lpoNumber}")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<LpoDetailResponse> getByNumber(
            @PathVariable String lpoNumber) {
        modulePermissionService.requireCanView(MODULE);
        return ResponseEntity.ok(service.getByNumber(lpoNumber));
    }

    /* UPDATE */
    @PutMapping("/{lpoNumber}")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<LpoDetailResponse> update(
            @PathVariable String lpoNumber,
            @RequestBody @Valid LpoRequest request) {
        modulePermissionService.requireCanEdit(MODULE);
        return ResponseEntity.ok(service.update(lpoNumber, request));
    }

    /* DELETE */
    @DeleteMapping("/{lpoNumber}")
    @PreAuthorize("hasRole('ADMIN')")
    public ResponseEntity<Void> delete(@PathVariable String lpoNumber) {
        modulePermissionService.requireCanEdit(MODULE);
        service.delete(lpoNumber);
        return ResponseEntity.noContent().build();
    }

    /* ================= WORKFLOW ================= */

    @PostMapping("/{id}/submit")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<Void> submit(@PathVariable Long id) {
        modulePermissionService.requireCanEdit(MODULE);
        service.submitForApproval(id);
        return ResponseEntity.ok().build();
    }

    @PostMapping("/{id}/approve")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<Void> approve(
            @PathVariable Long id,
            @RequestBody(required = false) java.util.Map<String, String> payload,
            org.springframework.security.core.Authentication auth) {
        modulePermissionService.requireCanEdit(MODULE);
        String username = auth.getName();
        List<String> roles = auth.getAuthorities().stream()
                .map(org.springframework.security.core.GrantedAuthority::getAuthority)
                .map(r -> r.replace("ROLE_", ""))
                .toList();

        String remarks = (payload != null) ? payload.get("remarks") : "";
        service.approve(id, username, roles, remarks);
        return ResponseEntity.ok().build();
    }

    @PostMapping("/{id}/reject")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<Void> reject(
            @PathVariable Long id,
            @RequestBody(required = false) java.util.Map<String, String> payload,
            org.springframework.security.core.Authentication auth) {
        modulePermissionService.requireCanEdit(MODULE);
        String username = auth.getName();
        List<String> roles = auth.getAuthorities().stream()
                .map(org.springframework.security.core.GrantedAuthority::getAuthority)
                .map(r -> r.replace("ROLE_", ""))
                .toList();

        String remarks = (payload != null) ? payload.get("remarks") : "";
        service.rejectById(id, username, roles, remarks);
        return ResponseEntity.ok().build();
    }

    @PostMapping("/{id}/revert")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<Void> revert(@PathVariable Long id) {
        modulePermissionService.requireCanEdit(MODULE);
        service.revertToDraft(id);
        return ResponseEntity.ok().build();
    }

    /* Auto-generated reorder suggestions, one per vendor (see LpoSuggestionService) */
    @GetMapping("/suggestions")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<List<LpoSuggestionResponse>> suggestions() {
        modulePermissionService.requireCanView(MODULE);
        return ResponseEntity.ok(suggestionService != null ? suggestionService.getSuggestions() : List.of());
    }

    @PostMapping("/{id}/post-stock")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<Void> postStock(@PathVariable Long id) {
        modulePermissionService.requireCanEdit(MODULE);
        service.postStockFromLpo(id);
        return ResponseEntity.ok().build();
    }

    /* ================= ADVANCE PAYMENT ================= */

    @PostMapping("/{id}/advance-payment")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<PaymentVoucher> createAdvancePayment(
            @PathVariable Long id,
            @RequestBody Map<String, Object> payload) {
        modulePermissionService.requireCanCreate(MODULE);
        try {
            return ResponseEntity.ok(service.createAdvancePayment(id, payload));
        } catch (Exception e) {
            e.printStackTrace();
            return ResponseEntity.badRequest().build();
        }
    }

    @GetMapping("/{id}/payment-vouchers")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<List<PaymentVoucher>> getPaymentVouchers(@PathVariable Long id) {
        modulePermissionService.requireCanView(MODULE);
        return ResponseEntity.ok(service.getAdvancePayments(id));
    }

}
