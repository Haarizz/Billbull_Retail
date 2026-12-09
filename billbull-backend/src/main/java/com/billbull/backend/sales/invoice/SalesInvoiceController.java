package com.billbull.backend.sales.invoice;

import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;
import com.billbull.backend.security.ModulePermissionService;
import com.billbull.backend.inventory.batch.BatchSelectionRequest;
import com.billbull.backend.settings.company.CompanyProfileService;
import com.billbull.backend.sales.settings.SalesSettingsService;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import com.billbull.backend.settings.email.DocumentEmailSender;
import com.billbull.backend.settings.whatsapp.DocumentWhatsAppSender;
import com.billbull.backend.settings.whatsapp.WhatsAppApiException;
import com.billbull.backend.settings.whatsapp.WhatsAppDocumentType;
import com.billbull.backend.settings.whatsapp.WhatsAppTemplateParams;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/sales/invoices")
@CrossOrigin
public class SalesInvoiceController {

    private final SalesInvoiceService service;
    private final InvoiceCustomerContactService customerContactService;
    private final ModulePermissionService modulePermissionService;
    private final DocumentEmailSender emailSender;
    private final SalespersonAttributionService salespersonAttributionService;
    private final DocumentWhatsAppSender whatsAppSender;
    private final CompanyProfileService companyProfileService;
    private final SalesSettingsService salesSettingsService;

    public SalesInvoiceController(SalesInvoiceService service,
                                  InvoiceCustomerContactService customerContactService,
                                  ModulePermissionService modulePermissionService,
                                  DocumentEmailSender emailSender,
                                  SalespersonAttributionService salespersonAttributionService,
                                  DocumentWhatsAppSender whatsAppSender,
                                  CompanyProfileService companyProfileService,
                                  SalesSettingsService salesSettingsService) {
        this.service = service;
        this.customerContactService = customerContactService;
        this.modulePermissionService = modulePermissionService;
        this.emailSender = emailSender;
        this.salespersonAttributionService = salespersonAttributionService;
        this.whatsAppSender = whatsAppSender;
        this.companyProfileService = companyProfileService;
        this.salesSettingsService = salesSettingsService;
    }

    /**
     * The newest invoices for one customer, backing the global search details panel.
     *
     * <p>A separate endpoint rather than a filter on the list read: the list returns the
     * full entity for every invoice in scope, which is the wrong shape and the wrong size
     * for a preview pane. {@code size} is clamped server-side.
     *
     * <p>Guarded by {@code sales.invoice}, not {@code sales.customer}: a user who may see
     * a customer does not automatically get to see that customer's invoices, and the
     * panel renders this section's denial on its own.
     */
    @GetMapping("/recent")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<List<CustomerRecentInvoiceResponse>> getRecentForCustomer(
            @RequestParam String customerCode,
            @RequestParam(defaultValue = "5") int size) {
        modulePermissionService.requireCanView("sales.invoice");
        return ResponseEntity.ok(service.getRecentInvoicesForCustomer(customerCode, size));
    }

