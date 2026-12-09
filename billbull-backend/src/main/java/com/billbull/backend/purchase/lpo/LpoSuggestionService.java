package com.billbull.backend.purchase.lpo;

import com.billbull.backend.common.tax.PurchaseTaxResolutionService;
import com.billbull.backend.inventory.product.Product;
import com.billbull.backend.inventory.product.ProductInventoryPolicy;
import com.billbull.backend.inventory.product.ProductInventoryPolicyRepository;
import com.billbull.backend.inventory.product.ProductPacking;
import com.billbull.backend.inventory.product.ProductPackingRepository;
import com.billbull.backend.inventory.product.ProductPricing;
import com.billbull.backend.inventory.product.ProductPricingRepository;
import com.billbull.backend.inventory.product.ProductTax;
import com.billbull.backend.inventory.product.ProductTaxRepository;
import com.billbull.backend.inventory.warehouse.Warehouse;
import com.billbull.backend.inventory.warehouse.WarehouseRepository;
import com.billbull.backend.purchase.grn.GrnRepository;
import com.billbull.backend.purchase.stockmovement.StockMovementRepository;
import com.billbull.backend.purchase.vendor.Vendor;
import com.billbull.backend.settings.branch.BranchAccessService;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.*;
import java.util.function.Function;

/**
 * Builds the "Auto-Generated" LPO suggestions: products whose stock position has fallen to or
 * below their reorder trigger, grouped into one suggested LPO per vendor.
 *
 * <ul>
 *   <li><b>Trigger</b> — the product's reorder level, else its minimum stock. Products with
 *       neither are never suggested.</li>
 *   <li><b>Stock position</b> — on-hand (sum of {@code StockMovement} in the warehouses of the
 *       current branch scope) plus quantity still on order in open LPOs (Draft through Partially
 *       Received, less what posted GRNs have accepted), so an LPO raised from a suggestion stops
 *       it reappearing.</li>
 *   <li><b>Quantity</b> — up to max stock when one is set above the trigger, otherwise up to
 *       trigger + safety stock; never less than the reorder quantity; if that still comes to
 *       zero, one trigger's worth.</li>
 *   <li><b>Vendor</b> — the product's default vendor, else the vendor of its latest LPO,
 *       else "Unassigned".</li>
 * </ul>
 *
 * All quantities are in the product's base unit (as {@code StockMovement} is), the same
 * convention as the low-stock notification in {@code StockMovementService}.
 */
@Service
public class LpoSuggestionService {

    static final String URGENCY_CRITICAL = "Critical";
    static final String URGENCY_HIGH = "High";
    static final String URGENCY_NORMAL = "Normal";

    private static final List<LpoStatus> OPEN_STATUSES = List.of(
            LpoStatus.DRAFT, LpoStatus.PENDING_APPROVAL, LpoStatus.APPROVED,
            LpoStatus.SENT_TO_VENDOR, LpoStatus.PARTIALLY_RECEIVED);
    private static final int IN_CHUNK = 500;

    private final ProductInventoryPolicyRepository policyRepo;
    private final StockMovementRepository stockRepo;
    private final WarehouseRepository warehouseRepo;
    private final LpoItemRepository lpoItemRepo;
    private final GrnRepository grnRepo;
    private final ProductPackingRepository packingRepo;
    private final ProductPricingRepository pricingRepo;
    private final ProductTaxRepository taxRepo;
    private final PurchaseTaxResolutionService purchaseTaxResolutionService;
    private final BranchAccessService branchAccessService;

    public LpoSuggestionService(ProductInventoryPolicyRepository policyRepo,
                                StockMovementRepository stockRepo,
                                WarehouseRepository warehouseRepo,
                                LpoItemRepository lpoItemRepo,
                                GrnRepository grnRepo,
                                ProductPackingRepository packingRepo,
                                ProductPricingRepository pricingRepo,
                                ProductTaxRepository taxRepo,
                                PurchaseTaxResolutionService purchaseTaxResolutionService,
                                BranchAccessService branchAccessService) {
        this.policyRepo = policyRepo;
        this.stockRepo = stockRepo;
        this.warehouseRepo = warehouseRepo;
        this.lpoItemRepo = lpoItemRepo;
        this.grnRepo = grnRepo;
        this.packingRepo = packingRepo;
        this.pricingRepo = pricingRepo;
        this.taxRepo = taxRepo;
        this.purchaseTaxResolutionService = purchaseTaxResolutionService;
        this.branchAccessService = branchAccessService;
    }

