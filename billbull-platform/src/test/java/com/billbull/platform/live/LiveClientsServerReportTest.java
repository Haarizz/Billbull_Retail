package com.billbull.platform.live;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;

import com.billbull.platform.agent.AgentResponse;
import com.billbull.platform.fleet.FleetReport;
import com.billbull.platform.tenant.Tenant;
import com.billbull.platform.tenant.TenantStatus;
import com.fasterxml.jackson.databind.ObjectMapper;

/** A client with no agent is shown from its server's report. */
class LiveClientsServerReportTest {

    private final ObjectMapper mapper = new ObjectMapper();
    private final Instant now = Instant.parse("2026-11-29T05:45:00Z");

    @Test
    void aTillHeartbeatMakesTheClientOnline() throws Exception {
        Map<String, Object> row = row(null);
        apply(row, report(now.minusSeconds(30), "active", true, 1));

        assertThat(row.get("connection")).isEqualTo("ONLINE");
        assertThat(row.get("source")).isEqualTo("SERVER");
        assertThat(row.get("error")).isNull();
        Map<String, Object> totals = LiveClientsService.totals(List.of(row));
        assertThat(totals.get("clientsOnline")).isEqualTo(1);
        assertThat(totals.get("terminalsOnline")).isEqualTo(1L);
        assertThat(totals.get("invoicesToday")).isEqualTo(4L);
    }

    @Test
    void runningDownAndSilentAreToldApart() throws Exception {
        Map<String, Object> running = row(null);
        apply(running, report(now, "active", true, 0));
        assertThat(running.get("connection")).isEqualTo("RUNNING");

        Map<String, Object> failed = row(null);
        apply(failed, report(now, "failed", false, 0));
        assertThat(failed.get("connection")).isEqualTo("DOWN");
        assertThat((String) failed.get("error")).contains("billbull-demo is failed");

        Map<String, Object> silent = row(null);
        apply(silent, report(now.minusSeconds(181), "active", true, 1));
        assertThat(silent.get("connection")).isEqualTo("NO_REPORT");
        assertThat(silent.get("pos")).isNull();
    }

    @Test
    void anAgentThatAnswersOrShouldAnswerIsNotOverridden() throws Exception {
        Map<String, Object> unreachable = row(new AgentResponse(0, null, 4000, "refused"));
        apply(unreachable, report(now, "active", true, 1));
        assertThat(unreachable.get("connection")).isEqualTo("UNREACHABLE");

        Map<String, Object> live = row(new AgentResponse(200, mapper.readTree("{\"devices\":[]}"), 10, null));
        apply(live, report(now, "active", true, 1));
        assertThat(live.get("connection")).isEqualTo("OFFLINE");
        assertThat(live.get("source")).isNull();
    }

    private void apply(Map<String, Object> row, FleetReport report) {
        LiveClientsService.applyServerReport(row, report, mapper, now);
    }

    private Map<String, Object> row(AgentResponse r) {
        Tenant t = new Tenant();
        t.id = 1L;
        t.code = "demo";
        t.name = "Demo";
        t.status = TenantStatus.ONBOARDING;
        return LiveClientsService.summarize(t, r, mapper);
    }

    private FleetReport report(Instant at, String state, boolean listening, int tills) throws Exception {
        return new FleetReport(1L, "vps1", at, mapper.readTree("""
                {"code":"demo","unit":"billbull-demo","state":"%s","listening":%s,
                 "pos":{"terminalsOnline":%d,"terminalsTotal":2},"sales":{"invoicesToday":4},"openPosSessions":[]}
                """.formatted(state, listening, tills)));
    }
}