    // QA-040: send the invoice email using the frontend-rendered HTML body
    // (same template as Print) + CID inline images.
    @PostMapping("/{id}/send-email")
    @PreAuthorize("isAuthenticated()")
    @SuppressWarnings("unchecked")
    public ResponseEntity<?> sendEmail(@PathVariable Long id,
                                       @RequestBody(required = false) Map<String, Object> body) {
        modulePermissionService.requireCanView("sales.invoice");
        try {
            String toEmail = body != null ? (String) body.get("toEmail") : null;
            String subject = body != null ? (String) body.get("subject") : null;
            String htmlBody = body != null ? (String) body.get("htmlBody") : null;
            List<Map<String, String>> inlineAttachments = body != null
                    ? (List<Map<String, String>>) body.get("inlineAttachments")
                    : null;

            SalesInvoice invoice = service.getById(id);
            if (subject == null || subject.isBlank()) {
                subject = "Sales Invoice " + invoice.getInvoiceNumber() + " from "
                        + emailSender.getFromNameForBranch(invoice.getBranchId());
            }
            // pdfHtml is the print HTML; the attachment is named from the stored number.
            DocumentEmailSender.PdfAttachment pdf = DocumentEmailSender.PdfAttachment.fromRequest(
                    body, emailPdfDocumentName(invoice, body), "Sales-Invoice-" + id);
            // PDF §7.4 — branch-aware From + reply-to.
            emailSender.send(toEmail, subject, htmlBody, inlineAttachments, invoice.getBranchId(), pdf);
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

    /** {@code pdfKind} the POS till sends with its Email Receipt request. */
    static final String PDF_KIND_POS_RECEIPT = "POS_RECEIPT";

    /**
     * Base name of the emailed PDF: the stored invoice number, or
     * "POS_Receipt_{number}" when the till asks for its receipt and the invoice really
     * is a POS sale. Only the prefix is the client's choice; the number is always the
     * server's, and any other pdfKind keeps the plain invoice name.
     */
    static String emailPdfDocumentName(SalesInvoice invoice, Map<String, Object> body) {
        String number = invoice.getInvoiceNumber();
        if (number == null || number.isBlank()) return number;
        boolean posReceipt = body != null && PDF_KIND_POS_RECEIPT.equals(body.get("pdfKind"));
        boolean posSale = invoice.getSalesType() == SalesType.POS_SALE || invoice.getPosSessionId() != null;
        return posReceipt && posSale ? "POS_Receipt_" + number : number;
    }

    /**
     * Sends the invoice PDF as a WhatsApp document (Meta Cloud API, "sales_invoice_document"
     * template). Body: { toPhone (optional, defaults to the invoice's customer phone), html
     * (required: the same print HTML as Download PDF) }.
     */
    @PostMapping("/{id}/send-whatsapp")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<?> sendWhatsApp(@PathVariable Long id, @RequestBody Map<String, Object> body) {
        modulePermissionService.requireCanView("sales.invoice");
        try {
            SalesInvoice invoice = customerContactService.attach(service.getById(id));
            String toPhone = body.get("toPhone") instanceof String s && !s.isBlank() ? s : invoice.getCustomerPhone();
            return ResponseEntity.ok(whatsAppSender.send(new DocumentWhatsAppSender.SendRequest(
                    WhatsAppDocumentType.SALES_INVOICE,
                    invoice.getId(),
                    invoice.getInvoiceNumber(),
                    invoice.getBranchId(),
                    toPhone,
                    (String) body.get("html"),
                    invoice.getInvoiceNumber(),
                    invoiceTemplateParams(invoice, companyProfileService.getProfile().getCurrency()))));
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
     * Sends a POS sale's receipt PDF as a WhatsApp document from the till (Meta Cloud API, the
     * "POS Receipt" template in WhatsApp Settings). Body: { toPhone (optional, defaults to the
     * customer phone), html (required: the receipt PDF HTML the till also emails) }. Same access
     * rule as the till's Email Receipt: "view" on sales.invoice plus the invoice's branch scope.
     */
    @PostMapping("/{id}/send-whatsapp-receipt")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<?> sendWhatsAppReceipt(@PathVariable Long id, @RequestBody Map<String, Object> body) {
        modulePermissionService.requireCanView("sales.invoice");
        try {
            SalesInvoice invoice = customerContactService.attach(service.getById(id));
            String toPhone = body.get("toPhone") instanceof String s && !s.isBlank() ? s : invoice.getCustomerPhone();
            String number = invoice.getInvoiceNumber();
            return ResponseEntity.ok(whatsAppSender.send(new DocumentWhatsAppSender.SendRequest(
                    WhatsAppDocumentType.POS_RECEIPT,
                    invoice.getId(),
                    number,
                    invoice.getBranchId(),
                    toPhone,
                    (String) body.get("html"),
                    number == null || number.isBlank() ? null : "POS_Receipt_" + number,
                    receiptTemplateParams(invoice, companyProfileService.getProfile().getCurrency()))));
        } catch (com.billbull.backend.document.DocumentPdfGuard.PdfRejectedException e) {
            return ResponseEntity.status(e.reason() == com.billbull.backend.document.DocumentPdfGuard.Reason.TOO_LARGE
                    ? org.springframework.http.HttpStatus.UNPROCESSABLE_ENTITY
                    : org.springframework.http.HttpStatus.INTERNAL_SERVER_ERROR).body(e.getMessage());
        } catch (IllegalArgumentException | IllegalStateException | WhatsAppApiException e) {
            return ResponseEntity.badRequest().body(e.getMessage());
        }
    }

    /**
     * Body variables of the POS receipt template, in order: {{1}} customer name, {{2}} receipt
     * (invoice) no, {{3}} total with currency, {{4}} sale date. Changing this order requires
     * re-approving the template in Meta; see docs/whatsapp-business-api-integration-2026-10-01.md.
     */
    static List<String> receiptTemplateParams(SalesInvoice inv, String currency) {
        return List.of(
                WhatsAppTemplateParams.customerName(inv.getCustomerName(), inv.getCustomerCode()),
                inv.getInvoiceNumber() == null ? "-" : inv.getInvoiceNumber(),
                WhatsAppTemplateParams.amount(currency, inv.getInvoiceTotal()),
                WhatsAppTemplateParams.date(inv.getInvoiceDate(), "-"));
    }

    /**
     * Body variables of the "sales_invoice_document" template, in order:
     * {{1}} customer name, {{2}} invoice no, {{3}} invoice total with currency, {{4}} due date
     * (the invoice date when no due date is set). Changing this order requires re-approving the
     * template in Meta; see docs/whatsapp-business-api-integration-2026-10-01.md.
     */
    static List<String> invoiceTemplateParams(SalesInvoice inv, String currency) {
        return List.of(
                WhatsAppTemplateParams.customerName(inv.getCustomerName(), inv.getCustomerCode()),
                inv.getInvoiceNumber() == null ? "-" : inv.getInvoiceNumber(),
                WhatsAppTemplateParams.amount(currency, inv.getInvoiceTotal()),
                WhatsAppTemplateParams.date(inv.getDueDate() != null ? inv.getDueDate() : inv.getInvoiceDate(), "-"));
    }

    @GetMapping
    @PreAuthorize("isAuthenticated()")
    public List<SalesInvoice> getAll() {
        modulePermissionService.requireCanView("sales.invoice");
        List<SalesInvoice> invoices = service.getAll();
        // Same server-side TRN/phone/email/address resolution as getById/getPage —
        // several pages (Sales Return, Delivery Note, Customer Ledger, Payment) load
        // invoices through this endpoint and can feed them straight into a print.
        customerContactService.attach(invoices);
        return invoices;
    }

    @GetMapping("/stats")
    @PreAuthorize("isAuthenticated()")
    public Map<String, Object> getStats() {
        return service.getStats();
    }

    @GetMapping("/page")
    @PreAuthorize("isAuthenticated()")
    public com.billbull.backend.util.PageResponse<SalesInvoice> getPage(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "30") int size,
            @RequestParam(required = false) String search,
            @RequestParam(required = false) String status,
            @RequestParam(required = false) String fromDate,
            @RequestParam(required = false) String toDate) {
        modulePermissionService.requireCanView("sales.invoice");
        boolean ranged = fromDate != null || toDate != null;
        com.billbull.backend.util.PageResponse<SalesInvoice> pageResponse = service.getPage(
                ranged ? (fromDate != null ? java.time.LocalDate.parse(fromDate) : java.time.LocalDate.of(2000, 1, 1)) : null,
                ranged ? (toDate != null ? java.time.LocalDate.parse(toDate) : java.time.LocalDate.now()) : null,
                page, size, search, status);
        // Enrich only the returned page's rows (not the full unpaginated list) with the
        // customer's TRN/phone/email/address, the same server-side resolution getById
        // already applies — so printing an older invoice straight from this list no
        // longer depends on that customer happening to be in the till's locally-cached
        // customer list (see InvoiceCustomerContactService).
        customerContactService.attach(pageResponse.getContent());
        return pageResponse;
    }

    @GetMapping("/{id}")
    @PreAuthorize("isAuthenticated()")
    public SalesInvoice getById(@PathVariable Long id) {
        modulePermissionService.requireCanView("sales.invoice");
        // Enriched with the customer's contact details so the POS "Last Receipt"
        // reprint — which loads the invoice through here — prints the same CUSTOMER
        // block (TRN / address included) as the original sale.
        // Applied POS Administration corrections are merged here rather than inside the service,
        // so only this read path sees them — checkout/settlement keep the untouched managed row.
        SalesInvoice invoice = service.withCorrections(service.getById(id));
        customerContactService.attach(invoice);
        return invoice;
    }

    /** Activity timeline for the Transaction Preview's Invoice History modal. */
    @GetMapping("/{id}/history")
    @PreAuthorize("isAuthenticated()")
    public List<com.billbull.backend.sales.invoice.history.SalesInvoiceHistoryResponse> getHistory(@PathVariable Long id) {
        modulePermissionService.requireCanView("sales.invoice");
        return service.getHistory(id);
    }

    @PostMapping
    @PreAuthorize("isAuthenticated()")
    public SalesInvoice save(@RequestBody SalesInvoice invoice) {
        modulePermissionService.requireCanCreate("sales.invoice");
        // Back-office salesperson attribution: canonicalise whatever the client sent against the
        // employee record before it reaches the service. A request that carries no salesperson
        // id/code is left Unassigned, which is exactly what every existing caller sends today —
        // so current back-office behaviour is unchanged. The legacy `salesperson` String is
        // untouched and keeps flowing through as before.
        salespersonAttributionService.applyTo(invoice);
        assertCustomerSelectedIfRequired(invoice);
        return service.save(invoice);
    }

    /**
     * Sales → Configure &amp; customize → Mandatory Customer. When
     * {@code customerRequiredOnSalesInvoice} is on, a back-office invoice must name a real
     * customer: no customer, or the walk-in customer, is refused. Off by default.
     */
    void assertCustomerSelectedIfRequired(SalesInvoice invoice) {
        if (salesSettingsService == null || invoice == null) return;
        if (!salesSettingsService.getSettings().isCustomerRequiredOnSalesInvoice()) return;
        if (isWalkInOrBlankCustomer(invoice.getCustomerCode(), invoice.getCustomerName())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                    "A customer must be selected for this invoice. Walk-in invoices are not allowed.");
        }
    }

    static boolean isWalkInOrBlankCustomer(String code, String name) {
        String c = code == null ? "" : code.trim();
        String n = name == null ? "" : name.trim().toLowerCase();
        return c.isEmpty()
                || "WALK-IN".equalsIgnoreCase(c)
                || "WALKIN".equalsIgnoreCase(c)
                || n.contains("walk-in")
                || n.contains("walkin");
    }

    @DeleteMapping("/{id}")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<Void> delete(@PathVariable Long id) {
        modulePermissionService.requireCanEdit("sales.invoice");
        service.delete(id);
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/{invoiceId}/items/{itemId}/batch-selection")
    @PreAuthorize("isAuthenticated()")
    public SalesInvoice saveBatchSelection(
            @PathVariable Long invoiceId,
            @PathVariable Long itemId,
            @RequestBody BatchSelectionRequest request) {
        modulePermissionService.requireCanEdit("sales.invoice");
        return service.saveBatchSelection(invoiceId, itemId, request);
    }

    @DeleteMapping("/{invoiceId}/items/{itemId}/batch-selection")
    @PreAuthorize("isAuthenticated()")
    public SalesInvoice deleteBatchSelection(
            @PathVariable Long invoiceId,
            @PathVariable Long itemId) {
        modulePermissionService.requireCanEdit("sales.invoice");
        return service.deleteBatchSelection(invoiceId, itemId);
    }

    /** The screens that preview the next invoice number: the invoice editor and the till. */
    static final String[] NEXT_NUMBER_READERS = {"sales.invoice", "sales.pos"};
    /** The screens that show a customer's previous outstanding: the invoice editor and the till. */
    static final String[] OUTSTANDING_READERS = {"sales.invoice", "sales.pos"};
    /** The item-entry screens that show an item's recent selling prices. */
    static final String[] PRICE_HISTORY_READERS = {"sales.invoice", "sales.quotation", "sales.delivery", "sales.pos"};

    // A read-only preview: the number is only taken when the invoice is saved.
    @GetMapping("/next-number")
    @PreAuthorize("isAuthenticated()")
    public Map<String, String> getNextNumber() {
        modulePermissionService.requireCanViewAny(NEXT_NUMBER_READERS);
        return Map.of("invoiceNumber", service.generateInvoiceNumber());
    }

    /**
     * Returns the total outstanding balance for a customer (unpaid invoices + opening balance).
     * Used by the sales invoice screen to show "Previous Outstanding" before a new invoice is created.
     */
    @GetMapping("/outstanding")
    @PreAuthorize("isAuthenticated()")
    public Map<String, Object> getCustomerOutstanding(@RequestParam String customerCode) {
        // The service limits the customer to the caller's branch scope.
        modulePermissionService.requireCanViewAny(OUTSTANDING_READERS);
        return service.getCustomerOutstanding(customerCode);
    }

    /**
     * Open (balance > 0) invoices for a customer, oldest first — lets a payment
     * be targeted at a specific invoice instead of the default oldest-first sweep.
     * Returns a lightweight projection rather than the entity: SalesInvoice.items
     * is lazy and open-in-view is disabled, so serializing the entity directly
     * throws a LazyInitializationException once the session closes.
     */
    @GetMapping("/open")
    @PreAuthorize("isAuthenticated()")
    public List<OpenInvoiceSummary> getOpenInvoices(@RequestParam String customerCode) {
        modulePermissionService.requireCanView("sales.invoice");
        return service.getOpenInvoicesForCustomer(customerCode).stream()
                .map(OpenInvoiceSummary::from)
                .toList();
    }

    /** Minimal fields the payment-allocation picker needs — avoids serializing lazy collections. */
    public static class OpenInvoiceSummary {
        public Long id;
        public String invoiceNumber;
        public java.time.LocalDate invoiceDate;
        public java.math.BigDecimal invoiceTotal;
        public java.math.BigDecimal balance;

        static OpenInvoiceSummary from(SalesInvoice inv) {
            OpenInvoiceSummary dto = new OpenInvoiceSummary();
            dto.id = inv.getId();
            dto.invoiceNumber = inv.getInvoiceNumber();
            dto.invoiceDate = inv.getInvoiceDate();
            dto.invoiceTotal = inv.getInvoiceTotal();
            dto.balance = inv.getBalance();
            return dto;
        }
    }

    @PutMapping("/{id}/status")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<Void> updateStatus(
            @PathVariable Long id,
            @RequestParam SalesInvoiceStatus status,
            @RequestParam(required = false) String reason) {
        // Legacy endpoint, unused by the app. It used to set any status with no permission or
        // branch check (and could re-open a cancelled invoice without re-posting it). Now only
        // cancelling is accepted, through the guarded path; confirming goes through save() and
        // the paid statuses are set by payments.
        modulePermissionService.requireCanEdit("sales.invoice");
        if (status != SalesInvoiceStatus.CANCELLED) {
            throw new IllegalArgumentException(
                    "Only CANCELLED can be set here. Confirm an invoice by saving it; payments set the paid statuses.");
        }
        service.cancel(id, reason);
        return ResponseEntity.ok().build();
    }

    /** Body {@code {"remarks": "..."}}: the reason is required (400 without one). */
    @PostMapping("/{id}/cancel")
    @PreAuthorize("isAuthenticated()")
    public SalesInvoice cancel(@PathVariable Long id, @RequestBody(required = false) RemarksRequest body) {
        modulePermissionService.requireCanEdit("sales.invoice");
        return service.cancel(id, body != null ? body.remarks : null);
    }

    public static class RemarksRequest {
        public String remarks;
    }

    @PostMapping("/{id}/payment")
    @PreAuthorize("isAuthenticated()")
    public SalesInvoice recordPayment(
            @PathVariable Long id,
            @RequestBody Map<String, Double> payload) {
        service.assertNotPendingProforma(id);
        Double amount = payload.get("amount");
        return service.recordPayment(id, amount, null, null, null);
    }

    @PostMapping("/{id}/payment-detailed")
    @PreAuthorize("isAuthenticated()")
    public SalesInvoice recordDetailedPayment(
            @PathVariable Long id,
            @RequestBody Map<String, Object> payload) {
        service.assertNotPendingProforma(id);
        Double amount = payload.get("amount") != null
                ? Double.valueOf(payload.get("amount").toString())
                : null;
        String paymentMode = payload.get("paymentMode") != null ? payload.get("paymentMode").toString() : null;
        String paymentReference = payload.get("paymentReference") != null
                ? payload.get("paymentReference").toString()
                : null;
        String bankAccount = payload.get("bankAccount") != null ? payload.get("bankAccount").toString() : null;
        String chequeDateStr = payload.get("chequeDate") != null ? payload.get("chequeDate").toString() : null;
        LocalDate paymentDate = null;
        if (payload.get("paymentDate") != null && !payload.get("paymentDate").toString().isBlank()) {
            paymentDate = LocalDate.parse(payload.get("paymentDate").toString());
        }
        LocalDate chequeDate = null;
        if (chequeDateStr != null && !chequeDateStr.isBlank()) {
            try { chequeDate = LocalDate.parse(chequeDateStr); } catch (Exception ignored) {}
        }
        String splitGroupId = payload.get("splitGroupId") != null ? payload.get("splitGroupId").toString() : null;
        String combinedPaymentMode = payload.get("combinedPaymentMode") != null ? payload.get("combinedPaymentMode").toString() : null;
        // Credit-only settlement: no money changes hands — just stamp the invoice
        // paymentMode so it's visible in history and leave status as CONFIRMED.
        if ("Credit".equalsIgnoreCase(paymentMode) && (amount == null || amount <= 0)) {
            return service.markAsCreditSettled(id);
        }
        return service.recordPayment(id, amount, paymentMode, paymentReference, paymentDate, bankAccount, chequeDate, splitGroupId, combinedPaymentMode);
    }

    @GetMapping("/price-history/{itemCode}")
    @PreAuthorize("isAuthenticated()")
    public PriceHistoryResponse getPriceHistory(
            @PathVariable String itemCode,
            @RequestParam(required = false) String customerCode) {
        // The service already limits the history to the caller's own branch.
        modulePermissionService.requireCanViewAny(PRICE_HISTORY_READERS);
        return service.getPriceHistory(itemCode, customerCode);
    }

    /**
     * Financial integrity check — detects orphaned invoices, under/over-recognized
     * revenue, and other accounting/delivery mismatches.
     * Admin-only.
     */
    @GetMapping("/reconcile")
    @PreAuthorize("hasRole('ADMIN')")
    public Map<String, Object> reconcile() {
        return service.reconcile();
    }
}
