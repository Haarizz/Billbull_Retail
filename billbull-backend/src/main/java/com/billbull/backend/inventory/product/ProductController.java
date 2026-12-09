package com.billbull.backend.inventory.product;

import java.util.List;

import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;

import com.billbull.backend.security.BranchContextHolder;
import com.billbull.backend.security.ModulePermissionService;

import com.billbull.backend.security.AuditLogService;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;

@RestController
@RequestMapping("/api/products")
public class ProductController {

    private final ProductService service;
    private final ObjectMapper objectMapper;
    private final AuditLogService auditLogService;
    private final ProductExportService exportService;
    private final ProductImportService importService;
    private final ModulePermissionService modulePermissionService;
    private final LegacyTaxAuditService legacyTaxAuditService;
    /** Strips purchase/landing cost from reads that are open to callers with no costing screen. */
    private final ProductCostMasking costMasking;
    private final ProductOpeningStockService openingStockService;

    public ProductController(ProductService service, ObjectMapper objectMapper, AuditLogService auditLogService,
            ProductExportService exportService, ProductImportService importService,
            ModulePermissionService modulePermissionService, LegacyTaxAuditService legacyTaxAuditService,
            ProductCostMasking costMasking, ProductOpeningStockService openingStockService) {
        this.costMasking = costMasking;
        this.openingStockService = openingStockService;
        this.service = service;
        this.objectMapper = objectMapper;
        this.auditLogService = auditLogService;
        this.exportService = exportService;
        this.importService = importService;
        this.modulePermissionService = modulePermissionService;
        this.legacyTaxAuditService = legacyTaxAuditService;
    }

    /**
     * Phase 7 tax-architecture cleanup: read-only report of products whose Sales Tax %
     * matches the old hardcoded 5% default and may never have been deliberately configured.
     * Never modifies data — for an administrator to review before manually clearing a
     * product's Sales Tax so it inherits the Branch Default VAT Rate.
     */
    @GetMapping("/reports/legacy-tax-defaults")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<List<LegacyTaxAuditEntry>> legacyTaxDefaultsReport() {
        modulePermissionService.requireCanView("inventory.product");
        return ResponseEntity.ok(legacyTaxAuditService.findLikelyLegacyDefaults());
    }

