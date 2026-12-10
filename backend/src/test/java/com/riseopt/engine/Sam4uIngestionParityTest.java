package com.riseopt.engine;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.io.InputStream;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

/**
 * SAM4U extractor support: SE16N exports of /SAM4U/BEXDUSE must be detected, mapped and ingested exactly like the
 * TypeScript engine (golden values in parity/sam4u-parity.json, produced by scripts/gen-sam4u-fixture.ts).
 */
class Sam4uIngestionParityTest {
    static final String[] FILES = {"PRD_BW__SAM4U_BEXDUSE.txt", "PRD_ECC__SAM4U_BEXDUSE.txt", "S4_DEV__SAM4U_BEXDUSE.txt"};

    @Test
    void detectsBexduseByFileNameAndHeaders() {
        assertThat(ExtractParsers.detectTable("PRD_ECC__SAM4U_BEXDUSE.txt", Set.of())).isEqualTo("BEXDUSE");
        assertThat(ExtractParsers.detectTable("export.xlsx.txt", Set.of("MANDT", "BNAME", "PROGRAM_NAME", "TYP", "LASTUSEDDATE"))).isEqualTo("BEXDUSE");
        assertThat(ExtractParsers.detectSid("PRD_ECC__SAM4U_BEXDUSE.txt", "BEXDUSE")).isEqualTo("PRD_ECC");
        assertThat(ExtractParsers.detectSid("S4_DEV-BEXDUSE.csv", "BEXDUSE")).isEqualTo("S4_DEV");
    }

    @Test
    void monthOnlyDatesBecomeMonthEnd() {
        assertThat(Ingestion.monthEnd("202302", "2026-11-30")).isEqualTo("2023-02-28");
        assertThat(Ingestion.monthEnd("2024-02", "2026-11-30")).isEqualTo("2024-02-29");
        assertThat(Ingestion.monthEnd("04.2023", "2026-11-30")).isEqualTo("2023-04-30");
        assertThat(Ingestion.monthEnd("202612", "2026-11-30")).isEqualTo("2026-11-30"); // capped at extraction date
        assertThat(Ingestion.monthEnd("202613", "2026-11-30")).isNull();
        assertThat(Ingestion.usageEntryType("RE")).isEqualTo("REPORT");
        assertThat(Ingestion.usageEntryType("WDYA")).isEqualTo("WEBDYNPRO");
        assertThat(Ingestion.usageEntryType("ODATA")).isEqualTo("FIORI_ODATA");
    }

    @Test
    void sam4uIngestionMatchesTypeScriptGolden() throws Exception {
        JsonNode golden = new ObjectMapper().readTree(getClass().getResourceAsStream("/parity/sam4u-parity.json"));
        List<ExtractParsers.Upload> uploads = new ArrayList<>();
        for (String f : FILES) try (InputStream in = getClass().getResourceAsStream("/parity/sam4u/" + f)) {
            uploads.add(new ExtractParsers.Upload(f, in.readAllBytes()));
        }
        ExtractParsers.Parsed parsed = ExtractParsers.parseUploads(uploads);
        for (int i = 0; i < FILES.length; i++) {
            JsonNode g = golden.get("report").get(i);
            ExtractParsers.ParsedFile p = parsed.report().get(i);
            assertThat(p.table()).isEqualTo(g.get("table").asText());
            assertThat(p.sid()).isEqualTo(g.get("sid").asText());
            assertThat(p.rows()).isEqualTo(g.get("rows").asInt());
        }

        Map<String, List<Map<String, String>>> tables = new HashMap<>(DemoLandscapeGenerator.generate().tables());
        tables.remove("SUSG");
        tables.putAll(parsed.tables());
        Ingestion.Result r = Ingestion.ingest(tables, new Ingestion.Options(DemoLandscapeGenerator.EXTRACTION_DATE, 12, Model.TierWeights.DEFAULT, null));

        @SuppressWarnings("unchecked") Map<String, Object> st = (Map<String, Object>) r.stats().get("sam4u");
        golden.get("sam4u").fields().forEachRemaining(e -> assertThat(((Number) st.get(e.getKey())).longValue()).as("sam4u." + e.getKey()).isEqualTo(e.getValue().asLong()));
        assertThat(r.execRows()).hasSize(golden.get("execRows").asInt());
        assertThat(r.model().users.stream().mapToDouble(u -> u.assignedWeight).sum()).isCloseTo(golden.get("fue").get("assigned").asDouble(), within(1e-3));
        assertThat(r.model().users.stream().mapToDouble(u -> u.activeWeight).sum()).isCloseTo(golden.get("fue").get("active").asDouble(), within(1e-3));
        assertThat(r.model().users.stream().filter(u -> u.dormant).count()).isEqualTo(golden.get("fue").get("dormant").asLong());
        assertThat(r.execRows().stream().anyMatch(x -> x.entryType().equals("REPORT") && x.entry().equals("RFITEMGL"))).isTrue();
        assertThat(r.execRows().stream().anyMatch(x -> x.entryType().equals("WEBDYNPRO") && x.entry().equals("FITV_POWL_TRIPS"))).isTrue();
    }
}
