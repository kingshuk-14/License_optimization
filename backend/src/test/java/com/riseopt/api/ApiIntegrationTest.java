package com.riseopt.api;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.MethodOrderer;
import org.junit.jupiter.api.Order;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestMethodOrder;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/**
 * End-to-end REST test of the Spring Boot backend on a real embedded PostgreSQL 16 (Flyway V1–V4):
 * JWT auth, demo seeding, every drill-down endpoint, manual + AI simulation, clone, compare, runbook export,
 * zero-footprint upload of the demo extract pack, and tenant isolation. Numbers must equal the edge (TypeScript) stack.
 */
@SpringBootTest
@AutoConfigureMockMvc
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
class ApiIntegrationTest {
    static final EmbeddedPostgres PG;
    static {
        try { PG = EmbeddedPostgres.builder().start(); } catch (IOException e) { throw new IllegalStateException(e); }
    }

    @DynamicPropertySource
    static void props(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", () -> PG.getJdbcUrl("postgres", "postgres"));
        r.add("spring.datasource.username", () -> "postgres");
        r.add("spring.datasource.password", () -> "postgres");
        r.add("app.jwt.secret", () -> "integration-test-secret-integration-test-secret");
        r.add("app.report.anthropic-api-key", () -> "");   // never call the real Claude API from tests
    }

    @AfterAll
    static void stop() throws IOException { PG.close(); }

    @Autowired MockMvc mvc;
    final ObjectMapper om = new ObjectMapper();

    static String token;
    static long snapshotId;
    static long aiScenarioId;
    static long manualScenarioId;

    JsonNode json(MvcResult r) throws Exception { return om.readTree(r.getResponse().getContentAsString(StandardCharsets.UTF_8)); }

    JsonNode call(MockHttpServletRequestBuilder b, int expected) throws Exception {
        if (token != null) b.header("Authorization", "Bearer " + token);
        MvcResult r = mvc.perform(b).andReturn();
        assertThat(r.getResponse().getStatus()).as(r.getRequest().getMethod() + " " + r.getRequest().getRequestURI() + " → " + r.getResponse().getContentAsString()).isEqualTo(expected);
        String ct = r.getResponse().getContentType();
        return ct != null && ct.contains("json") ? json(r) : null;
    }

    JsonNode postJson(String url, Object body, int expected) throws Exception {
        return call(post(url).contentType(MediaType.APPLICATION_JSON).content(om.writeValueAsString(body)), expected);
    }

    @Test @Order(1)
    void healthAndAuthentication() throws Exception {
        assertThat(call(get("/api/health"), 200).get("status").asText()).isEqualTo("UP");
        assertThat(call(get("/api/snapshots"), 401).get("error").asText()).isEqualTo("Missing bearer token");
        assertThat(call(get("/api/snapshots").header("Authorization", "Bearer not-a-jwt"), 401).get("error").asText()).isEqualTo("Invalid or expired token");
        postJson("/api/auth/login", Map.of("email", AuthController.DEMO_EMAIL, "password", "wrong"), 401);
        // V3 seed: BCrypt hash of the demo password
        JsonNode login = postJson("/api/auth/login", Map.of("email", AuthController.DEMO_EMAIL, "password", AuthController.DEMO_PASSWORD), 200);
        token = login.get("token").asText();
        assertThat(login.get("tenantName").asText()).isEqualTo("Demo Enterprise AG");
        assertThat(login.get("user").get("role").asText()).isEqualTo("ADMIN");
        assertThat(call(get("/api/auth/me"), 200).get("user").get("email").asText()).isEqualTo(AuthController.DEMO_EMAIL);
        assertThat(call(get("/api/ruleset"), 200).get("rules").size()).isGreaterThan(150);
        assertThat(call(get("/api/contracts"), 200).size()).isEqualTo(1);
    }

