package com.riseopt.engine;

import com.riseopt.engine.DigitalAccessEngine.RawDaDoc;
import com.riseopt.engine.Model.DaDocument;
import com.riseopt.engine.Model.InterfaceUser;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.within;

/** v1.4 Digital Access fixes (mirror of tests/digital-access.test.ts): AWKEY resolution, VBAK/CDHDR dedup, FI identity, 1/30 weight. */
class DigitalAccessDedupTest {
    static final String SID = "PRD", IFACE = "SFDC_RFC";

    @SafeVarargs
    static Map<String, String> row(String... kv) {
        Map<String, String> m = new LinkedHashMap<>();
        for (int i = 0; i < kv.length; i += 2) m.put(kv[i], kv[i + 1]);
        return m;
    }

    static Map<String, String> bkpf(String... kv) {
        Map<String, String> m = row("SID", SID, "BUKRS", "1000", "GJAHR", "2026", "CPUDT", "20260315", "USNAM", IFACE, "LINE_ITEMS", "2");
        m.putAll(row(kv));
        return m;
    }

    record Run(List<DaDocument> docs, Map<String, Object> stats) {}

    @SuppressWarnings("unchecked")
    static Run run(Map<String, List<Map<String, String>>> tables) {
        Map<String, List<Map<String, String>>> t = new HashMap<>(tables);
        t.put("USR02", List.of(row("SID", SID, "BNAME", IFACE, "USTYP", "B", "UFLAG", "0")));
        t.put("INTERFACE_REGISTRY", List.of(row("SID", SID, "BNAME", IFACE, "PARTNER_SYSTEM", "Salesforce", "ORIGIN_CATEGORY", "NON_SAP_3RD_PARTY")));
        Ingestion.Result r = Ingestion.ingest(t, new Ingestion.Options("2026-11-30", 12, Model.TierWeights.DEFAULT, null));
        return new Run(r.daDocs(), (Map<String, Object>) r.stats().get("daStats"));
    }

    static DaDocument fi(Run r, String belnr) {
        return r.docs().stream().filter(d -> d.sourceTable.equals("BKPF") && d.sapDocNumber.equals(belnr)).findFirst().orElseThrow();
    }

    static long creates(Run r) { return r.docs().stream().filter(d -> d.operation.equals("CREATE")).count(); }
    static long dups(Run r) { return ((Number) r.stats().get("duplicates")).longValue(); }

    @Test
    void awkeyLayouts() {
        assertThat(DaKeys.awkeyRefs(SID, "MKPF", "49000001232026")).containsExactly(DaKeys.mkpfKey(SID, "4900000123", "2026", null));
        assertThat(DaKeys.awkeyRefs(SID, "RMRP", "51056000012026")).containsExactly(DaKeys.rbkpKey(SID, "5105600001", "2026", null));
        assertThat(DaKeys.awkeyRefs(SID, "VBRK", "0090000123")).containsExactly(DaKeys.sdKey(SID, "90000123"));
        assertThat(DaKeys.awkeyRefs(SID, "BKPF", "010000000110002026")).containsExactly(DaKeys.fiKey(SID, "1000", "0100000001", "2026", null));
        assertThat(DaKeys.awkeyRefs(SID, "", "49000001232026")).hasSize(2);
        assertThat(DaKeys.awkeyRefs(SID, "VBRK", "  ")).isEmpty();
        // same keys as the TypeScript engine
        assertThat(DaKeys.fiKey(SID, "1000", "0100000001", "2026", null)).isEqualTo("PRD|FI|1000|100000001|2026");
        assertThat(DaKeys.cdhdrKey(SID, "BELEG", "800100001000000012026")).isEqualTo("PRD|FI|1000|100000001|2026");
    }

    @Test
    void goodsMovementPostingIsFollowOn() {
        Run r = run(Map.of(
                "MKPF", List.of(row("SID", SID, "MBLNR", "4900000123", "MJAHR", "2026", "CPUDT", "20260315", "USNAM", IFACE, "LINE_ITEMS", "3")),
                "BKPF", List.of(bkpf("BELNR", "5000000001", "AWTYP", "MKPF", "AWKEY", "49000001232026"))));
        assertThat(fi(r, "5000000001").excludedReason).isEqualTo("DOWNSTREAM_FOLLOW_ON");
    }

    @Test
    void vendorInvoicePostingIsFollowOn() {
        Run r = run(Map.of(
                "RBKP", List.of(row("SID", SID, "BELNR", "5105600001", "GJAHR", "2026", "CPUDT", "20260315", "USNAM", IFACE)),
                "BKPF", List.of(bkpf("BELNR", "5100000001", "AWTYP", "RMRP", "AWKEY", "51056000012026"))));
        assertThat(fi(r, "5100000001").excludedReason).isEqualTo("DOWNSTREAM_FOLLOW_ON");
    }

