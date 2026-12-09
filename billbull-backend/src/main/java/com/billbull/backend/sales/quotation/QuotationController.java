package com.billbull.backend.sales.quotation;

import java.io.IOException;
import java.io.UnsupportedEncodingException;
import java.util.List;
import java.util.Map;

import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.mail.MailException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.CrossOrigin;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import com.billbull.backend.security.AuditLogService;
import com.billbull.backend.security.ModulePermissionService;
import com.billbull.backend.settings.email.DocumentEmailSender;
import com.billbull.backend.settings.whatsapp.DocumentWhatsAppSender;
import com.billbull.backend.settings.whatsapp.WhatsAppApiException;
import com.billbull.backend.settings.whatsapp.WhatsAppDocumentType;
import com.billbull.backend.settings.whatsapp.WhatsAppMessageLog;
import com.billbull.backend.settings.whatsapp.WhatsAppTemplateParams;

@RestController
@RequestMapping("/api/sales/quotations")
@CrossOrigin(origins = "*")
public class QuotationController {

    private static final String MODULE = "sales.quotation";

    private final QuotationService service;
    private final AuditLogService auditLogService;
    private final ModulePermissionService permissionService;
    private final QuotationEmailService emailService;
    private final DocumentWhatsAppSender whatsAppSender;

    public QuotationController(QuotationService service,
                               AuditLogService auditLogService,
                               ModulePermissionService permissionService,
                               QuotationEmailService emailService,
                               DocumentWhatsAppSender whatsAppSender) {
        this.service = service;
        this.auditLogService = auditLogService;
        this.permissionService = permissionService;
        this.emailService = emailService;
        this.whatsAppSender = whatsAppSender;
    }

    // ---------------- PRODUCTS ----------------
    @GetMapping("/products-lookup")
    public ResponseEntity<List<SalesProductDTO>> getProductsForQuotation() {
        return ResponseEntity.ok(service.getProductsForSales());
    }

    // ---------------- CRUD ----------------
    @GetMapping("/next-qtn-no")
    public ResponseEntity<String> getNextQtnNo() {
        return ResponseEntity.ok(service.generateNextQuotationNo());
    }

    @GetMapping
    public ResponseEntity<List<Quotation>> getAll() {
        permissionService.requireCan(MODULE, "view");
        return ResponseEntity.ok(service.getAllQuotations());
    }

    @GetMapping("/stats")
    public ResponseEntity<Map<String, Object>> getStats() {
        return ResponseEntity.ok(service.getStats());
    }

