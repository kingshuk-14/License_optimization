package com.riseopt.engine;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * The Java default ruleset must equal the TypeScript one rule by rule (golden parity/ruleset-parity.json, written by
 * scripts/gen-ruleset-sql.ts and checked against shared/catalog.ts by tests/ruleset.test.ts).
 */
class RulesetParityTest {
    static final List<Rulesets.RuleDef> RULES = Rulesets.defaultRuleset();

    static Tier tier(String obj, String field, String low) {
        return RULES.stream().filter(r -> r.authObject().equals(obj) && r.authField().equals(field) && r.valLow().equals(low) && r.valHigh().isEmpty())
                .map(Rulesets.RuleDef::tier).findFirst().orElse(null);
    }

    @Test
    void javaRulesetEqualsTypeScriptGolden() throws Exception {
        JsonNode golden = new ObjectMapper().readTree(getClass().getResourceAsStream("/parity/ruleset-parity.json"));
        assertThat(golden.get("version").asText()).isEqualTo(Catalog.RULESET_VERSION);
        Map<String, String> ts = new HashMap<>();
        for (JsonNode r : golden.get("rules"))
            ts.put(r.get("authObject").asText() + "|" + r.get("authField").asText() + "|" + r.get("valLow").asText() + "|" + r.get("valHigh").asText(),
                    r.get("tier").asText() + "|" + r.get("description").asText());
        Map<String, String> java = new HashMap<>();
        for (Rulesets.RuleDef r : RULES)
            java.put(r.authObject() + "|" + r.authField() + "|" + r.valLow() + "|" + r.valHigh(), r.tier().name() + "|" + r.description());
        assertThat(java).isEqualTo(ts);
    }

    @Test
    void sdg2024RetieringAndDeleteFloor() {
        assertThat(Catalog.RULESET_VERSION).isEqualTo("RLS-SDG2024-2026.4").doesNotContain("STAR");
        assertThat(tier("S_TCODE", "TCD", "ME29N")).isEqualTo(Tier.SELF_SERVICE);
        assertThat(tier("V_VBAK_VKO", "ACTVT", "01")).isEqualTo(Tier.CORE);
        assertThat(tier("S_RFC", "RFC_NAME", "BAPI_SALESORDER_CREATEFROMDAT2")).isEqualTo(Tier.CORE);
        assertThat(tier("K_CSKS_PLA", "ACTVT", "02")).isEqualTo(Tier.ADVANCED);
        assertThat(tier("F_BKPF_BUK", "ACTVT", "02")).isEqualTo(Tier.ADVANCED);
        assertThat(tier("S_RS_COMP", "ACTVT", "06")).isNotEqualTo(Tier.SELF_SERVICE).isEqualTo(Tier.CORE);
        assertThat(tier("S_RS_ADMWB", "ACTVT", "06")).isEqualTo(Tier.ADVANCED);
        assertThat(tier("F_PAYRQ", "ACTVT", "06")).isEqualTo(Tier.CORE);
    }

    @Test
    void sdg2024Rev4WarehouseProductionMaterialSe37() {
        for (String t : List.of("LT01", "LT10", "LT03", "LT12")) {
            assertThat(tier("S_TCODE", "TCD", t)).as(t).isEqualTo(Tier.SELF_SERVICE);
            assertThat(tier("L_TCODE", "TCD", t)).as(t).isEqualTo(Tier.SELF_SERVICE);
        }
        assertThat(tier("S_TCODE", "TCD", "CO01")).isEqualTo(Tier.SELF_SERVICE);
        assertThat(tier("C_AFKO_AWK", "ACTVT", "01")).isEqualTo(Tier.SELF_SERVICE);
        assertThat(tier("C_AFKO_AWK", "ACTVT", "02")).isEqualTo(Tier.SELF_SERVICE);
        assertThat(tier("C_AFKO_AWK", "ACTVT", "06")).isEqualTo(Tier.CORE);
        assertThat(tier("S_TCODE", "TCD", "MM01")).isEqualTo(Tier.CORE);
        assertThat(tier("M_MATE_STA", "ACTVT", "01")).isEqualTo(Tier.CORE);
        assertThat(tier("M_MATE_STA", "ACTVT", "02")).isEqualTo(Tier.CORE);
        assertThat(tier("M_MATE_STA", "ACTVT", "06")).isEqualTo(Tier.CORE);
        assertThat(tier("S_TCODE", "TCD", "SE37")).isEqualTo(Tier.ADVANCED);
        assertThat(tier("S_DEVELOP", "ACTVT", "16")).isEqualTo(Tier.ADVANCED);
        assertThat(tier("S_DEVELOP", "ACTVT", "01")).isEqualTo(Tier.DEVELOPER);
        assertThat(tier("S_DEVELOP", "ACTVT", "02")).isEqualTo(Tier.DEVELOPER);
        assertThat(tier("S_DEVELOP", "ACTVT", "06")).isEqualTo(Tier.DEVELOPER);
        assertThat(tier("S_TCODE", "TCD", "PT60")).isEqualTo(Tier.CORE);
    }
}
