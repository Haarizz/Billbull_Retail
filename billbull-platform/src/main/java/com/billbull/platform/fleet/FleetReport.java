package com.billbull.platform.fleet;

import java.time.Duration;
import java.time.Instant;

import com.fasterxml.jackson.databind.JsonNode;

/** The latest thing a server's reporter said about one client. */
public record FleetReport(long tenantId, String server, Instant reportedAt, JsonNode data) {

    /** Reporters run every minute, so three missed reports means the line is down. */
    public static final Duration FRESH = Duration.ofMinutes(3);

    public boolean fresh(Instant now) {
        return reportedAt.isAfter(now.minus(FRESH));
    }

    /** The backend service is running and listening on its port. */
    public boolean running() {
        return "active".equals(data.path("state").asText()) && data.path("listening").asBoolean(false);
    }
}
