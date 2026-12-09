package com.billbull.backend.pos.offline;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

/**
 * Store Hub endpoints. Managing hubs needs a signed-in administrator. The deposit has no user token
 * (permitted in SecurityConfig): {@link PosStoreHubService} verifies the hub's signature instead.
 */
@RestController
public class PosStoreHubController {

    private final PosStoreHubService hubService;

    public PosStoreHubController(PosStoreHubService hubService) {
        this.hubService = hubService;
    }

    /** Body: {name, publicKeySpki}. */
    @PostMapping("/api/pos/offline/hubs")
    @PreAuthorize("isAuthenticated()")
    public Map<String, Object> enroll(@RequestBody Map<String, String> body) {
        return hubService.enroll(body.get("name"), body.get("publicKeySpki"));
    }

    @GetMapping("/api/pos/offline/hubs")
    @PreAuthorize("isAuthenticated()")
    public List<Map<String, Object>> list() {
        return hubService.list();
    }

    /** Body: {reason}. */
    @PostMapping("/api/pos/offline/hubs/{hubId}/revoke")
    @PreAuthorize("isAuthenticated()")
    public Map<String, Object> revoke(@PathVariable UUID hubId, @RequestBody Map<String, String> body) {
        return hubService.revoke(hubId, body.get("reason"));
    }

    @PostMapping(PosStoreHubService.DEPOSIT_PATH)
    public Map<String, Object> deposit(@RequestHeader(value = "X-Hub-Id", required = false) String hubId,
                                       @RequestHeader(value = "X-Hub-Timestamp", required = false) String timestamp,
                                       @RequestHeader(value = "X-Hub-Signature", required = false) String signature,
                                       @RequestBody byte[] body) {
        return hubService.deposit(hubId, timestamp, signature, body);
    }

    @PostMapping(PosStoreHubService.SNAPSHOT_PATH)
    public Map<String, Object> snapshot(@RequestHeader(value = "X-Hub-Id", required = false) String hubId,
                                        @RequestHeader(value = "X-Hub-Timestamp", required = false) String timestamp,
                                        @RequestHeader(value = "X-Hub-Signature", required = false) String signature,
                                        @RequestBody byte[] body) {
        return hubService.snapshot(hubId, timestamp, signature, body);
    }

    @ExceptionHandler(PosOfflineRefusal.class)
    public ResponseEntity<Map<String, Object>> refused(PosOfflineRefusal ex) {
        return ResponseEntity.status(ex.status()).body(ex.body());
    }
}