    @GetMapping("/page")
    public ResponseEntity<com.billbull.backend.util.PageResponse<Quotation>> getPage(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "30") int size,
            @RequestParam(required = false) String search,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String fromDate,
            @RequestParam(required = false) String toDate) {
        permissionService.requireCan(MODULE, "view");
        boolean ranged = fromDate != null || toDate != null;
        return ResponseEntity.ok(service.getPage(
                ranged ? (fromDate != null ? java.time.LocalDate.parse(fromDate) : java.time.LocalDate.of(2000, 1, 1)) : null,
                ranged ? (toDate != null ? java.time.LocalDate.parse(toDate) : java.time.LocalDate.now()) : null,
                page, size, search, status));
    }

    @GetMapping("/{id}")
    public ResponseEntity<Quotation> getById(@PathVariable Long id) {
        return ResponseEntity.ok(service.getQuotationById(id));
    }

    @PostMapping
    public ResponseEntity<Quotation> save(@RequestBody Quotation quotation) {
        if (quotation.getId() == null) {
            permissionService.requireCan(MODULE, "create");
        } else {
            permissionService.requireCan(MODULE, "edit");
        }
        // Saving a quotation as Approved/Rejected is an approval decision, not an edit.
        if (service.isDecisionTransition(quotation)) {
            permissionService.requireCan(MODULE, "approve");
        }
        return ResponseEntity.ok(service.createOrUpdateQuotation(quotation));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable Long id) {
        permissionService.requireCan(MODULE, "edit");
        service.deleteQuotation(id);
        return ResponseEntity.ok().build();
    }

    // ---------------- STATUS UPDATE ----------------
    @PutMapping("/{id}/status")
    public ResponseEntity<?> updateStatus(
            @PathVariable Long id,
            @RequestParam String status) {
        
        permissionService.requireCan(MODULE, "approve");

        try {
            QuotationStatus enumStatus = QuotationStatus.valueOf(status);
            return ResponseEntity.ok(service.updateStatus(id, enumStatus, currentUsername()));

        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest()
                    .body("Invalid quotation status: " + status);

        } catch (IllegalStateException e) {
            return ResponseEntity.status(409)
                    .body(e.getMessage());
        }
    }

    // ---------------- APPROVAL WORKFLOW (Transaction Preview) ----------------
    // Strict transitions (409 when the quotation is not in the step's source status).

    /** DRAFT → PENDING_APPROVAL. */
    @PostMapping("/{id}/submit")
    public ResponseEntity<Quotation> submit(@PathVariable Long id) {
        permissionService.requireCan(MODULE, "edit");
        Quotation saved = service.submitForApproval(id, currentUsername());
        auditLogService.logDomainEvent("Quotation", String.valueOf(id), "SUBMITTED", saved.getQtnNo());
        return ResponseEntity.ok(saved);
    }

    /** PENDING_APPROVAL → APPROVED; body {"remarks": "..."} is optional. */
    @PostMapping("/{id}/approve")
    public ResponseEntity<Quotation> approve(@PathVariable Long id,
            @RequestBody(required = false) Map<String, String> payload) {
        permissionService.requireCan(MODULE, "approve");
        String remarks = payload != null ? payload.get("remarks") : null;
        Quotation saved = service.approve(id, currentUsername(), remarks);
        auditLogService.logDomainEvent("Quotation", String.valueOf(id), "APPROVED",
                saved.getQtnNo() + (remarks != null && !remarks.isBlank() ? " — " + remarks.trim() : ""));
        return ResponseEntity.ok(saved);
    }

    /** PENDING_APPROVAL → REJECTED; body {"remarks": "..."} (the reason) is required. */
    @PostMapping("/{id}/reject")
    public ResponseEntity<Quotation> reject(@PathVariable Long id,
            @RequestBody(required = false) Map<String, String> payload) {
        permissionService.requireCan(MODULE, "approve");
        String reason = payload != null ? payload.get("remarks") : null;
        Quotation saved = service.reject(id, currentUsername(), reason);
        auditLogService.logDomainEvent("Quotation", String.valueOf(id), "REJECTED",
                saved.getQtnNo() + " — " + saved.getRejectionReason());
        return ResponseEntity.ok(saved);
    }

    /** REJECTED / EXPIRED → DRAFT, so it can be corrected and resubmitted. */
    @PostMapping("/{id}/reopen")
    public ResponseEntity<Quotation> reopen(@PathVariable Long id) {
        permissionService.requireCan(MODULE, "edit");
        Quotation saved = service.reopen(id, currentUsername());
        auditLogService.logDomainEvent("Quotation", String.valueOf(id), "REOPENED", saved.getQtnNo());
        return ResponseEntity.ok(saved);
    }

    private static String currentUsername() {
        org.springframework.security.core.Authentication auth =
                org.springframework.security.core.context.SecurityContextHolder.getContext().getAuthentication();
        return auth != null ? auth.getName() : null;
    }

    // ---------------- STOCK CHECK (READ-ONLY) ----------------
    @GetMapping("/{id}/stock-check")
    public ResponseEntity<List<QuotationStockCheckDTO>> checkStock(
            @PathVariable Long id) {

        return ResponseEntity.ok(service.checkStockForApproval(id));
    }

    // ---------------- PRICE HISTORY ----------------
    @GetMapping("/history/item/{itemCode}")
    public ResponseEntity<List<QuotationHistoryDTO>> getItemPriceHistory(
            @PathVariable String itemCode) {
        return ResponseEntity.ok(service.getItemPriceHistory(itemCode));
    }

    // ---------------- ATTACHMENTS ----------------
    @PostMapping(value = "/{id}/attachments", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<?> uploadAttachment(
            @PathVariable Long id,
            @RequestParam("file") MultipartFile file) {

        try {
            return ResponseEntity.ok(service.uploadAttachment(id, file));
        } catch (IOException e) {
            return ResponseEntity.internalServerError()
                    .body("File upload failed");
        }
    }

    // ---------------- REVISIONS ----------------
    @PostMapping("/{id}/revise")
    public ResponseEntity<?> createRevision(
            @PathVariable Long id,
            @RequestBody String note) {

        try {
            return ResponseEntity.ok(service.createRevision(id, note));
        } catch (IllegalStateException e) {
            return ResponseEntity.badRequest().body(e.getMessage());
        } catch (Exception e) {
            return ResponseEntity.internalServerError()
                    .body("Failed to create revision");
        }
    }

    // ---------------- SEND EMAIL ----------------
    @PostMapping("/{id}/send-email")
    @SuppressWarnings("unchecked")
    public ResponseEntity<?> sendEmail(
            @PathVariable Long id,
            @RequestBody(required = false) Map<String, Object> body) {

        permissionService.requireCan(MODULE, "view");

        String toEmail = body != null ? (String) body.get("toEmail") : null;
        String subject = body != null ? (String) body.get("subject") : null;
        // QA-040: frontend pre-renders the email body from the same template
        // used by Print, then ships it here. If absent we fall back to the
        // legacy hand-built HTML in QuotationEmailService.
        String htmlBody = body != null ? (String) body.get("htmlBody") : null;
        // QA-040: <img> tags in the body reference cid:<id> — the actual
        // bytes are shipped here as base64 strings + content type, so we
        // attach them as MIME inline parts. Keeps the body under Gmail's
        // 102KB cap (data: URIs blow past it instantly).
        List<Map<String, String>> inlineAttachments = body != null
                ? (List<Map<String, String>>) body.get("inlineAttachments")
                : null;

        try {
            Quotation quotation = service.getQuotationById(id);
            // pdfHtml is the PRINT HTML (not the cid email body); the attachment is
            // named from the stored quotation number, never from the client.
            DocumentEmailSender.PdfAttachment pdf = DocumentEmailSender.PdfAttachment.fromRequest(
                    body, quotation.getQtnNo(), "Quotation-" + id);
            emailService.sendQuotationEmail(quotation, toEmail, subject, htmlBody, inlineAttachments, pdf);
            return ResponseEntity.ok(Map.of("message", "Email sent successfully to " +
                    (toEmail != null && !toEmail.isBlank() ? toEmail : quotation.getCustomerEmail())));

        } catch (IllegalArgumentException e) {
            return ResponseEntity.badRequest().body(e.getMessage());
        } catch (UnsupportedEncodingException | jakarta.mail.MessagingException
                 | MailException | IllegalStateException e) {
            // IllegalStateException: email disabled / not configured, or the PDF
            // attachment could not be generated — nothing was sent in either case.
            return ResponseEntity.internalServerError()
                    .body("Failed to send email: " + e.getMessage());
        }
    }

    // ---------------- SEND WHATSAPP ----------------
    /**
     * Sends the quotation PDF as a WhatsApp document via the Meta Cloud API.
     * Body: { toPhone (optional, defaults to the quotation's customer mobile), html (required —
     * the same print HTML the frontend sends to /api/documents/pdf, so the attachment matches
     * Download PDF exactly) }.
     */
    @PostMapping("/{id}/send-whatsapp")
    public ResponseEntity<?> sendWhatsApp(@PathVariable Long id, @RequestBody Map<String, Object> body) {
        permissionService.requireCan(MODULE, "view");
        try {
            Quotation quotation = service.getQuotationById(id);
            String toPhone = body.get("toPhone") instanceof String s && !s.isBlank() ? s : quotation.getCustomerMobile();
            WhatsAppMessageLog sent = whatsAppSender.send(new DocumentWhatsAppSender.SendRequest(
                    WhatsAppDocumentType.QUOTATION,
                    quotation.getId(),
                    quotation.getQtnNo(),
                    quotation.getBranchId(),
                    toPhone,
                    (String) body.get("html"),
                    quotation.getQtnNo(),
                    quotationTemplateParams(quotation)));
            return ResponseEntity.ok(sent);
        } catch (com.billbull.backend.document.DocumentPdfGuard.PdfRejectedException e) {
            // Server-side: the PDF could not be produced, so nothing was uploaded to Meta.
            return ResponseEntity.status(e.reason() == com.billbull.backend.document.DocumentPdfGuard.Reason.TOO_LARGE
                    ? org.springframework.http.HttpStatus.UNPROCESSABLE_ENTITY
                    : org.springframework.http.HttpStatus.INTERNAL_SERVER_ERROR).body(e.getMessage());
        } catch (IllegalArgumentException | IllegalStateException | WhatsAppApiException e) {
            return ResponseEntity.badRequest().body(e.getMessage());
        }
    }

    /**
     * Body variables of the "quotation_document" template, in order:
     * {{1}} customer name, {{2}} quotation no, {{3}} amount with currency, {{4}} valid-till date.
     * Changing this order requires re-approving the template in Meta — see
     * docs/whatsapp-business-api-integration-2026-10-01.md.
     */
    static List<String> quotationTemplateParams(Quotation q) {
        return List.of(
                WhatsAppTemplateParams.customerName(q.getCustomer(), q.getCustomerCode()),
                q.getQtnNo() == null ? "-" : q.getQtnNo(),
                WhatsAppTemplateParams.amount(q.getCurrency(), q.getTotalAmount()),
                WhatsAppTemplateParams.date(q.getValidTill(), "-"));
    }
}