    @Test @Order(2)
    void seedDemoLandscapeAndOverviewMatchesEdge() throws Exception {
        JsonNode res = call(post("/api/snapshots/demo"), 201);
        snapshotId = res.get("snapshotId").asLong();
        assertThat(res.get("status").asText()).isEqualTo("READY");
        assertThat(res.get("stats").get("consolidatedUsers").asInt()).isEqualTo(1200);
        assertThat(res.get("stats").get("daDocuments").asInt()).isEqualTo(33649);
        JsonNode list = call(get("/api/snapshots"), 200);
        assertThat(list.get(0).get("snapshot_id").asLong()).isEqualTo(snapshotId);
        assertThat(list.get(0).get("stats").get("roles").asInt()).isEqualTo(45);

        JsonNode o = call(get("/api/analytics/" + snapshotId + "/overview"), 200);
        JsonNode k = o.get("kpis");
        assertThat(k.get("totalUsers").asInt()).isEqualTo(1200);
        assertThat(k.get("dormantUsers").asInt()).isEqualTo(146);
        assertThat(k.get("excludedAccounts").asInt()).isEqualTo(72);
        assertThat(k.get("interfaces").asInt()).isEqualTo(14);
        assertThat(k.get("assignedFue").asDouble()).isCloseTo(686.2, within(0.01));
        assertThat(k.get("activeFue").asDouble()).isCloseTo(228.333, within(0.01));
        assertThat(k.get("daNet").asDouble()).isCloseTo(15146.2, within(0.01));
        assertThat(k.get("contractedFue").asDouble()).isEqualTo(1000);
        assertThat(o.get("tiers").size()).isEqualTo(4);
        assertThat(o.get("waterfall").size()).isEqualTo(5);
        assertThat(o.get("waterfall").get(4).get("value").asDouble()).isCloseTo(228.333, within(0.01));
        assertThat(o.get("da").get("byType").size()).isEqualTo(9);
        assertThat(o.get("contract").get("years").asDouble()).isEqualTo(5.0);
    }

    @Test @Order(3)
    void drillDownEndpoints() throws Exception {
        String base = "/api/analytics/drilldown/" + snapshotId;
        assertThat(call(get(base + "/modules"), 200).size()).isGreaterThan(3);
        assertThat(call(get(base + "/modules").param("by", "department"), 200).size()).isGreaterThan(3);
        JsonNode roles = call(get(base + "/roles"), 200);
        assertThat(roles.size()).isEqualTo(45);
        assertThat(call(get(base + "/roles").param("q", "buyer"), 200).size()).isGreaterThanOrEqualTo(1);
        JsonNode role = call(get(base + "/roles/Z_MM_BUYER"), 200);
        assertThat(role.get("authorizations").size()).isGreaterThan(0);
        assertThat(role.get("members").size()).isGreaterThan(0);
        call(get(base + "/roles/NO_SUCH_ROLE"), 404);
        JsonNode cohorts = call(get(base + "/cohorts"), 200);
        assertThat(cohorts.size()).isEqualTo(4);
        JsonNode users = call(get(base + "/users").param("size", "10").param("sort", "user_name").param("dir", "ASC"), 200);
        assertThat(users.get("totalElements").asInt()).isEqualTo(1200);
        assertThat(users.get("content").size()).isEqualTo(10);
        assertThat(users.get("aggregates").get("assigned").asDouble()).isCloseTo(686.2, within(0.01));
        assertThat(call(get(base + "/users").param("waterfall", "DORMANT"), 200).get("totalElements").asInt()).isEqualTo(146);
        assertThat(call(get(base + "/users").param("sid", "PRD_BW").param("size", "1"), 200).get("totalElements").asInt()).isGreaterThan(0);
        JsonNode found = call(get(base + "/users").param("q", "STHOMPSON"), 200);
        int uid = -1;
        for (JsonNode n : found.get("content")) if (n.get("userName").asText().equals("STHOMPSON")) uid = n.get("id").asInt();
        assertThat(uid).isPositive();
        JsonNode user = call(get(base + "/users/" + uid), 200);
        assertThat(user.get("user").get("userName").asText()).isEqualTo("STHOMPSON");
        assertThat(user.get("executions").size()).isGreaterThan(0);
        assertThat(user.get("authorizations").size()).isGreaterThan(0);
        assertThat(call(get(base + "/excluded"), 200).size()).isEqualTo(72);
        JsonNode ifaces = call(get(base + "/da/interfaces"), 200);
        assertThat(ifaces.size()).isEqualTo(14);
        assertThat(call(get(base + "/da/interfaces").param("docType", "SALES"), 200).size()).isGreaterThan(0);
        assertThat(call(get(base + "/da/monthly"), 200).size()).isGreaterThanOrEqualTo(12);
        JsonNode docs = call(get(base + "/da/documents").param("docType", "INVOICE").param("size", "5"), 200);
        assertThat(docs.get("content").size()).isEqualTo(5);
        String num = docs.get("content").get(0).get("sap_doc_number").asText();
        JsonNode doc = call(get(base + "/da/documents/" + num), 200);
        assertThat(doc.get("document").get("audit").size()).isGreaterThan(0);
    }

