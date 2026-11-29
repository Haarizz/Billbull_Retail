package com.billbull.platform.fleet;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Map;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import com.billbull.platform.web.ClientIp;
import com.fasterxml.jackson.databind.JsonNode;

/**
 * {@code POST /api/fleet/report}: a server's reporter, authenticated by {@code X-Fleet-Token}
 * ({@code PLATFORM_FLEET_TOKEN}, 32+ characters). Unset token = the endpoint refuses everything.
 */
@RestController
@RequestMapping("/api/fleet")
public class FleetController {

    private final FleetService fleet;
    private final String token;

    public FleetController(FleetService fleet, @Value("${PLATFORM_FLEET_TOKEN:}") String token) {
        this.fleet = fleet;
        this.token = token == null ? "" : token.trim();
    }

    @PostMapping("/report")
    public Map<String, Object> report(@RequestHeader(value = "X-Fleet-Token", required = false) String provided,
                                      @RequestBody JsonNode body, HttpServletRequest request) {
        if (token.length() < 32 || provided == null
                || !MessageDigest.isEqual(token.getBytes(StandardCharsets.UTF_8), provided.trim().getBytes(StandardCharsets.UTF_8))) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Bad or missing X-Fleet-Token");
        }
        String server = body.path("server").asText("").trim();
        if (server.isEmpty() || server.length() > 120 || !body.path("clients").isArray()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Expected a server name and a clients list");
        }
        return fleet.ingest(server, body.get("clients"), ClientIp.of(request));
    }
}
