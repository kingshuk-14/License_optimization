package com.riseopt.engine;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

/**
 * Golden-value parity: the Java engines (ingestion, FUE, Digital Access, AI optimizer) must produce exactly the
 * numbers of the TypeScript engines that run in the edge stack (backend/src/test/resources/parity/demo-parity.json).
 */
class EngineParityTest {
    static JsonNode golden;
    static Ingestion.Result result;

    @BeforeAll
    static void setUp() throws Exception {
        golden = new ObjectMapper().readTree(EngineParityTest.class.getResourceAsStream("/parity/demo-parity.json"));
        DemoLandscapeGenerator.Result demo = DemoLandscapeGenerator.generate();
        result = Ingestion.ingest(demo.tables(), new Ingestion.Options(DemoLandscapeGenerator.EXTRACTION_DATE, 12, Model.TierWeights.DEFAULT, null));
    }

    @Test
    void ingestionStatsMatch() {
        JsonNode s = golden.get("stats");
        Map<String, Object> st = result.stats();
        for (String k : new String[]{"consolidatedUsers", "interfaces", "excludedAccounts", "roles", "authRows", "assignments", "execRows", "daDocuments", "trimProposals"})
            assertThat(((Number) st.get(k)).longValue()).as(k).isEqualTo(s.get(k).asLong());
        @SuppressWarnings("unchecked") Map<String, Object> da = (Map<String, Object>) st.get("daStats");
        s.get("daStats").fields().forEachRemaining(e -> assertThat(((Number) da.get(e.getKey())).longValue()).as("daStats." + e.getKey()).isEqualTo(e.getValue().asLong()));
    }

    @Test
    void eccAccountsAndEntitlementsMatch() {
        // v1.7: every USR02 account with its USR06 licence type, per status and code, as in shared/ingest.ts
        JsonNode g = golden.get("ecc");
        Map<String, Integer> by = new java.util.TreeMap<>();
        for (Ingestion.EccAccount a : result.eccAccounts()) by.merge(a.status() + "|" + a.licType(), 1, Integer::sum);
        Map<String, Integer> want = new java.util.TreeMap<>();
        g.get("accountsByStatusAndType").fields().forEachRemaining(e -> want.put(e.getKey(), e.getValue().asInt()));
        assertThat(by).isEqualTo(want);
        assertThat(result.eccAccounts().stream().filter(a -> a.userId() != null).count()).isEqualTo(g.get("linkedAccounts").asLong());
        @SuppressWarnings("unchecked") java.util.List<Object> ent = (java.util.List<Object>) result.stats().get("eccEntitlements");
        assertThat(ent).hasSize(g.get("entitlements").asInt());
        @SuppressWarnings("unchecked") Map<String, Object> ecc = (Map<String, Object>) result.stats().get("ecc");
        g.get("stats").fields().forEachRemaining(e -> assertThat(((Number) ecc.get(e.getKey())).longValue()).as("ecc." + e.getKey()).isEqualTo(e.getValue().asLong()));
    }

    @Test
    void fueAndDigitalAccessMatch() {
        double assigned = result.model().users.stream().mapToDouble(u -> u.assignedWeight).sum();
        double active = result.model().users.stream().mapToDouble(u -> u.activeWeight).sum();
        long dormant = result.model().users.stream().filter(u -> u.dormant).count();
        assertThat(assigned).isCloseTo(golden.get("fue").get("assigned").asDouble(), within(1e-3));
        assertThat(active).isCloseTo(golden.get("fue").get("active").asDouble(), within(1e-3));
        assertThat(dormant).isEqualTo(golden.get("fue").get("dormant").asLong());
        double daNet = result.daDocs().stream().mapToDouble(d -> d.weightedUnits).sum();
        assertThat(daNet).isCloseTo(golden.get("daNet").asDouble(), within(1e-6));
    }

    @Test
    void aiOptimizerMatchesForAllProfiles() {
        LicenseModel lm = new LicenseModel(result.model());
        for (AiOptimizer.Profile p : AiOptimizer.Profile.values()) {
            AiOptimizer.Plan plan = AiOptimizer.run(lm, p, null, DemoLandscapeGenerator.EXTRACTION_DATE);
            JsonNode g = golden.get("ai").get(p.name());
            assertThat(plan.actions()).as(p + " actions").hasSize(g.get("actions").asInt());
            assertThat(plan.impact().fueSaved()).as(p + " fueSaved").isCloseTo(g.get("fueSaved").asDouble(), within(1e-6));
            assertThat(plan.impact().daSaved()).as(p + " daSaved").isCloseTo(g.get("daSaved").asDouble(), within(1e-6));
            assertThat(plan.impact().disruptionRiskCount()).as(p + " risk").isZero();
        }
        AiOptimizer.Plan t = AiOptimizer.run(lm, AiOptimizer.Profile.BALANCED, 150.0, DemoLandscapeGenerator.EXTRACTION_DATE);
        assertThat(t.actions()).hasSize(golden.get("balancedTarget150").get("actions").asInt());
        assertThat(t.impact().fueSaved()).isCloseTo(golden.get("balancedTarget150").get("fueSaved").asDouble(), within(1e-6));
    }

    @Test
    void zeroDisruptionCheckDetectsBreakage() {
        LicenseModel lm = new LicenseModel(result.model());
        Model.AuthRow me21n = result.model().roleRows.get("Z_MM_BUYER").stream().filter(r -> r.authObject.equals("S_TCODE") && r.valLow.equals("ME21N")).findFirst().orElseThrow();
        SimulationEngine.Action remove = new SimulationEngine.Action(null, "REMOVE_AUTH_FROM_ROLE",
                Map.of("roleName", "Z_MM_BUYER", "rows", java.util.List.of(Map.of("rowId", me21n.id, "keepValues", java.util.List.of()))), true, null, null, null);
        SimulationEngine.Impact impact = SimulationEngine.simulate(lm, java.util.List.of(remove)).impact();
        assertThat(impact.actions().get(0).zeroDisruptionVerified()).isFalse();
        assertThat(impact.actions().get(0).disruptedUserIds()).isNotEmpty();
        assertThat(impact.actions().get(0).disruptionNotes()).contains("loses ME21N");
    }

    @Test
    void valueSetAlgebra() {
        assertThat(ValueSet.of("VA*", "").contains("VA01")).isTrue();
        assertThat(ValueSet.of("VA*", "").contains("VF01")).isFalse();
        assertThat(ValueSet.of("FB01", "FB99").contains("FB60")).isTrue();
        assertThat(ValueSet.of("*", "").intersects(ValueSet.of("ME21N", ""))).isTrue();
        assertThat(ValueSet.of("01", "03").intersects(ValueSet.of("02", ""))).isTrue();
        assertThat(ValueSet.of("03", "").intersects(ValueSet.of("01", ""))).isFalse();
    }
}