    @Test @Order(4)
    void aiPlansMatchGoldenValuesAfterReloadFromPostgres() throws Exception {
        // the model is rehydrated from PostgreSQL here — results must equal the in-memory TypeScript/Java golden values
        // v1.4: golden values moved slightly because the Self-Service weight is now exactly 1/30 (was 0.0333)
        // rulefix: golden values regenerated for ruleset RLS-SDG2024-2026.3 (same values as parity/demo-parity.json)
        // rules2: golden values regenerated for ruleset RLS-SDG2024-2026.4 (same values as parity/demo-parity.json)
        Map<String, double[]> golden = Map.of("CONSERVATIVE", new double[]{4, 106.3, 0}, "BALANCED", new double[]{12, 170.067, 4606.84}, "AGGRESSIVE", new double[]{22, 226.1, 7845.5});
        for (Map.Entry<String, double[]> g : golden.entrySet()) {
            JsonNode r = postJson("/api/simulations/ai/run", Map.of("snapshotId", snapshotId, "profile", g.getKey()), 201);
            assertThat(r.get("actions").size()).as(g.getKey() + " actions").isEqualTo((int) g.getValue()[0]);
            assertThat(r.get("impact").get("fueSaved").asDouble()).as(g.getKey() + " fueSaved").isCloseTo(g.getValue()[1], within(1e-3));
            assertThat(r.get("impact").get("daSaved").asDouble()).as(g.getKey() + " daSaved").isCloseTo(g.getValue()[2], within(0.01));
            assertThat(r.get("impact").get("disruptionRiskCount").asInt()).isZero();
            assertThat(r.get("summary").asText()).startsWith(g.getKey() + " plan:");
            if (g.getKey().equals("BALANCED")) aiScenarioId = r.get("scenario").get("scenario_id").asLong();
        }
        JsonNode t = postJson("/api/simulations/ai/run", Map.of("snapshotId", snapshotId, "profile", "BALANCED", "targetFueReduction", 150), 201);
        assertThat(t.get("actions").size()).isEqualTo(11);
        assertThat(t.get("impact").get("fueSaved").asDouble()).isCloseTo(158.467, within(1e-3));
        postJson("/api/simulations/ai/run", Map.of("snapshotId", snapshotId, "profile", "NOPE"), 400);
    }