    @Transactional(readOnly = true)
    public List<LpoSuggestionResponse> getSuggestions() {
        List<ProductInventoryPolicy> candidates = policyRepo.findReorderCandidates();
        if (candidates.isEmpty()) return List.of();

        BranchAccessService.ListScope scope = branchAccessService.currentListScope();
        boolean allBranches = scope.allBranches();
        Set<Long> branchIds = scope.branchIds() == null || scope.branchIds().isEmpty()
                ? Set.of(-1L) : scope.branchIds();

        Map<Long, Warehouse> warehouses = new HashMap<>();
        for (Warehouse w : warehouseRepo.findAll()) warehouses.put(w.getId(), w);

        // 1. On-hand per product across the warehouses this user is looking at.
        Map<Long, BigDecimal> onHand = new HashMap<>();
        for (Object[] row : stockRepo.findAllStockGroupedByProductAndWarehouse()) {
            if (row[0] == null || row[2] == null) continue;
            Long whId = row[1] != null ? ((Number) row[1]).longValue() : null;
            if (!allBranches && !warehouseInScope(warehouses.get(whId), branchIds)) continue;
            onHand.merge(((Number) row[0]).longValue(), toBd(row[2]), BigDecimal::add);
        }

        // 2. Cheap pre-filter on on-hand alone: on-order can only raise the position.
        List<ProductInventoryPolicy> low = new ArrayList<>();
        for (ProductInventoryPolicy pi : candidates) {
            int trigger = trigger(pi);
            if (trigger > 0 && onHand.getOrDefault(pi.getProduct().getId(), BigDecimal.ZERO)
                    .compareTo(BigDecimal.valueOf(trigger)) <= 0) {
                low.add(pi);
            }
        }
        if (low.isEmpty()) return List.of();
        List<Long> productIds = low.stream().map(pi -> pi.getProduct().getId()).toList();

        Map<Long, Map<String, BigDecimal>> conversions = new HashMap<>();
        Map<Long, String> baseUnit = new HashMap<>();
        for (ProductPacking pp : chunked(productIds, packingRepo::findByProductIdIn)) {
            if (!pp.isActive() || pp.getProduct() == null || pp.getUnit() == null || pp.getUnit().getName() == null) continue;
            Long pid = pp.getProduct().getId();
            BigDecimal conv = pp.getConversion() != null ? pp.getConversion() : BigDecimal.ONE;
            conversions.computeIfAbsent(pid, k -> new HashMap<>())
                    .put(pp.getUnit().getName().trim().toLowerCase(Locale.ROOT), conv);
            if (conv.compareTo(BigDecimal.ONE) == 0) baseUnit.putIfAbsent(pid, pp.getUnit().getName());
        }

        // 3. Quantity still on order (open LPOs less accepted GRN qty), in base units.
        Map<Long, BigDecimal> onOrder = onOrder(productIds, allBranches, branchIds, conversions);

        // 4. Vendor fallback + price/tax data.
        Map<Long, Object[]> lastVendor = new HashMap<>();
        for (Object[] row : chunked(productIds, lpoItemRepo::findLastVendorsForProducts)) {
            lastVendor.putIfAbsent(((Number) row[0]).longValue(), row);
        }
        Map<Long, ProductPricing> pricing = new HashMap<>();
        for (ProductPricing pp : chunked(productIds, pricingRepo::findByProductIdIn)) {
            if (pp.getProduct() != null) pricing.putIfAbsent(pp.getProduct().getId(), pp);
        }
        Map<Long, BigDecimal> productTax = new HashMap<>();
        for (ProductTax t : chunked(productIds, taxRepo::findByProductIdIn)) {
            if (t.getProduct() != null && t.getPurchaseTax() != null) productTax.putIfAbsent(t.getProduct().getId(), t.getPurchaseTax());
        }
        Long taxBranchId = !allBranches && branchIds.size() == 1 ? branchIds.iterator().next() : null;

        // 5. Build lines and group them per vendor.
        Map<String, Group> groups = new LinkedHashMap<>();
        for (ProductInventoryPolicy pi : low) {
            Product p = pi.getProduct();
            Long pid = p.getId();
            BigDecimal hand = onHand.getOrDefault(pid, BigDecimal.ZERO);
            BigDecimal ordered = onOrder.getOrDefault(pid, BigDecimal.ZERO);
            Plan plan = plan(pi, hand, ordered);
            if (plan == null) continue;

            Long vendorId = null;
            String vendorName = null;
            String vendorCode = null;
            Vendor dv = pi.getDefaultVendor();
            if (dv != null && dv.isActive()) {
                vendorId = dv.getId();
                vendorName = dv.getName();
                vendorCode = dv.getCode();
            } else if (lastVendor.containsKey(pid)) {
                Object[] lv = lastVendor.get(pid);
                vendorId = ((Number) lv[1]).longValue();
                vendorName = (String) lv[2];
                vendorCode = (String) lv[3];
            }

            ProductPricing pr = pricing.get(pid);
            BigDecimal cost = pr != null && pr.getCost() != null ? pr.getCost() : BigDecimal.ZERO;
            BigDecimal tax = purchaseTaxResolutionService.resolvePurchaseTaxRate(productTax.get(pid), taxBranchId);
            String uom = baseUnit.getOrDefault(pid,
                    pi.getDefaultUnit() != null && pi.getDefaultUnit().getName() != null ? pi.getDefaultUnit().getName() : "PCS");

            LpoSuggestionResponse.Line line = new LpoSuggestionResponse.Line(
                    pid, p.getCode(), p.getName(), uom, plan.quantity(),
                    cost, cost, cost, tax,
                    hand, ordered,
                    pi.getReorderLevel(), pi.getMinStock(), pi.getMaxStock(),
                    plan.urgency(), plan.reason());

            String key = vendorId != null ? "V" + vendorId : "UNASSIGNED";
            Group g = groups.computeIfAbsent(key, k -> new Group());
            g.vendorId = vendorId;
            g.vendorName = vendorName;
            g.vendorCode = vendorCode;
            g.lines.add(line);
            Warehouse wh = pi.getWarehouse();
            g.warehouseIds.add(wh != null && (allBranches || warehouseInScope(wh, branchIds)) ? wh.getId() : null);
        }

        List<LpoSuggestionResponse> out = new ArrayList<>();
        for (Map.Entry<String, Group> e : groups.entrySet()) {
            Group g = e.getValue();
            g.lines.sort(Comparator.comparingInt((LpoSuggestionResponse.Line l) -> urgencyRank(l.urgency()))
                    .thenComparing(l -> l.itemName() == null ? "" : l.itemName()));
            BigDecimal value = g.lines.stream()
                    .map(l -> l.unitPrice().multiply(BigDecimal.valueOf(l.quantity())))
                    .reduce(BigDecimal.ZERO, BigDecimal::add)
                    .setScale(2, RoundingMode.HALF_UP);
            String urgency = g.lines.stream().map(LpoSuggestionResponse.Line::urgency)
                    .min(Comparator.comparingInt(LpoSuggestionService::urgencyRank)).orElse(URGENCY_NORMAL);
            List<String> reasons = g.lines.stream().map(LpoSuggestionResponse.Line::reason).distinct().sorted().toList();
            // A single shared policy warehouse becomes the LPO's receiving warehouse.
            Long whId = g.warehouseIds.size() == 1 ? g.warehouseIds.iterator().next() : null;
            Warehouse wh = whId != null ? warehouses.get(whId) : null;
            out.add(new LpoSuggestionResponse(
                    "SUG-" + e.getKey(), g.vendorId,
                    g.vendorName != null ? g.vendorName : "Unassigned vendor", g.vendorCode,
                    whId, wh != null ? wh.getName() : null,
                    g.lines.size(), value, urgency, reasons, List.copyOf(g.lines)));
        }
        out.sort(Comparator.comparingInt((LpoSuggestionResponse s) -> urgencyRank(s.urgency()))
                .thenComparing(LpoSuggestionResponse::value, Comparator.reverseOrder()));
        return out;
    }

