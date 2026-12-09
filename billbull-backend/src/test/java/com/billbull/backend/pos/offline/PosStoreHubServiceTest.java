package com.billbull.backend.pos.offline;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.spec.ECGenParameterSpec;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import com.billbull.backend.pos.audit.PosAuditService;
import com.billbull.backend.settings.branch.BranchAccessService;
import com.fasterxml.jackson.databind.ObjectMapper;

/** The store hub's request signature, branch binding and revocation. */
@ExtendWith(MockitoExtension.class)
class PosStoreHubServiceTest {

    @Mock PosStoreHubRepository hubs;
    @Mock PosOfflineRepository offlineRepo;
    @Mock PosOfflineIngestService ingest;
    @Mock PosOfflineLeaseService leaseService;
    @Mock PosOfflineSigningKeyStore keyStore;
    @Mock PosOfflineSettings settings;
    @Mock BranchAccessService branchAccess;
    @Mock PosAuditService audit;
    @Mock com.billbull.backend.inventory.product.ProductService products;
    @Mock com.billbull.backend.sales.settings.SalesSettingsService salesSettings;

    private final UUID hubId = UUID.randomUUID();
    private final Instant now = Instant.ofEpochSecond(1_800_000_000L);
    private final byte[] body = "{\"records\":[{\"record\":{\"br\":1},\"sig\":\"s\"}]}".getBytes(StandardCharsets.UTF_8);
    private KeyPair keys;
    private PosStoreHubService service;