    @Test @Order(5)
    void manualSimulatorCloneCompareAndRunbook() throws Exception {
        JsonNode wb = call(get("/api/simulations/workbench/" + snapshotId), 200);
        assertThat(wb.get("roles").size()).isEqualTo(45);
        assertThat(wb.get("dormant").size()).isEqualTo(146);
        assertThat(wb.get("interfaces").size()).isEqualTo(14);
        int dormantId = wb.get("dormant").get(0).get("id").asInt();

        JsonNode sc = postJson("/api/simulations/scenarios", Map.of("snapshotId", snapshotId, "scenarioName", "IT manual"), 201);
        manualScenarioId = sc.get("scenario").get("scenario_id").asLong();
        assertThat(sc.get("impact").get("fueSaved").asDouble()).isZero();
        JsonNode added = postJson("/api/simulations/scenarios/" + manualScenarioId + "/actions",
                Map.of("actionType", "LOCK_DORMANT_USER", "params", Map.of("userIds", java.util.List.of(dormantId))), 201);
        assertThat(added.get("actions").size()).isEqualTo(1);
        double saved = added.get("impact").get("fueSaved").asDouble();
        assertThat(saved).isGreaterThan(0);
        assertThat(added.get("actions").get(0).get("result").get("zeroDisruptionVerified").asBoolean()).isTrue();
        long actionId = added.get("actions").get(0).get("id").asLong();
        JsonNode disabled = call(patch("/api/simulations/scenarios/" + manualScenarioId + "/actions/" + actionId)
                .contentType(MediaType.APPLICATION_JSON).content("{\"enabled\":false}"), 200);
        assertThat(disabled.get("impact").get("fueSaved").asDouble()).isZero();
        postJson("/api/simulations/scenarios/" + manualScenarioId + "/actions", Map.of("actionType", "BOGUS"), 400);
        JsonNode preview = postJson("/api/simulations/preview/" + snapshotId,
                Map.of("actions", java.util.List.of(Map.of("actionType", "LOCK_DORMANT_USER", "params", Map.of("userIds", java.util.List.of(dormantId))))), 200);
        assertThat(preview.get("fueSaved").asDouble()).isCloseTo(saved, within(1e-9));
        call(delete("/api/simulations/scenarios/" + manualScenarioId + "/actions/" + actionId), 200);

        JsonNode clone = postJson("/api/simulations/scenarios/" + aiScenarioId + "/clone", Map.of(), 201);
        assertThat(clone.get("scenario").get("simulation_mode").asText()).isEqualTo("MANUAL");
        assertThat(clone.get("actions").size()).isEqualTo(12);
        assertThat(clone.get("impact").get("fueSaved").asDouble()).isCloseTo(170.067, within(1e-3));
        long cloneId = clone.get("scenario").get("scenario_id").asLong();

        JsonNode cmp = call(get("/api/simulations/compare").param("ids", aiScenarioId + "," + cloneId + "," + manualScenarioId), 200);
        assertThat(cmp.get("scenarios").size()).isEqualTo(3);
        assertThat(cmp.get("baseline").get("simulatedFue").asDouble()).isCloseTo(686.2, within(1e-3));
        assertThat(cmp.get("scenarios").get(0).get("fueSaved").asDouble()).isCloseTo(170.067, within(1e-3));
        assertThat(call(get("/api/simulations/scenarios").param("snapshotId", String.valueOf(snapshotId)), 200).size()).isEqualTo(6);

        MvcResult md = mvc.perform(get("/api/simulations/scenarios/" + aiScenarioId + "/runbook").header("Authorization", "Bearer " + token)).andReturn();
        assertThat(md.getResponse().getStatus()).isEqualTo(200);
        assertThat(md.getResponse().getHeader("Content-Disposition")).contains("runbook_AI_BALANCED_plan.md");
        String mdBody = md.getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(mdBody).startsWith("# SAP License Remediation Runbook — AI BALANCED plan").contains("**SU10**").contains("**PFCG**");
        MvcResult csv = mvc.perform(get("/api/simulations/scenarios/" + aiScenarioId + "/runbook").param("format", "csv").header("Authorization", "Bearer " + token)).andReturn();
        assertThat(csv.getResponse().getContentAsString(StandardCharsets.UTF_8)).startsWith("Step,Transaction,Action,Object,Detail");

        JsonNode renamed = call(patch("/api/simulations/scenarios/" + manualScenarioId).contentType(MediaType.APPLICATION_JSON).content("{\"scenarioName\":\"Renamed\"}"), 200);
        assertThat(renamed.get("scenario_name").asText()).isEqualTo("Renamed");
        call(delete("/api/simulations/scenarios/" + manualScenarioId), 200);
        call(get("/api/simulations/scenarios/" + manualScenarioId), 404);
    }

    @Test @Order(6)
    void uploadOfDemoExtractPackReproducesTheDemoSnapshot() throws Exception {
        MvcResult pack = mvc.perform(get("/api/snapshots/demo/extract-pack").header("Authorization", "Bearer " + token)).andReturn();
        byte[] zip = pack.getResponse().getContentAsByteArray();
        int entries = 0;
        try (ZipInputStream z = new ZipInputStream(new ByteArrayInputStream(zip))) {
            ZipEntry e;
            while ((e = z.getNextEntry()) != null) { entries++; z.transferTo(new ByteArrayOutputStream()); }
        }
        assertThat(entries).isGreaterThan(20);
        JsonNode res = call(multipart("/api/snapshots/upload")
                .file(new MockMultipartFile("files", "demo_enterprise_sap_extracts.zip", "application/zip", zip))
                .param("extractionDate", "2026-11-30").param("windowMonths", "12").param("snapshotName", "Uploaded pack"), 201);
        long upId = res.get("snapshotId").asLong();
        assertThat(res.get("stats").get("files").size()).isEqualTo(entries);
        JsonNode k = call(get("/api/analytics/" + upId + "/overview"), 200).get("kpis");
        assertThat(k.get("totalUsers").asInt()).isEqualTo(1200);
        assertThat(k.get("assignedFue").asDouble()).isCloseTo(686.2, within(0.01));
        assertThat(k.get("activeFue").asDouble()).isCloseTo(228.333, within(0.01));
        assertThat(k.get("daNet").asDouble()).isCloseTo(15146.2, within(0.01));
        // missing USR02 → 422 with recognition report
        JsonNode bad = call(multipart("/api/snapshots/upload").file(new MockMultipartFile("files", "random.csv", "text/csv", "A,B\n1,2\n".getBytes())), 422);
        assertThat(bad.get("error").asText()).contains("USR02 extract missing").contains("random.csv→?");
        call(delete("/api/snapshots/" + upId), 200);
        call(get("/api/analytics/" + upId + "/overview"), 404);
    }