    /* ----------------------------------------------------------------- rules */

    record Plan(int quantity, String urgency, String reason) {}

    /** Reorder trigger: reorder level, else min stock, else 0 (= never suggest). */
    static int trigger(ProductInventoryPolicy pi) {
        if (pi.getReorderLevel() != null && pi.getReorderLevel() > 0) return pi.getReorderLevel();
        if (pi.getMinStock() != null && pi.getMinStock() > 0) return pi.getMinStock();
        return 0;
    }

    /** Returns null when the product does not need reordering. */
    static Plan plan(ProductInventoryPolicy pi, BigDecimal onHand, BigDecimal onOrder) {
        int trigger = trigger(pi);
        if (trigger <= 0) return null;
        BigDecimal position = onHand.add(onOrder);
        if (position.compareTo(BigDecimal.valueOf(trigger)) > 0) return null;

        int max = pi.getMaxStock() != null ? pi.getMaxStock() : 0;
        int safety = pi.getSafetyStock() != null ? Math.max(0, pi.getSafetyStock()) : 0;
        int target = max > trigger ? max : trigger + safety;
        int qty = BigDecimal.valueOf(target).subtract(position).setScale(0, RoundingMode.CEILING).intValue();
        if (pi.getReorderQty() != null && pi.getReorderQty() > 0) qty = Math.max(qty, pi.getReorderQty());
        if (qty <= 0) qty = trigger;

        String urgency;
        String reason;
        if (onHand.signum() <= 0) {
            urgency = URGENCY_CRITICAL;
            reason = "Out of stock";
        } else if (onHand.multiply(BigDecimal.valueOf(2)).compareTo(BigDecimal.valueOf(trigger)) <= 0) {
            urgency = URGENCY_HIGH;
            reason = pi.getReorderLevel() != null && pi.getReorderLevel() > 0 ? "Below reorder level" : "Below min stock";
        } else {
            urgency = URGENCY_NORMAL;
            reason = pi.getReorderLevel() != null && pi.getReorderLevel() > 0 ? "Below reorder level" : "Below min stock";
        }
        return new Plan(qty, urgency, reason);
    }

