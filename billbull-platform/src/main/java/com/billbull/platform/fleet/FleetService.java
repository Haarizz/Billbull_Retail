package com.billbull.platform.fleet;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import com.billbull.platform.tenant.Tenant;
import com.billbull.platform.tenant.TenantRepository;
import com.billbull.platform.tenant.TenantService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * Server reports: each server's reporter lists the client backends it runs. Unknown clients are added
 * to the registry, and the latest report per client feeds Live Clients for clients that have no
 * platform agent. The platform never logs in to a server.
 */
@Service
public class FleetService {

    private static final Logger log = LoggerFactory.getLogger(FleetService.class);
    private static final Pattern CODE = Pattern.compile("^[a-z0-9][a-z0-9-]{1,39}$");
    static final int MAX_CLIENTS = 100;
    private static final int MAX_REPORT_CHARS = 20_000;

    private final TenantRepository tenants;
    private final TenantService tenantService;
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final boolean autoRegister;

    public FleetService(TenantRepository tenants, TenantService tenantService, JdbcTemplate jdbc, ObjectMapper mapper,
                        @Value("${platform.fleet.auto-register:true}") boolean autoRegister) {
        this.tenants = tenants;
        this.tenantService = tenantService;
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.autoRegister = autoRegister;
    }

    /** Stores one server's report; one bad entry never drops the others. */
    public synchronized Map<String, Object> ingest(String server, JsonNode clients, String ip) {
        List<String> added = new ArrayList<>();
        List<String> skipped = new ArrayList<>();
        int stored = 0;
        Timestamp now = Timestamp.from(Instant.now());
        int n = 0;
        for (JsonNode c : clients) {
            if (++n > MAX_CLIENTS) break;
            String code = c.path("code").asText("").trim().toLowerCase(Locale.ROOT);
            String json = c.toString();
            if (!CODE.matcher(code).matches() || json.length() > MAX_REPORT_CHARS) {
                skipped.add(code.length() > 40 ? code.substring(0, 40) : code);
                continue;
            }
            try {
                Tenant t = tenants.findByCode(code).orElse(null);
                if (t == null) {
                    if (!autoRegister) {
                        skipped.add(code);
                        continue;
                    }
                    List<String> hosts = hosts(c);
                    Integer port = c.path("port").canConvertToInt() ? c.path("port").asInt() : null;
                    t = tenantService.registerDiscovered(code, displayName(code, hosts), hosts, server, port,
                            c.path("database").asText(null), ip);
                    added.add(code);
                }
                jdbc.update("""
                        INSERT INTO fleet_reports (code, server, tenant_id, report, reported_at) VALUES (?, ?, ?, ?, ?)
                        ON CONFLICT (code) DO UPDATE SET server = EXCLUDED.server, tenant_id = EXCLUDED.tenant_id,
                            report = EXCLUDED.report, reported_at = EXCLUDED.reported_at
                        """, code, server, t.id, json, now);
                stored++;
            } catch (RuntimeException e) {
                log.warn("Report for {} from {} not stored: {}", code, server, e.getMessage());
                skipped.add(code);
            }
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("stored", stored);
        out.put("added", added);
        out.put("skipped", skipped);
        return out;
    }

    /** Latest report per tenant id; empty if the table can't be read. */
    public Map<Long, FleetReport> latest() {
        Map<Long, FleetReport> out = new HashMap<>();
        try {
            jdbc.query("SELECT tenant_id, server, report, reported_at FROM fleet_reports ORDER BY reported_at", rs -> {
                try {
                    long id = rs.getLong("tenant_id");
                    out.put(id, new FleetReport(id, rs.getString("server"), rs.getTimestamp("reported_at").toInstant(),
                            mapper.readTree(rs.getString("report"))));
                } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
                    log.warn("Unreadable fleet report: {}", e.getMessage());
                }
            });
        } catch (RuntimeException e) {
            log.warn("Fleet reports not readable: {}", e.getMessage());
        }
        return out;
    }

    static List<String> hosts(JsonNode c) {
        List<String> out = new ArrayList<>();
        for (JsonNode h : c.path("hosts")) out.add(h.asText());
        return out;
    }

    /** The client's subdomain reads better than a profile such as {@code client1}. */
    static String displayName(String code, List<String> hosts) {
        String base = hosts.isEmpty() ? code : hosts.get(0).split("\\.")[0];
        if (base.isBlank()) base = code;
        return Character.toUpperCase(base.charAt(0)) + base.substring(1);
    }
}