    @Test @Order(7)
    void tenantIsolation() throws Exception {
        String demoToken = token;
        JsonNode reg = postJson("/api/auth/register", Map.of("tenantName", "Other Corp", "email", "it@other.example", "password", "Secret#2026", "fullName", "Other Admin"), 201);
        postJson("/api/auth/register", Map.of("tenantName", "Other Corp 2", "email", "it@other.example", "password", "Secret#2026"), 409);
        postJson("/api/auth/register", Map.of("tenantName", "x", "email", "y@z", "password", "short"), 400);
        token = reg.get("token").asText();
        try {
            assertThat(call(get("/api/snapshots"), 200).size()).isZero();
            call(get("/api/analytics/" + snapshotId + "/overview"), 404);
            call(get("/api/analytics/drilldown/" + snapshotId + "/users"), 404);
            call(get("/api/simulations/workbench/" + snapshotId), 404);
            call(get("/api/simulations/scenarios/" + aiScenarioId), 404);
            call(delete("/api/snapshots/" + snapshotId), 404);
            postJson("/api/simulations/ai/run", Map.of("snapshotId", snapshotId, "profile", "BALANCED"), 404);
            assertThat(call(get("/api/simulations/scenarios"), 200).size()).isZero();
        } finally {
            token = demoToken;
        }
        assertThat(call(get("/api/analytics/" + snapshotId + "/overview"), 200).get("kpis").get("totalUsers").asInt()).isEqualTo(1200);
    }

    /** v1.5: client report endpoints behave like the edge API (no key -> narrative null, client uses the rule-based writer). */
    @Test @Order(8)
    void reportEndpoints() throws Exception {
        JsonNode cfg = call(get("/api/reports/config"), 200);
        assertThat(cfg.get("aiAvailable").asBoolean()).isFalse();
        assertThat(cfg.get("model").asText()).isEqualTo("claude-opus-5-5");
        assertThat(cfg.get("reason").asText()).contains("ANTHROPIC_API_KEY");
        assertThat(cfg.toString()).doesNotContain("sk-");
        JsonNode ok = postJson("/api/reports/narrative", Map.of("facts", Map.of("meta", Map.of(), "licence", Map.of(), "digitalAccess", Map.of(), "findings", java.util.List.of())), 200);
        assertThat(ok.get("narrative").isNull()).isTrue();
        assertThat(ok.get("source").asText()).isEqualTo("unavailable");
        assertThat(postJson("/api/reports/narrative", Map.of("facts", Map.of("meta", 1)), 400).get("error").asText()).contains("ReportFacts");
        String t = token; token = null;
        try { postJson("/api/reports/narrative", Map.of("facts", Map.of()), 401); } finally { token = t; }
    }

    /** v1.7: ECC → S/4HANA / RISE assessment data has the same shape and figures as the edge API. */
    @Test @Order(9)
    void eccAssessmentData() throws Exception {
        JsonNode d = call(get("/api/ecc/" + snapshotId), 200);
        assertThat(d.get("snapshot").get("snapshotId").asLong()).isEqualTo(snapshotId);
        assertThat(d.get("snapshot").get("windowMonths").asInt()).isEqualTo(12);
        assertThat(d.get("users").size()).isEqualTo(1200);
        assertThat(d.get("accounts").size()).isEqualTo(1533);
        assertThat(d.get("interfaces").size()).isEqualTo(14);
        assertThat(d.get("digitalAccess").size()).isEqualTo(9);
        assertThat(d.get("entitlements").size()).isEqualTo(10);
        assertThat(d.get("weights").get("ADVANCED").asDouble()).isEqualTo(1.0);
        int cb = 0, linked = 0, technical = 0;
        for (JsonNode a : d.get("accounts")) {
            if (a.get("licType").asText().equals("CB")) cb++;
            if (!a.get("userId").isNull()) linked++;
            if (a.get("status").asText().equals("TECHNICAL")) technical++;
        }
        assertThat(cb).isEqualTo(963);
        assertThat(linked).isEqualTo(1447);
        assertThat(technical).isEqualTo(14);
        JsonNode u0 = d.get("users").get(0);
        assertThat(u0.has("trimmedTier") && u0.has("assignedTier") && u0.get("sids").isArray()).isTrue();
        double net = 0;
        for (JsonNode x : d.get("digitalAccess")) net += x.get("netUnits").asDouble();
        assertThat(net).isCloseTo(15146.2, within(0.01));
        call(get("/api/ecc/999999"), 404);
    }
}