    @Test
    void otherYearOrSidIsNotFollowOn() {
        Run r = run(Map.of(
                "MKPF", List.of(row("SID", SID, "MBLNR", "4900000123", "MJAHR", "2026", "CPUDT", "20260315", "USNAM", IFACE),
                        row("SID", "QAS", "MBLNR", "4900000999", "MJAHR", "2026", "CPUDT", "20260315", "USNAM", IFACE)),
                "BKPF", List.of(bkpf("BELNR", "5000000003", "AWTYP", "MKPF", "AWKEY", "49000001232025"),
                        bkpf("BELNR", "5000000005", "AWTYP", "MKPF", "AWKEY", "49000009992026"))));
        assertThat(fi(r, "5000000003").excludedReason).isNull();
        assertThat(fi(r, "5000000005").excludedReason).isNull();
    }

    @Test
    void fiNativeSelfReferenceStaysBillable() {
        Run r = run(Map.of("BKPF", List.of(bkpf("BELNR", "0100000001", "AWTYP", "BKPF", "AWKEY", "010000000110002026"))));
        assertThat(fi(r, "0100000001").excludedReason).isNull();
        assertThat(fi(r, "0100000001").weightedUnits).isCloseTo(0.4, within(1e-12));
    }

    @Test
    void vbakAndCdhdrInsertCountedOnce() {
        Run r = run(Map.of(
                "VBAK", List.of(row("SID", SID, "VBELN", "0000012345", "AUART", "ZSF", "ERDAT", "20260315", "ERNAM", IFACE)),
                "CDHDR", List.of(row("SID", SID, "OBJECTCLAS", "VERKBELEG", "OBJECTID", "0000012345", "USERNAME", IFACE, "UDATE", "20260315", "CHANGE_IND", "I"))));
        assertThat(creates(r)).isEqualTo(1);
        assertThat(dups(r)).isEqualTo(1);
        DaDocument d = r.docs().stream().filter(x -> x.operation.equals("CREATE")).findFirst().orElseThrow();
        assertThat(d.sourceTable).isEqualTo("VBAK");
        assertThat(d.auditTrail).contains("also extracted from CDHDR");
    }

    @Test
    void primaryTableWinsWhenCdhdrComesFirst() {
        InterfaceUser i = new InterfaceUser();
        i.id = 1; i.userName = IFACE; i.userType = "B"; i.sid = SID; i.partnerSystem = "Salesforce"; i.origin = "NON_SAP_3RD_PARTY";
        List<RawDaDoc> raw = new ArrayList<>();
        for (String src : List.of("CDHDR", "VBAK"))
            raw.add(new RawDaDoc("SALES", "12345", SID, "2026-03-15", IFACE, "CREATE", src, null, 1, false, null, DaKeys.sdKey(SID, "12345"), null));
        DigitalAccessEngine.Result r = DigitalAccessEngine.score(raw, List.of(i), "2025-11-30", "2026-11-30");
        assertThat(r.docs()).hasSize(1);
        assertThat(r.docs().get(0).sourceTable).isEqualTo("VBAK");
        assertThat(r.stats().duplicates).isEqualTo(1);
    }

    @Test
    void fiIdentityIsCompanyCodeNumberYear() {
        Run twoCc = run(Map.of("BKPF", List.of(bkpf("BELNR", "0100000001", "BUKRS", "1000"), bkpf("BELNR", "0100000001", "BUKRS", "2000"))));
        assertThat(creates(twoCc)).isEqualTo(2);
        Run twoYears = run(Map.of("BKPF", List.of(bkpf("BELNR", "0100000001", "GJAHR", "2025", "CPUDT", "20251215"), bkpf("BELNR", "0100000001"))));
        assertThat(creates(twoYears)).isEqualTo(2);
        Run twice = run(Map.of("BKPF", List.of(bkpf("BELNR", "0100000001"), bkpf("BELNR", "100000001"))));
        assertThat(creates(twice)).isEqualTo(1);
        assertThat(dups(twice)).isEqualTo(1);
        Run withCd = run(Map.of("BKPF", List.of(bkpf("BELNR", "0100000001")),
                "CDHDR", List.of(row("SID", SID, "OBJECTCLAS", "BELEG", "OBJECTID", "800100001000000012026", "USERNAME", IFACE, "UDATE", "20260315", "CHANGE_IND", "I"),
                        row("SID", SID, "OBJECTCLAS", "BELEG", "OBJECTID", "800200001000000012026", "USERNAME", IFACE, "UDATE", "20260315", "CHANGE_IND", "I"))));
        assertThat(creates(withCd)).isEqualTo(2); // BKPF (CC 1000, merged with its CDHDR insert) + CDHDR insert of CC 2000
        assertThat(dups(withCd)).isEqualTo(1);
    }

    @Test
    void selfServiceWeightIsExactlyOneThirtieth() {
        assertThat(Model.TierWeights.DEFAULT.selfService()).isEqualTo(1.0 / 30);
        assertThat(30 * Model.TierWeights.DEFAULT.selfService()).isCloseTo(1.0, within(1e-12));
    }
}
