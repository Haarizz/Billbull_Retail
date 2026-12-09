package com.billbull.backend.pos.offline;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import com.billbull.backend.common.UuidV7;
import com.billbull.backend.pos.audit.PosAuditService;
import com.billbull.backend.settings.branch.BranchAccessService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * The cloud side of the Store Hub: enrolment by an administrator, and the hub's one power, depositing
 * copies of tills' signed offline sales.
 *
 * <p>A deposit is the receive step only. It never posts, so it creates no invoice, payment, stock or
 * journal; the till's own later sync (same record, same checkout key) or a supervisor does that.
 *
 * <p>Deposits carry no user token. Each request is signed with the hub's ECDSA P-256 key over
 * {@code "POST\n" + path + "\n" + epochSeconds + "\n" + sha256hex(body)}, within the configured clock
 * skew. A replayed request can only store the same records again, which changes nothing. A hub is
 * bound to one branch, and every record inside is still verified against its till's key.
 */
@Service
public class PosStoreHubService {

    public static final String DEPOSIT_PATH = "/api/pos/offline/hub/deposits";
    public static final String SNAPSHOT_PATH = "/api/pos/offline/hub/snapshot";
    static final int MAX_HELD_IDS = 2000;
    static final int MAX_BODY_BYTES = 512 * 1024;
    static final int MAX_RECORDS = 100;

    private final PosStoreHubRepository hubs;
    private final PosOfflineRepository offlineRepo;
    private final PosOfflineIngestService ingestService;
    private final PosOfflineLeaseService leaseService;
    private final PosOfflineSigningKeyStore keyStore;
    private final PosOfflineSettings settings;
    private final BranchAccessService branchAccessService;
    private final PosAuditService auditService;
    private final ObjectMapper mapper;
    private final com.billbull.backend.inventory.product.ProductService productService;
    private final com.billbull.backend.sales.settings.SalesSettingsService salesSettingsService;

    public PosStoreHubService(PosStoreHubRepository hubs, PosOfflineRepository offlineRepo,
                              PosOfflineIngestService ingestService, PosOfflineLeaseService leaseService,
                              PosOfflineSigningKeyStore keyStore, PosOfflineSettings settings,
                              BranchAccessService branchAccessService, PosAuditService auditService,
                              ObjectMapper mapper,
                              com.billbull.backend.inventory.product.ProductService productService,
                              com.billbull.backend.sales.settings.SalesSettingsService salesSettingsService) {
        this.productService = productService;
        this.salesSettingsService = salesSettingsService;
        this.hubs = hubs;
        this.offlineRepo = offlineRepo;
        this.ingestService = ingestService;
        this.leaseService = leaseService;
        this.keyStore = keyStore;
        this.settings = settings;
        this.branchAccessService = branchAccessService;
        this.auditService = auditService;
        this.mapper = mapper;
    }

    @Transactional
    public Map<String, Object> enroll(String name, String spkiBase64) {
        requireAdmin();
        Long branchId = leaseService.currentBranchId();
        if (!settings.enabledFor(branchId)) {
            throw new PosOfflineRefusal(HttpStatus.CONFLICT, "OFFLINE_DISABLED", "Offline selling is not enabled for this branch.");
        }
        String label = name == null ? "" : name.trim();
        if (label.isEmpty() || label.length() > 100) {
            throw new PosOfflineRefusal(HttpStatus.BAD_REQUEST, "HUB_NAME_REQUIRED", "Give the hub a name (up to 100 characters).");
        }
        java.security.PublicKey key;
        try {
            key = PosOfflineCrypto.parseP256Spki(spkiBase64);
        } catch (IllegalArgumentException | NullPointerException e) {
            throw new PosOfflineRefusal(HttpStatus.BAD_REQUEST, "HUB_KEY_INVALID", "The hub's public key is not a P-256 key.");
        }
        String sha = PosOfflineCrypto.sha256Hex(key.getEncoded());
        var existing = hubs.findByPublicKeyHash(sha);
        UUID id;
        if (existing.isPresent()) {
            var hub = existing.get();
            if (!hub.branchId().equals(branchId) || !"ACTIVE".equals(hub.status())) {
                throw new PosOfflineRefusal(HttpStatus.CONFLICT, "HUB_KEY_REUSED",
                        "This hub key is already registered to another branch or was revoked. Create a new key on the hub.");
            }
            id = hub.id();
        } else {
            id = UUID.fromString(UuidV7.generate());
            hubs.insert(id, branchId, label, Base64.getEncoder().encodeToString(key.getEncoded()), sha,
                    PosOfflineLeaseService.currentUser());
            auditService.logSessionEvent(null, null, branchId, "OFFLINE_HUB_ENROLLED",
                    "hubId=" + id + " name=" + label + " publicKeySha256=" + sha + " by=" + PosOfflineLeaseService.currentUser());
        }
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("hubId", id);
        body.put("branchId", branchId);
        body.put("tenant", keyStore.tenant());
        return body;
    }

