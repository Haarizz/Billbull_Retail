package com.billbull.backend.pos.offline;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import com.billbull.backend.pos.audit.PosAuditService;
import com.billbull.backend.settings.branch.BranchAccessService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * Supervisor review of offline sales the server holds but has not posted.
 *
 * <ul>
 *   <li><b>Post</b> sends the stored record through the ordinary post step, so today's price, tax,
 *       session, Business Day and stock rules still apply. If one refuses it, it is BLOCKED again
 *       with the reason; there is no way to post around a rule.</li>
 *   <li><b>Resolve</b> closes a HELD or BLOCKED record without posting it, with a note saying how it
 *       was dealt with. A RECEIVED record cannot be resolved: its posting may have started, so it has
 *       to be posted (idempotent) or refused first.</li>
 * </ul>
 * Both need an administrator, a note, and the record's own branch as the request branch.
 */
@Service
public class PosOfflineReviewService {

    private final PosOfflineRepository repo;
    private final PosOfflineIngestService ingestService;
    private final PosOfflineLeaseService leaseService;
    private final BranchAccessService branchAccessService;
    private final PosAuditService auditService;
    private final ObjectMapper mapper;
    private final TransactionTemplate tx;

    public PosOfflineReviewService(PosOfflineRepository repo, PosOfflineIngestService ingestService,
                                   PosOfflineLeaseService leaseService, BranchAccessService branchAccessService,
                                   PosAuditService auditService, ObjectMapper mapper,
                                   PlatformTransactionManager transactionManager) {
        this.repo = repo;
        this.ingestService = ingestService;
        this.leaseService = leaseService;
        this.branchAccessService = branchAccessService;
        this.auditService = auditService;
        this.mapper = mapper;
        this.tx = new TransactionTemplate(transactionManager);
    }

    /** The branch's held, blocked and not-yet-posted records, oldest first. */
    public List<Map<String, Object>> queue() {
        Long branchId = leaseService.currentBranchId();
        return repo.findReviewQueue(branchId).stream().map(this::view).toList();
    }

    /** Current server state of the given records; records of other branches are left out. */
    public List<Map<String, Object>> states(List<UUID> recordIds) {
        Long branchId = leaseService.currentBranchId();
        return recordIds.stream()
                .map(id -> repo.findSale(id).orElse(null))
                .filter(s -> s != null && s.branchId().equals(branchId))
                .map(s -> {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("recordId", s.id());
                    m.put("status", s.state());
                    m.put("code", s.reasonCode());
                    m.put("invoiceId", s.invoiceId());
                    m.put("invoiceNumber", s.invoiceNumber());
                    return m;
                })
                .toList();
    }

    public Map<String, Object> post(UUID recordId, String note) {
        String reason = requireAdminAndNote(note);
        // Approval commits before posting, which runs its own transactions (as ingest does).
        tx.executeWithoutResult(status -> {
            var sale = requireOpenRecord(recordId);
            repo.markApproved(recordId, PosOfflineLeaseService.currentUser(), reason);
            audit(sale, "OFFLINE_SALE_APPROVED", reason);
        });
        return ingestService.post(recordId).toMap();
    }

    public Map<String, Object> resolve(UUID recordId, String note) {
        String reason = requireAdminAndNote(note);
        tx.executeWithoutResult(status -> {
            var sale = requireOpenRecord(recordId);
            if ("RECEIVED".equals(sale.state())) {
                throw new PosOfflineRefusal(HttpStatus.CONFLICT, "OFFLINE_RECORD_NOT_RESOLVABLE",
                        "This sale is waiting to be posted. Post it first; it can be resolved if posting is refused.");
            }
            repo.markResolved(recordId, PosOfflineLeaseService.currentUser(), reason);
            audit(sale, "OFFLINE_SALE_RESOLVED", reason);
        });
        return Map.of("recordId", recordId.toString(), "status", "RESOLVED");
    }

    private String requireAdminAndNote(String note) {
        if (!branchAccessService.currentUserHasRole(PosOfflineLeaseService.ADMIN_ROLES)) {
            throw new PosOfflineRefusal(HttpStatus.FORBIDDEN, "OFFLINE_REVIEW_ADMIN_ONLY",
                    "Only an administrator or branch administrator can post or resolve offline sales.");
        }
        if (note == null || note.isBlank()) {
            throw new PosOfflineRefusal(HttpStatus.BAD_REQUEST, "REASON_REQUIRED", "A reason is required.");
        }
        String trimmed = note.trim();
        return trimmed.length() <= 500 ? trimmed : trimmed.substring(0, 500);
    }

    private PosOfflineRepository.OfflineSale requireOpenRecord(UUID recordId) {
        var sale = repo.lockSale(recordId).orElseThrow(() -> new PosOfflineRefusal(HttpStatus.NOT_FOUND,
                "OFFLINE_RECORD_UNKNOWN", "No such offline sale on this server."));
        if (!sale.branchId().equals(leaseService.currentBranchId())) {
            throw new PosOfflineRefusal(HttpStatus.FORBIDDEN, "BRANCH_CONTEXT",
                    "This offline sale belongs to another branch than the one this request is for.");
        }
        if ("POSTED".equals(sale.state()) || "RESOLVED".equals(sale.state())) {
            throw new PosOfflineRefusal(HttpStatus.CONFLICT, "OFFLINE_RECORD_CLOSED",
                    "This offline sale is already " + sale.state().toLowerCase() + ".");
        }
        return sale;
    }

    private void audit(PosOfflineRepository.OfflineSale sale, String event, String note) {
        auditService.logSessionEvent(sale.sessionId(), sale.terminalId(), sale.branchId(), event,
                "recordId=" + sale.id() + " seq=" + sale.localSeq() + " was=" + sale.state()
                        + (sale.reasonCode() != null ? "/" + sale.reasonCode() : "")
                        + " by=" + PosOfflineLeaseService.currentUser() + " reason=" + note);
    }

    private Map<String, Object> view(PosOfflineRepository.OfflineSale s) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("recordId", s.id());
        m.put("leaseId", s.leaseId());
        m.put("branchId", s.branchId());
        m.put("terminalId", s.terminalId());
        m.put("sessionId", s.sessionId());
        m.put("seq", s.localSeq());
        m.put("totalMinor", s.totalMinor());
        m.put("state", s.state());
        m.put("code", s.reasonCode());
        m.put("detail", s.reasonDetail());
        m.put("capturedAt", s.capturedAtDevice() == null ? null : s.capturedAtDevice().toString());
        m.put("receivedAt", s.receivedAt().toString());
        m.put("fromStoreHub", s.receivedBy() != null && s.receivedBy().startsWith("hub:"));
        try {
            JsonNode r = mapper.readTree(s.payload());
            m.put("ref", r.path("ref").asText(null));
            m.put("cashier", r.path("op").asText(null));
            m.put("lines", r.path("lines"));
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            // The row is still listed; only the sale detail is missing.
            m.put("lines", List.of());
        }
        return m;
    }
}
