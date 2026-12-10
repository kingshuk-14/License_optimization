package com.riseopt.engine;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/** The Java demo generator must emit byte-identical SAP extracts to shared/demo.ts (golden SHA-256 per table). */
class DemoGeneratorParityTest {
    @Test
    void generatesByteIdenticalExtracts() throws Exception {
        JsonNode golden = new ObjectMapper().readTree(getClass().getResourceAsStream("/parity/demo-parity.json"));
        Map<String, List<Map<String, String>>> tables = DemoLandscapeGenerator.generate().tables();
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        golden.get("tables").fields().forEachRemaining(e -> {
            List<Map<String, String>> rows = tables.get(e.getKey());
            assertThat(rows).as(e.getKey()).isNotNull();
            assertThat(rows.size()).as(e.getKey() + " rows").isEqualTo(e.getValue().get("rows").asInt());
            String sha = HexFormat.of().formatHex(md.digest(DemoLandscapeGenerator.tableToCsv(rows).getBytes(StandardCharsets.UTF_8)));
            assertThat(sha).as(e.getKey() + " sha256").isEqualTo(e.getValue().get("sha256").asText());
        });
    }
}