    public List<Map<String, Object>> list() {
        requireAdmin();
        return hubs.findForBranch(leaseService.currentBranchId()).stream().map(h -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("hubId", h.id());
            m.put("name", h.name());
            m.put("status", h.status());
            m.put("enrolledAt", h.enrolledAt());
            m.put("lastDepositAt", h.lastDepositAt());
            return m;
        }).toList();
    }

    @Transactional
    public Map<String, Object> revoke(UUID hubId, String reason) {
        requireAdmin();
        if (reason == null || reason.isBlank()) {
            throw new PosOfflineRefusal(HttpStatus.BAD_REQUEST, "REASON_REQUIRED", "A reason is required.");
        }
        var hub = hubs.find(hubId)
                .filter(h -> h.branchId().equals(leaseService.currentBranchId()))
                .orElseThrow(() -> new PosOfflineRefusal(HttpStatus.NOT_FOUND, "HUB_UNKNOWN", "No such hub in this branch."));
        if (hubs.revoke(hubId, PosOfflineLeaseService.currentUser(), reason.trim()) > 0) {
            auditService.logSessionEvent(null, null, hub.branchId(), "OFFLINE_HUB_REVOKED",
                    "hubId=" + hubId + " by=" + PosOfflineLeaseService.currentUser() + " reason=" + reason.trim());
        }
        return Map.of("hubId", hubId, "status", "REVOKED");
    }

    /** Body: {records: [{record, sig}, ...]}, each till's records in sequence order. */
    public Map<String, Object> deposit(String hubId, String timestamp, String signature, byte[] body) {
        if (body == null || body.length > MAX_BODY_BYTES) {
            throw new PosOfflineRefusal(HttpStatus.PAYLOAD_TOO_LARGE, "BATCH_INVALID", "The deposit is too large.");
        }
        var hub = authenticate(DEPOSIT_PATH, hubId, timestamp, signature, body);

        JsonNode records;
        try {
            records = mapper.readTree(body).path("records");
        } catch (IOException e) {
            throw new PosOfflineRefusal(HttpStatus.BAD_REQUEST, "BATCH_INVALID", "The deposit is not JSON.");
        }
        if (!records.isArray() || records.isEmpty() || records.size() > MAX_RECORDS) {
            throw new PosOfflineRefusal(HttpStatus.BAD_REQUEST, "BATCH_INVALID", "Send 1 to " + MAX_RECORDS + " records per request.");
        }

        String by = "hub:" + hub.id();
        List<Map<String, Object>> results = new ArrayList<>();
        for (JsonNode envelope : records) {
            var r = ingestService.deposit(envelope.path("record"), envelope.path("sig").asText(null), hub.branchId(), by);
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("recordId", r.recordId());
            m.put("seq", r.seq());
            m.put("status", r.status());
            m.put("code", r.code());
            results.add(m);
        }
        hubs.touchDeposit(hub.id());
        return Map.of("results", results);
    }

    /**
     * What the hub needs to count the shop's stock. Body: {heldRecordIds: [...]}. Answers the POS
     * stock of the hub's branch and, read in the same transaction, which of the hub's copies that
     * stock already reflects (posted) or never will (resolved without posting), so the hub does not
     * subtract a sale twice.
     */
    @Transactional(readOnly = true, isolation = org.springframework.transaction.annotation.Isolation.REPEATABLE_READ)
    public Map<String, Object> snapshot(String hubId, String timestamp, String signature, byte[] body) {
        if (body == null || body.length > MAX_BODY_BYTES) {
            throw new PosOfflineRefusal(HttpStatus.PAYLOAD_TOO_LARGE, "BATCH_INVALID", "The request is too large.");
        }
        var hub = authenticate(SNAPSHOT_PATH, hubId, timestamp, signature, body);
        List<UUID> held = new ArrayList<>();
        try {
            JsonNode ids = mapper.readTree(body).path("heldRecordIds");
            if (ids.size() > MAX_HELD_IDS) {
                throw new PosOfflineRefusal(HttpStatus.BAD_REQUEST, "BATCH_INVALID", "Too many record ids.");
            }
            ids.forEach(id -> held.add(UUID.fromString(id.asText())));
        } catch (IOException | IllegalArgumentException e) {
            throw new PosOfflineRefusal(HttpStatus.BAD_REQUEST, "BATCH_INVALID", "heldRecordIds is not valid.");
        }
        Map<Long, String> codes = offlineRepo.findPosProductCodes();
        Map<Long, Integer> onHand = productService.posStockForBranch(hub.branchId(), new ArrayList<>(codes.keySet()));
        Map<String, Integer> stock = new LinkedHashMap<>();
        codes.forEach((id, code) -> stock.put(code, onHand.getOrDefault(id, 0)));

        List<String> settled = held.stream()
                .map(id -> offlineRepo.findSale(id).orElse(null))
                .filter(s -> s != null && s.branchId().equals(hub.branchId())
                        && ("POSTED".equals(s.state()) || "RESOLVED".equals(s.state())))
                .map(s -> s.id().toString())
                .toList();

        Map<String, Object> answer = new LinkedHashMap<>();
        answer.put("generatedAt", offlineRepo.dbNow().toString());
        answer.put("branchId", hub.branchId());
        answer.put("stockCheckRequired", salesSettingsService.getSettings().isStockCheckRequired());
        answer.put("stock", stock);
        answer.put("settledRecordIds", settled);
        return answer;
    }

    private PosStoreHubRepository.Hub authenticate(String path, String hubId, String timestamp, String signature,
                                                   byte[] body) {
        // One answer for every authentication failure, so nothing about hubs can be probed.
        var failed = new PosOfflineRefusal(HttpStatus.UNAUTHORIZED, "HUB_AUTH_FAILED", "The hub request could not be verified.");
        if (hubId == null || timestamp == null || signature == null) throw failed;
        UUID id;
        Instant sentAt;
        byte[] sig;
        try {
            id = UUID.fromString(hubId);
            sentAt = Instant.ofEpochSecond(Long.parseLong(timestamp));
            sig = PosOfflineCrypto.base64UrlDecode(signature);
        } catch (RuntimeException e) {
            throw failed;
        }
        var hub = hubs.find(id).orElseThrow(() -> failed);
        String signed = "POST\n" + path + "\n" + timestamp + "\n" + PosOfflineCrypto.sha256Hex(body);
        if (!PosOfflineCrypto.verify(PosOfflineCrypto.parseP256Spki(hub.spki()),
                signed.getBytes(StandardCharsets.UTF_8), sig)) {
            throw failed;
        }
        if (Duration.between(sentAt, offlineRepo.dbNow()).abs().getSeconds() > settings.clockSkewSeconds()) {
            throw new PosOfflineRefusal(HttpStatus.UNAUTHORIZED, "HUB_CLOCK_SKEW", "The hub's clock is wrong; correct it.");
        }
        if (!"ACTIVE".equals(hub.status())) {
            throw new PosOfflineRefusal(HttpStatus.FORBIDDEN, "HUB_REVOKED", "This hub was revoked.");
        }
        return hub;
    }

    private void requireAdmin() {
        if (!branchAccessService.currentUserHasRole(PosOfflineLeaseService.ADMIN_ROLES)) {
            throw new PosOfflineRefusal(HttpStatus.FORBIDDEN, "HUB_ADMIN_ONLY",
                    "Only an administrator or branch administrator can manage store hubs.");
        }
    }
}