    static int urgencyRank(String urgency) {
        if (URGENCY_CRITICAL.equals(urgency)) return 0;
        if (URGENCY_HIGH.equals(urgency)) return 1;
        return 2;
    }

    /* --------------------------------------------------------------- helpers */

    private Map<Long, BigDecimal> onOrder(List<Long> productIds, boolean allBranches, Set<Long> branchIds,
                                          Map<Long, Map<String, BigDecimal>> conversions) {
        List<Object[]> lines = chunked(productIds,
                ids -> lpoItemRepo.findOpenOrderLines(ids, OPEN_STATUSES, allBranches, branchIds));
        if (lines.isEmpty()) return Map.of();

        // ordered (base units) per lpo+product
        Map<String, BigDecimal> ordered = new HashMap<>();
        Set<Long> lpoIds = new HashSet<>();
        for (Object[] row : lines) {
            Long pid = ((Number) row[0]).longValue();
            Long lpoId = ((Number) row[1]).longValue();
            BigDecimal qty = row[2] != null ? toBd(row[2]) : BigDecimal.ZERO;
            String uom = row[3] != null ? ((String) row[3]).trim().toLowerCase(Locale.ROOT) : null;
            BigDecimal conv = uom != null ? conversions.getOrDefault(pid, Map.of()).get(uom) : null;
            if (conv != null && conv.signum() > 0) qty = qty.multiply(conv);
            ordered.merge(lpoId + ":" + pid, qty, BigDecimal::add);
            lpoIds.add(lpoId);
        }
        for (Object[] row : chunked(new ArrayList<>(lpoIds), grnRepo::sumAcceptedQtyByLpoAndProduct)) {
            String key = ((Number) row[0]).longValue() + ":" + ((Number) row[1]).longValue();
            BigDecimal received = toBd(row[2]);
            ordered.computeIfPresent(key, (k, v) -> v.subtract(received).max(BigDecimal.ZERO));
        }
        Map<Long, BigDecimal> out = new HashMap<>();
        ordered.forEach((k, v) -> out.merge(Long.valueOf(k.substring(k.indexOf(':') + 1)), v, BigDecimal::add));
        return out;
    }

    private static boolean warehouseInScope(Warehouse w, Set<Long> branchIds) {
        if (w == null) return false;
        // Legacy warehouses without a branch are visible to every branch, as in list scoping.
        return w.getBranch() == null || branchIds.contains(w.getBranch().getId());
    }

    private static <T> List<T> chunked(List<Long> ids, Function<List<Long>, List<T>> query) {
        List<T> out = new ArrayList<>();
        for (int i = 0; i < ids.size(); i += IN_CHUNK) {
            out.addAll(query.apply(ids.subList(i, Math.min(ids.size(), i + IN_CHUNK))));
        }
        return out;
    }

    private static BigDecimal toBd(Object o) {
        if (o instanceof BigDecimal bd) return bd;
        return new BigDecimal(o.toString());
    }

    private static final class Group {
        Long vendorId;
        String vendorName;
        String vendorCode;
        final List<LpoSuggestionResponse.Line> lines = new ArrayList<>();
        final Set<Long> warehouseIds = new HashSet<>();
    }
}