    // -------------------------------------------------
    // IMPORT FROM EXCEL
    // -------------------------------------------------
    @PostMapping(value = "/import/excel", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<String> importFromExcel(@RequestParam("file") MultipartFile file,
            @RequestParam(value = "branchId", required = false) Long branchId) {
        modulePermissionService.requireCanCreate("inventory.product");
        try {
            String result = importService.importProducts(file, resolveImportBranchId(branchId));
            return ResponseEntity.ok(result);
        } catch (Exception e) {
            return ResponseEntity.badRequest().body("Import Failed: " + e.getMessage());
        }
    }

    @PostMapping(value = "/import/excel/start", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<ProductImportService.ImportJobStatus> startImportFromExcel(
            @RequestParam("file") MultipartFile file,
            @RequestParam(value = "branchId", required = false) Long branchId) {
        modulePermissionService.requireCanCreate("inventory.product");
        return ResponseEntity.ok(importService.startImport(file, resolveImportBranchId(branchId)));
    }

    /**
     * Imported items are assigned to the branch the user is currently scoped to, so a
     * branch-restricted user can only ever load stock into their own branch. An explicit
     * {@code branchId} form field wins (admins importing on behalf of a branch), but only
     * after {@code JwtFilter} has validated it against the caller's allowed branches.
     * Null means the caller is on "All Branches" and the items stay company-wide.
     *
     * Resolved here, on the request thread: the import job runs on a background executor
     * where the BranchContextHolder ThreadLocal is no longer populated.
     */
    private Long resolveImportBranchId(Long requestedBranchId) {
        BranchContextHolder.BranchContext ctx = BranchContextHolder.get();
        if (requestedBranchId != null) {
            if (ctx == null || ctx.isAllBranches() || ctx.allowedBranchIds().contains(requestedBranchId)) {
                return requestedBranchId;
            }
            throw new org.springframework.security.access.AccessDeniedException(
                    "Not allowed to import products into branch " + requestedBranchId);
        }
        return ctx == null ? null : ctx.activeBranchId();
    }

    @GetMapping("/import/excel/progress/{jobId}")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<ProductImportService.ImportJobStatus> getImportProgress(@PathVariable String jobId) {
        modulePermissionService.requireCanView("inventory.product");
        return ResponseEntity.ok(importService.getImportJobStatus(jobId));
    }

    // -------------------------------------------------
    // CREATE (Multipart)
    // -------------------------------------------------
    @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<ProductAggregateResponse> create(
            @RequestPart("data") String data,
            @RequestPart(value = "file", required = false) MultipartFile file,
            @RequestParam(value = "source", required = false) String source) throws JsonProcessingException {
        // Manually parse the JSON string into the Request object
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        boolean isCashier = auth != null && auth.getAuthorities().stream()
                .anyMatch(a -> a.getAuthority().equals("ROLE_CASHIER"));

        if (!modulePermissionService.canCreate("inventory")) {
            if ("pos".equals(source) || isCashier) {
                if (!modulePermissionService.canView("sales") && !modulePermissionService.canView("inventory")) {
                    modulePermissionService.requireCanView("inventory.product");
                }
            } else {
                modulePermissionService.requireCanCreate("inventory.product");
            }
        }
        ProductAggregateRequest request = objectMapper.readValue(data, ProductAggregateRequest.class);
        if (request.getOpeningStock() != null && request.getOpeningStock().hasQuantity()) {
            // Opening stock puts quantity into a warehouse, so it needs the permission that
            // approves a Stock Take (which is how stock is otherwise counted in).
            modulePermissionService.requireCanApprove("inventory.stock");
            return ResponseEntity.ok(openingStockService.createWithOpeningStock(request, file));
        }
        return ResponseEntity.ok(service.create(request, file));
    }

    // -------------------------------------------------
    // EXPORT TO EXCEL
    // -------------------------------------------------
    @GetMapping("/export/excel")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<org.springframework.core.io.Resource> exportToExcel() {
        modulePermissionService.requireCanExport("inventory.product");
        List<ProductAggregateResponse> products = service.getAll();
        java.io.ByteArrayInputStream in = exportService.export(products);

        org.springframework.core.io.InputStreamResource file = new org.springframework.core.io.InputStreamResource(in);

        return ResponseEntity.ok()
                .header(org.springframework.http.HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=products.xlsx")
                .contentType(
                        MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
                .body(file);
    }

    // -------------------------------------------------
    // GET LIST (optimised — 4 queries total, supports pagination)
    // -------------------------------------------------
    @GetMapping("/list")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<java.util.Map<String, Object>> listPaged(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "100") int size,
            @RequestParam(defaultValue = "") String search,
            @RequestParam(required = false) Long warehouseId,
            @RequestParam(required = false) Long departmentId,
            @RequestParam(required = false) Long brandId,
            @RequestParam(required = false) Boolean availableInPos,
            @RequestParam(required = false) String sort) {
        modulePermissionService.requireCanView("inventory.product");
        return ResponseEntity.ok(service.getList(page, size, search, warehouseId, departmentId, brandId, availableInPos, sort));
    }

    // -------------------------------------------------
    // GET ALL (kept for backward-compat — edit/detail screens)
    // -------------------------------------------------
    @GetMapping
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<?> list() {
        return ResponseEntity.ok(costMasking.forCaller(service.getAll(), false));
    }

    // -------------------------------------------------
    // SEARCH EXACT (Returns full Aggregation Response for Barcode Printer / complex
    // pickers)
    // -------------------------------------------------
    @GetMapping("/search")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<List<ProductAggregateResponse>> searchExact(
            @RequestParam(defaultValue = "") String q,
            @RequestParam(defaultValue = "false") boolean preview,
            @RequestParam(defaultValue = "2") int size) {
        // Returns the full aggregate (cost/pricing included), so it needs the same
        // module gate as /list — authentication alone let any role enumerate the
        // catalogue. Inherits from the "inventory" parent like every other check.
        modulePermissionService.requireCanView("inventory.product");
        // `preview` is the global search modal's empty-query suggestion list. It only
        // applies when there is no term: a blank q without it still returns nothing, so
        // q="" can never come to mean "the whole catalogue".
        if (preview && (q == null || q.isBlank())) {
            return ResponseEntity.ok(service.previewProducts(size));
        }
        return ResponseEntity.ok(service.searchProducts(q));
    }

    // -------------------------------------------------
    // BY CLASSIFICATION (Barcode Print → bulk print by department / sub-dept / category)
    // -------------------------------------------------
    @GetMapping("/by-classification")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<java.util.Map<String, Object>> byClassification(
            @RequestParam(required = false) Long departmentId,
            @RequestParam(required = false) Long subDepartmentId,
            @RequestParam(required = false) String category,
            @RequestParam(defaultValue = "200") int size) {
        modulePermissionService.requireCanView("inventory.product");
        return ResponseEntity.ok(service.findByClassification(departmentId, subDepartmentId, category, size));
    }

    @GetMapping("/validate-duplicate")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<List<ProductAggregateResponse>> validateDuplicate(
            @RequestParam(defaultValue = "") String name,
            @RequestParam(defaultValue = "") String code,
            @RequestParam(defaultValue = "") String sku,
            @RequestParam(defaultValue = "") String barcode,
            @RequestParam(value = "source", required = false) String source) {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        boolean isCashier = auth != null && auth.getAuthorities().stream()
                .anyMatch(a -> a.getAuthority().equals("ROLE_CASHIER"));

        if (!modulePermissionService.canView("inventory")) {
            if ("pos".equals(source) || isCashier) {
                if (!modulePermissionService.canView("sales")) {
                    modulePermissionService.requireCanView("inventory.product");
                }
            } else {
                modulePermissionService.requireCanView("inventory.product");
            }
        }
        return ResponseEntity.ok(service.validateDuplicate(name, code, sku, barcode));
    }


    @GetMapping("/by-barcode")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<?> getByBarcode(@RequestParam String barcode) {
        return ResponseEntity.ok(costMasking.forCaller(service.searchProductsByBarcode(barcode), false));
    }

    // -------------------------------------------------
    // FAVOURITES
    // -------------------------------------------------
    @PostMapping("/{productId}/favourite")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<Void> addFavourite(@PathVariable Long productId) {
        String username = SecurityContextHolder.getContext().getAuthentication().getName();
        service.addFavourite(productId, username);
        return ResponseEntity.ok().build();
    }

    @DeleteMapping("/{productId}/favourite")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<Void> removeFavourite(@PathVariable Long productId) {
        String username = SecurityContextHolder.getContext().getAuthentication().getName();
        service.removeFavourite(productId, username);
        return ResponseEntity.ok().build();
    }

    // Favourites, Recently Sold and Top Sold are the till's product panels and nothing else
    // calls them. They return the same full aggregate as /list (cost and pricing included), so
    // they need the till permission rather than authentication alone. Cost is kept only where it
    // is the till's price floor (see ProductCostMasking).
    @GetMapping("/favourites")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<?> getFavourites(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "100") int size) {
        modulePermissionService.requireCanView(com.billbull.backend.pos.auth.PosTillPermission.MODULE);
        String username = SecurityContextHolder.getContext().getAuthentication().getName();
        return ResponseEntity.ok(costMasking.forCaller(service.getFavouriteProducts(username, page, size), true));
    }

    // -------------------------------------------------
    // RECENTLY SOLD
    // -------------------------------------------------
    @GetMapping("/recently-sold")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<?> getRecentlySold(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "100") int size) {
        modulePermissionService.requireCanView(com.billbull.backend.pos.auth.PosTillPermission.MODULE);
        return ResponseEntity.ok(costMasking.forCaller(service.getRecentlySold(page, size), true));
    }

    // -------------------------------------------------
    // TOP SOLD
    // -------------------------------------------------
    @GetMapping("/top-sold")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<?> getTopSold(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "100") int size) {
        modulePermissionService.requireCanView(com.billbull.backend.pos.auth.PosTillPermission.MODULE);
        return ResponseEntity.ok(costMasking.forCaller(service.getTopSold(page, size), true));
    }

    // -------------------------------------------------
    // GET BY ID
    // -------------------------------------------------
    @GetMapping("/{id}")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<?> get(@PathVariable Long id) {
        return ResponseEntity.ok(costMasking.forCaller(service.getById(id), false));
    }

    // -------------------------------------------------
    // UPDATE (Multipart)
    // -------------------------------------------------
    @PutMapping(value = "/{id}", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<ProductAggregateResponse> update(
            @PathVariable Long id,
            @RequestPart("data") String data,
            @RequestPart(value = "file", required = false) MultipartFile file) throws JsonProcessingException {
        modulePermissionService.requireCanEdit("inventory.product");
        ProductAggregateRequest request = objectMapper.readValue(data, ProductAggregateRequest.class);
        return ResponseEntity.ok(service.update(id, request, file));
    }

    // -------------------------------------------------
    // DELETE (SOFT)
    // -------------------------------------------------
    @DeleteMapping("/{id}")
    @PreAuthorize("isAuthenticated()")
    public ResponseEntity<Void> delete(@PathVariable Long id) {
        modulePermissionService.requireCanEdit("inventory.product");
        service.delete(id);
        return ResponseEntity.ok().build();
    }
}
