package com.billbull.backend.sales.delivery;

import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import com.billbull.backend.inventory.batch.BatchSelectionRequest;
import com.billbull.backend.security.ModulePermissionService;
import com.billbull.backend.settings.email.DocumentEmailSender;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/delivery-notes")
@PreAuthorize("isAuthenticated()")
public class DeliveryNoteController {

    private static final String MODULE = "sales.delivery";

    private final DeliveryNoteService service;
    private final DocumentEmailSender emailSender;
    private final ModulePermissionService modulePermissionService;

    public DeliveryNoteController(DeliveryNoteService service, DocumentEmailSender emailSender,
                                  ModulePermissionService modulePermissionService) {
        this.service = service;
        this.emailSender = emailSender;
        this.modulePermissionService = modulePermissionService;
    }

    // QA-040: send the DN email using the frontend-rendered HTML body.
    // Checked before the try: the catch-all below would turn the denial into a 500.
    @PostMapping("/{id}/send-email")
    @SuppressWarnings("unchecked")
    public ResponseEntity<?> sendEmail(@PathVariable Long id,
                                       @RequestBody(required = false) Map<String, Object> body) {
        modulePermissionService.requireCanView(MODULE);
        try {
            String toEmail = body != null ? (String) body.get("toEmail") : null;
            String subject = body != null ? (String) body.get("subject") : null;
            String htmlBody = body != null ? (String) body.get("htmlBody") : null;
            List<Map<String, String>> inlineAttachments = body != null
                    ? (List<Map<String, String>>) body.get("inlineAttachments")
                    : null;

            DeliveryNoteResponse dn = service.get(id);
            String num = dn != null && dn.dnNumber != null ? dn.dnNumber : ("DN-" + id);
            if (subject == null || subject.isBlank()) {
                subject = "Delivery Note " + num + " from " + emailSender.getFromName();
            }
            // pdfHtml is the print HTML; the attachment is named from the stored number.
            DocumentEmailSender.PdfAttachment pdf = DocumentEmailSender.PdfAttachment.fromRequest(
                    body, num, "Delivery-Note-" + id);
            emailSender.send(toEmail, subject, htmlBody, inlineAttachments, null, pdf);
            return ResponseEntity.ok(Map.of("message", "Email sent successfully to " + toEmail));
        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(e.getMessage());
        } catch (org.springframework.web.server.ResponseStatusException e) {
            // Branch scope (403) and ownership (404) from the document lookup keep their status.
            throw e;
        } catch (Exception e) {
            return ResponseEntity.internalServerError().body("Failed to send email: " + e.getMessage());
        }
    }

    @GetMapping
    public List<DeliveryNoteResponse> list() {
        modulePermissionService.requireCanView(MODULE);
        return service.list();
    }

    @GetMapping("/page")
    public com.billbull.backend.util.PageResponse<DeliveryNoteResponse> page(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "30") int size,
            @RequestParam(required = false) String search,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String fromDate,
            @RequestParam(required = false) String toDate) {
        boolean ranged = fromDate != null || toDate != null;
        return service.page(
                ranged ? (fromDate != null ? java.time.LocalDate.parse(fromDate) : java.time.LocalDate.of(2000, 1, 1)) : null,
                ranged ? (toDate != null ? java.time.LocalDate.parse(toDate) : java.time.LocalDate.now()) : null,
                page, size, search, status);
    }

    @GetMapping("/next-number")
    public Map<String, String> getNextNumber() {
        return Map.of("dnNumber", service.generateDeliveryNoteNumber());
    }

    @GetMapping("/uninvoiced/{customerCode}")
    public List<DeliveryNoteResponse> getUninvoiced(@PathVariable String customerCode) {
        return service.getUninvoicedForCustomer(customerCode);
    }

    @GetMapping("/{id}")
    public DeliveryNoteResponse get(@PathVariable Long id) {
        return service.get(id);
    }

    @PostMapping
    public DeliveryNoteResponse create(@RequestBody DeliveryNoteRequest req) {
        modulePermissionService.requireCanCreate(MODULE);
        return service.create(req);
    }

    @PutMapping("/{id}")
    public DeliveryNoteResponse update(
            @PathVariable Long id,
            @RequestBody DeliveryNoteRequest req) {
        modulePermissionService.requireCanEdit(MODULE);
        return service.update(id, req);
    }

    @DeleteMapping("/{id}")
    @PreAuthorize("hasRole('ADMIN')")
    public void delete(@PathVariable Long id) {
        service.delete(id);
    }

    // Dispatch / deliver / cancel move stock and (on delivery) post revenue and COGS, so they
    // need the same edit permission as changing the note; previously any signed-in user could.

    @PostMapping("/{id}/dispatch")
    @PreAuthorize("isAuthenticated()")
    public DeliveryNoteResponse dispatch(@PathVariable Long id) {
        modulePermissionService.requireCanEdit(MODULE);
        return service.markDispatched(id);
    }

    @PostMapping("/{id}/deliver")
    @PreAuthorize("isAuthenticated()")
    public DeliveryNoteResponse deliver(
            @PathVariable Long id,
            @RequestParam(required = false) String receivedBy,
            @RequestParam(required = false) String remarks) {
        modulePermissionService.requireCanEdit(MODULE);
        return service.markDelivered(id, receivedBy, remarks);
    }

    @PostMapping("/{id}/advance-status")
    @PreAuthorize("isAuthenticated()")
    public DeliveryNoteResponse advanceStatus(
            @PathVariable Long id,
            @RequestParam(required = false) String receivedBy) {
        modulePermissionService.requireCanEdit(MODULE);
        return service.advanceStatus(id, receivedBy);
    }

    /** Cancels a note. A reason is required (400 without one); an already-cancelled note is 409. */
    @PostMapping("/{id}/cancel")
    @PreAuthorize("isAuthenticated()")
    public DeliveryNoteResponse cancel(@PathVariable Long id, @RequestBody(required = false) RemarksRequest request) {
        modulePermissionService.requireCanEdit(MODULE);
        String reason = request != null ? request.remarks : null;
        if (reason == null || reason.isBlank()) {
            throw new IllegalArgumentException("A reason is required to cancel a delivery note.");
        }
        return service.cancel(id, reason);
    }

    public static class RemarksRequest {
        public String remarks;
    }

    @PostMapping("/{dnId}/items/{itemId}/batch-selection")
    @PreAuthorize("isAuthenticated()")
    public DeliveryNoteResponse saveBatchSelection(
            @PathVariable Long dnId,
            @PathVariable Long itemId,
            @RequestBody BatchSelectionRequest request) {
        return service.saveBatchSelection(dnId, itemId, request);
    }

    @DeleteMapping("/{dnId}/items/{itemId}/batch-selection")
    @PreAuthorize("isAuthenticated()")
    public DeliveryNoteResponse deleteBatchSelection(
            @PathVariable Long dnId,
            @PathVariable Long itemId) {
        return service.deleteBatchSelection(dnId, itemId);
    }
}