    @BeforeEach
    void setUp() throws Exception {
        var generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec("secp256r1"));
        keys = generator.generateKeyPair();
        service = new PosStoreHubService(hubs, offlineRepo, ingest, leaseService, keyStore, settings, branchAccess, audit,
                new ObjectMapper(), products, salesSettings);
        lenient().when(offlineRepo.dbNow()).thenReturn(now);
        lenient().when(settings.clockSkewSeconds()).thenReturn(300L);
    }

    @Test
    void aSignedDepositIsStoredForTheHubsOwnBranchOnly() {
        enrolled("ACTIVE");
        when(ingest.deposit(any(), eq("s"), eq(1L), eq("hub:" + hubId)))
                .thenReturn(new PosOfflineIngestService.Result("r1", 1L, "RECEIVED", null, null, 7L, "INV-7"));

        var answer = deposit(stamp(0), sign(stamp(0), body), body);

        var first = (Map<?, ?>) ((List<?>) answer.get("results")).get(0);
        assertEquals("RECEIVED", first.get("status"));
        assertEquals(false, first.containsKey("invoiceNumber")); // a hub learns nothing about invoices
        verify(hubs).touchDeposit(hubId);
    }

    @Test
    void anAlteredBodyOrAnUnknownHubIsRefusedTheSameWay() {
        enrolled("ACTIVE");
        String signature = sign(stamp(0), body);
        byte[] altered = "{\"records\":[]}".getBytes(StandardCharsets.UTF_8);
        assertCode("HUB_AUTH_FAILED", () -> deposit(stamp(0), signature, altered));
        assertCode("HUB_AUTH_FAILED", () -> service.deposit(UUID.randomUUID().toString(), stamp(0), signature, body));
        assertCode("HUB_AUTH_FAILED", () -> service.deposit(null, null, null, body));
        verify(ingest, never()).deposit(any(), any(), any(), any());
    }

    @Test
    void anOldRequestIsRefused() {
        enrolled("ACTIVE");
        assertCode("HUB_CLOCK_SKEW", () -> deposit(stamp(-301), sign(stamp(-301), body), body));
    }

    @Test
    void aRevokedHubCannotDeposit() {
        enrolled("REVOKED");
        assertCode("HUB_REVOKED", () -> deposit(stamp(0), sign(stamp(0), body), body));
        verify(ingest, never()).deposit(any(), any(), any(), any());
    }

    @Test
    void theSnapshotCountsTheHubsBranchAndNamesOnlyItsSettledCopies() {
        enrolled("ACTIVE");
        UUID posted = UUID.randomUUID();
        UUID waiting = UUID.randomUUID();
        UUID otherBranch = UUID.randomUUID();
        when(offlineRepo.findPosProductCodes()).thenReturn(Map.of(5L, "A1"));
        when(products.posStockForBranch(1L, List.of(5L))).thenReturn(Map.of(5L, 3));
        var sales = new com.billbull.backend.sales.settings.SalesSettings();
        sales.setStockCheckRequired(true);
        when(salesSettings.getSettings()).thenReturn(sales);
        when(offlineRepo.findSale(posted)).thenReturn(Optional.of(sale(posted, "POSTED", 1L)));
        when(offlineRepo.findSale(waiting)).thenReturn(Optional.of(sale(waiting, "RECEIVED", 1L)));
        when(offlineRepo.findSale(otherBranch)).thenReturn(Optional.of(sale(otherBranch, "POSTED", 2L)));
        byte[] ask = ("{\"heldRecordIds\":[\"" + posted + "\",\"" + waiting + "\",\"" + otherBranch + "\"]}")
                .getBytes(StandardCharsets.UTF_8);

        var answer = service.snapshot(hubId.toString(), stamp(0),
                signFor(PosStoreHubService.SNAPSHOT_PATH, stamp(0), ask), ask);

        assertEquals(Map.of("A1", 3), answer.get("stock"));
        assertEquals(true, answer.get("stockCheckRequired"));
        assertEquals(List.of(posted.toString()), answer.get("settledRecordIds"));
        // A deposit signature does not open the snapshot.
        assertCode("HUB_AUTH_FAILED", () -> service.snapshot(hubId.toString(), stamp(0), sign(stamp(0), ask), ask));
    }

    private static PosOfflineRepository.OfflineSale sale(UUID id, String state, Long branch) {
        return new PosOfflineRepository.OfflineSale(id, UUID.randomUUID(), UUID.randomUUID(), 1L, "off-" + id, "sha",
                "{}", "sig", branch, "T1", 1L, 1L, Instant.now(), Instant.now(), state, null, null, null, null, 0, "hub:x");
    }

    @Test
    void onlyAnAdministratorManagesHubs() {
        when(branchAccess.currentUserHasRole(any(String[].class))).thenReturn(false);
        assertCode("HUB_ADMIN_ONLY", () -> service.enroll("Front", "x"));
        assertCode("HUB_ADMIN_ONLY", () -> service.revoke(hubId, "x"));
        assertCode("HUB_ADMIN_ONLY", () -> service.list());
    }

    // The depositor never posts: a record for another branch is refused before anything is looked up.
    @Test
    void ingestRefusesAnotherBranchsRecordFromAHub() throws Exception {
        var real = new PosOfflineIngestService(offlineRepo, keyStore, settings, leaseService, null, null, audit,
                new ObjectMapper(), null);
        var result = real.deposit(new ObjectMapper().readTree("{\"rid\":\"r\",\"br\":2}"), "s", 1L, "hub:x");
        assertEquals("WRONG_BRANCH", result.code());
        assertEquals("REJECTED", result.status());
    }

    private void enrolled(String status) {
        when(hubs.find(any())).thenAnswer(call -> hubId.equals(call.getArgument(0))
                ? Optional.of(new PosStoreHubRepository.Hub(hubId, 1L, "Front",
                        Base64.getEncoder().encodeToString(keys.getPublic().getEncoded()), "sha", status, null, null))
                : Optional.empty());
    }

    private Map<String, Object> deposit(String timestamp, String signature, byte[] payload) {
        return service.deposit(hubId.toString(), timestamp, signature, payload);
    }

    private String stamp(long offsetSeconds) {
        return String.valueOf(now.getEpochSecond() + offsetSeconds);
    }

    private String sign(String timestamp, byte[] payload) {
        return signFor(PosStoreHubService.DEPOSIT_PATH, timestamp, payload);
    }

    private String signFor(String path, String timestamp, byte[] payload) {
        String text = "POST\n" + path + "\n" + timestamp + "\n" + PosOfflineCrypto.sha256Hex(payload);
        return PosOfflineCrypto.base64Url(PosOfflineCrypto.sign(keys.getPrivate(), text.getBytes(StandardCharsets.UTF_8)));
    }

    private void assertCode(String code, org.junit.jupiter.api.function.Executable action) {
        assertEquals(code, assertThrows(PosOfflineRefusal.class, action).body().get("code"));
    }
}
