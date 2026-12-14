package com.riseopt.engine;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Consumer;

/**
 * Engine A — "Enterprise Demo Landscape" generator (1,200 users / 3 SIDs / 45 roles / 14 interfaces / ~34k DA documents).
 * Produces SAP table-shaped extracts that flow through exactly the same ingestion pipeline as customer uploads.
 * Deterministic: reproduces the mulberry32 PRNG call sequence of shared/demo.ts so both stacks emit byte-identical data.
 */
public final class DemoLandscapeGenerator {

    public static final String EXTRACTION_DATE = "2026-11-30";
    public static final String WINDOW_START = "2025-12-01";
    public static final double CONTRACTED_FUE = 1000;
    public static final double CONTRACTED_DOCS = 18000;

    public record Result(Map<String, List<Map<String, String>>> tables, double contractedFue, double contractedDocs) {}

    private static volatile JsonNode SPEC;

    static JsonNode spec() {
        if (SPEC == null) {
            synchronized (DemoLandscapeGenerator.class) {
                if (SPEC == null) {
                    try (InputStream in = DemoLandscapeGenerator.class.getResourceAsStream("/demo/demo-landscape-spec.json")) {
                        if (in == null) throw new IllegalStateException("demo-landscape-spec.json missing from classpath");
                        SPEC = new ObjectMapper().readTree(in);
                    } catch (IOException e) { throw new UncheckedIOException(e); }
                }
            }
        }
        return SPEC;
    }

    /** mulberry32 — bit-exact port of the JavaScript implementation. */
    static final class Mulberry32 {
        private int a;
        Mulberry32(long seed) { this.a = (int) seed; }
        double next() {
            a = a + 0x6D2B79F5;
            int t = a;
            t = (t ^ (t >>> 15)) * (t | 1);
            t ^= t + (t ^ (t >>> 7)) * (t | 61);
            return ((t ^ (t >>> 14)) & 0xFFFFFFFFL) / 4294967296.0;
        }
    }

    private static Map<String, String> row(String... kv) {
        Map<String, String> m = new LinkedHashMap<>();
        for (int i = 0; i < kv.length; i += 2) m.put(kv[i], kv[i + 1]);
        return m;
    }
    private static String sapDate(String iso) { return iso.replace("-", ""); }
    private static String addDays(String iso, long n) { return LocalDate.parse(iso).plusDays(n).toString(); }
    private static String pad(int v, int n) { return String.format("%0" + n + "d", v); }
    private static List<String> strList(JsonNode n) { List<String> l = new ArrayList<>(); if (n != null) n.forEach(x -> l.add(x.asText())); return l; }

    /** Builds AGR_1251 rows of a single role from its entry list + overrides (port of roleAuthRows). */
    static List<String[]> roleAuthRows(JsonNode spec, JsonNode org) {
        List<String[]> rows = new ArrayList<>();
        JsonNode tco = spec.get("tcodeOverride");
        if (tco != null) for (JsonNode p : tco) rows.add(new String[]{"S_TCODE", "TCD", p.get(0).asText(), p.get(1).asText()});
        Map<String, Set<String>> fields = new LinkedHashMap<>();
        for (String id : strList(spec.get("entries"))) {
            Catalog.Entry e = Catalog.BY_ID.get(id);
            if (e.type().equals("TCODE") && tco == null) rows.add(new String[]{"S_TCODE", "TCD", id, ""});
            if (e.type().equals("FIORI_ODATA")) rows.add(new String[]{"S_SERVICE", "SRV_NAME", id, ""});
            if (e.type().equals("RFC")) rows.add(new String[]{"S_RFC", "RFC_NAME", id, ""});
            for (Catalog.Check c : e.checks()) fields.computeIfAbsent(c.obj() + "|" + c.field(), k -> new LinkedHashSet<>()).add(c.val());
        }
        JsonNode fo = spec.get("fieldOverride");
        for (Map.Entry<String, Set<String>> f : fields.entrySet()) {
            String[] of = f.getKey().split("\\|");
            if (fo != null && fo.has(f.getKey())) { for (JsonNode p : fo.get(f.getKey())) rows.add(new String[]{of[0], of[1], p.get(0).asText(), p.get(1).asText()}); continue; }
            for (String v : new TreeSet<>(f.getValue())) rows.add(new String[]{of[0], of[1], v, ""});
        }
        if (fo != null) {
            for (Iterator<Map.Entry<String, JsonNode>> it = fo.fields(); it.hasNext(); ) {
                Map.Entry<String, JsonNode> e = it.next();
                if (fields.containsKey(e.getKey())) continue;
                String[] of = e.getKey().split("\\|");
                for (JsonNode p : e.getValue()) rows.add(new String[]{of[0], of[1], p.get(0).asText(), p.get(1).asText()});
            }
        }
        JsonNode extra = spec.get("extra");
        if (extra != null) for (JsonNode x : extra) rows.add(new String[]{x.get(0).asText(), x.get(1).asText(), x.get(2).asText(), x.get(3).asText()});
        JsonNode o = org.get(spec.get("module").asText());
        if (o != null) for (JsonNode x : o) rows.add(new String[]{x.get(0).asText(), x.get(1).asText(), x.get(2).asText(), x.get(3).asText()});
        return rows;
    }

    public static Result generate() { return generate(spec().get("seed").asLong()); }

    public static Result generate(long seed) {
        JsonNode S = spec();
        Mulberry32 rng = new Mulberry32(seed);
        Map<String, List<Map<String, String>>> T = new LinkedHashMap<>();
        for (String t : List.of("USR02", "USER_ADDR", "USR06", "AGR_DEFINE", "AGR_AGRS", "AGR_USERS", "AGR_1251", "USOBT_C", "SUSG",
                "VBAK", "VBRK", "VBFA", "EKKO", "RBKP", "BKPF", "MKPF", "AUFK", "QALS", "QMEL", "CATSDB", "CDHDR", "EDIDC", "SAP_PASSPORT", "INTERFACE_REGISTRY"))
            T.put(t, new ArrayList<>());
        final String END = S.get("extractionDate").asText();
        final String WSTART = S.get("windowStart").asText();
        JsonNode roleSpecs = S.get("roleSpecs"), composites = S.get("composites"), depts = S.get("departments"), org = S.get("org");
        List<String> FIRST = strList(S.get("firstNames")), LAST = strList(S.get("lastNames"));
        Map<String, JsonNode> roleByName = new LinkedHashMap<>();
        for (JsonNode r : roleSpecs) roleByName.put(r.get("name").asText(), r);
        Map<String, List<String>> compChildren = new LinkedHashMap<>();
        for (JsonNode c : composites) compChildren.put(c.get("name").asText(), strList(c.get("children")));

        // ---------------- roles ----------------
        for (JsonNode r : roleSpecs) {
            String name = r.get("name").asText();
            T.get("AGR_DEFINE").add(row("AGR_NAME", name, "TEXT", r.get("text").asText(), "MODULE", r.get("module").asText(), "COMPOSITE", ""));
            List<String[]> rows = roleAuthRows(r, org);
            for (int i = 0; i < rows.size(); i++) {
                String[] x = rows.get(i);
                T.get("AGR_1251").add(row("AGR_NAME", name, "COUNTER", pad(i + 1, 6), "OBJECT", x[0], "AUTH", "T-" + name.substring(2, Math.min(8, name.length())) + pad(i, 4),
                        "FIELD", x[1], "LOW", x[2], "HIGH", x[3], "DELETED", ""));
            }
        }
        for (JsonNode c : composites) {
            T.get("AGR_DEFINE").add(row("AGR_NAME", c.get("name").asText(), "TEXT", c.get("text").asText(), "MODULE", c.get("module").asText(), "COMPOSITE", "X"));
            for (String ch : strList(c.get("children"))) T.get("AGR_AGRS").add(row("AGR_NAME", c.get("name").asText(), "CHILD_AGR", ch));
        }
        for (Catalog.Entry e : Catalog.ENTRIES) {
            String type = e.type().equals("TCODE") ? "TR" : e.type().equals("FIORI_ODATA") ? "HT" : "FU";
            for (Catalog.Check c : e.checks())
                T.get("USOBT_C").add(row("NAME", e.id(), "TYPE", type, "OBJECT", c.obj(), "FIELD", c.field(), "LOW", c.val(), "HIGH", "", "OKFLAG", "Y", "MODULE", e.module(), "TEXT", e.text()));
        }

        // ---------------- human dialog users ----------------
        Set<String> usedNames = new LinkedHashSet<>();
        record Name(String bname, String full, String email) {}
        java.util.function.Supplier<Name> mkName = () -> {
            String f = FIRST.get((int) Math.floor(rng.next() * FIRST.size()));
            String l = LAST.get((int) Math.floor(rng.next() * LAST.size()));
            String base = (f.charAt(0) + l).toUpperCase(Locale.ROOT);
            if (base.length() > 10) base = base.substring(0, 10);
            String n = base;
            int i = 1;
            while (usedNames.contains(n)) n = base.substring(0, Math.min(9, base.length())) + (i++);
            usedNames.add(n);
            return new Name(n, f + " " + l, (f + "." + l + n.replaceAll("\\D", "") + "@demo-enterprise.com").toLowerCase(Locale.ROOT));
        };
        java.util.function.BiFunction<Integer, Integer, Integer> between = (lo, hi) -> lo + (int) Math.floor(rng.next() * (hi - lo + 1));

        for (JsonNode d : depts) {
            String dname = d.get("name").asText(), dmodule = d.get("module").asText();
            int count = d.get("count").asInt();
            for (int k = 0; k < count; k++) {
                Name u = mkName.get();
                boolean dormant = rng.next() < (dname.equals("Corporate Services") ? 0.18 : 0.11);
                String mode = rng.next() < 0.5 ? "full" : rng.next() < 0.42 ? "core" : "display";
                // bundlePick
                List<String> picked = null;
                double x = rng.next(), acc = 0;
                for (JsonNode b : d.get("bundles")) { acc += b.get(0).asDouble(); if (x <= acc) { picked = strList(b.get(1)); break; } }
                if (picked == null) picked = strList(d.get("bundles").get(d.get("bundles").size() - 1).get(1));
                List<String> roles = new ArrayList<>(picked);
                if (!dname.equals("Corporate Services") && !dname.equals("IT") && rng.next() < 0.55) roles.add("Z_ESS_EMPLOYEE");
                boolean inBW = (dname.equals("Supply Chain Mgmt") || dname.equals("Controlling") || dname.equals("Finance") || dname.equals("Sales")) && rng.next() < 0.45;
                boolean isDev = roles.contains("Z_BC_DEVELOPER");
                String lastLogon = dormant ? addDays(END, -(rng.next() < 0.25 ? between.apply(30, 89) : between.apply(120, 540))) : addDays(END, -between.apply(0, 25));
                List<String> sids = new ArrayList<>(isDev ? List.of("PRD_ECC", "S4_DEV") : List.of("PRD_ECC"));
                if (inBW) sids.add("PRD_BW");
                for (String sid : sids) {
                    String trdat = sapDate(sid.equals("PRD_ECC") ? lastLogon : addDays(lastLogon, -between.apply(0, 20)));
                    T.get("USR02").add(row("SID", sid, "MANDT", "100", "BNAME", u.bname(), "USTYP", "A", "UFLAG", "0", "GLTGV", "20200101", "GLTGB", "99991231", "TRDAT", trdat, "CLASS", dmodule));
                    T.get("USR06").add(row("SID", sid, "BNAME", u.bname(), "LIC_TYPE", "91"));
                }
                T.get("USER_ADDR").add(row("BNAME", u.bname(), "NAME_TEXTC", u.full(), "DEPARTMENT", dname, "SMTP_ADDR", u.email()));
                List<String> ecc;
                if (isDev) { ecc = new ArrayList<>(); for (String r : roles) if (!r.equals("Z_BC_DEVELOPER")) ecc.add(r); ecc.add("Z_BC_JOB_MONITOR"); }
                else ecc = roles;
                for (String r : new LinkedHashSet<>(ecc)) T.get("AGR_USERS").add(row("SID", "PRD_ECC", "AGR_NAME", r, "UNAME", u.bname(), "FROM_DAT", "20230101", "TO_DAT", "99991231"));
                if (isDev) T.get("AGR_USERS").add(row("SID", "S4_DEV", "AGR_NAME", "Z_BC_DEVELOPER", "UNAME", u.bname(), "FROM_DAT", "20230101", "TO_DAT", "99991231"));
                if (inBW) T.get("AGR_USERS").add(row("SID", "PRD_BW", "AGR_NAME", "Z_BW_REPORTING", "UNAME", u.bname(), "FROM_DAT", "20230101", "TO_DAT", "99991231"));
                if (rng.next() < 0.06) T.get("AGR_USERS").add(row("SID", "PRD_ECC", "AGR_NAME", "Z_FI_GL_ACCOUNTANT", "UNAME", u.bname(), "FROM_DAT", "20210101", "TO_DAT", "20240630"));
                if (dormant) continue;
                // ---- SUSG / ST03N footprint ----
                Set<String> singles = new LinkedHashSet<>();
                for (String r : ecc) { List<String> ch = compChildren.get(r); if (ch != null) singles.addAll(ch); else singles.add(r); }
                record Ex(String sid, int n) {}
                Map<String, Ex> execs = new LinkedHashMap<>();
                for (String r : singles) {
                    JsonNode spec = roleByName.get(r);
                    List<String> cands = new ArrayList<>();
                    for (String e : strList(spec.get("entries"))) {
                        Tier t = Catalog.BY_ID.get(e).tier();
                        boolean ok = mode.equals("full") || (mode.equals("core") ? (t == Tier.CORE || t == Tier.SELF_SERVICE) : t == Tier.SELF_SERVICE);
                        if (ok) cands.add(e);
                    }
                    for (String e : cands) if (rng.next() < 0.72) execs.put(e, new Ex("PRD_ECC", between.apply(3, 2400)));
                    if (!cands.isEmpty() && execs.keySet().stream().noneMatch(cands::contains)) execs.put(cands.get(0), new Ex("PRD_ECC", between.apply(3, 400)));
                }
                if (isDev) for (String e : List.of("SE38", "SE80", "SE11", "SE37")) if (rng.next() < 0.8) execs.put(e, new Ex("S4_DEV", between.apply(50, 4000)));
                if (inBW && rng.next() < 0.8) execs.put("RSRT", new Ex("PRD_BW", between.apply(5, 900)));
                for (Map.Entry<String, Ex> e : execs.entrySet()) {
                    Catalog.Entry ent = Catalog.BY_ID.get(e.getKey());
                    String et = ent.type().equals("TCODE") ? "TCODE" : ent.type().equals("FIORI_ODATA") ? "ODATA" : "RFC";
                    T.get("SUSG").add(row("SID", e.getValue().sid(), "ACCOUNT", u.bname(), "ENTRY_ID", e.getKey(), "ENTRY_TYPE", et, "COUNTER", String.valueOf(e.getValue().n()),
                            "LAST_USED", sapDate(addDays(lastLogon, -between.apply(0, 60)))));
                }
            }
        }
        // locked / expired human accounts
        for (int k = 0; k < 72; k++) {
            Name u = mkName.get();
            boolean lock = k < 48;
            String gltgb = lock ? "99991231" : sapDate(addDays(END, -between.apply(10, 400)));
            String trdat = sapDate(addDays(END, -between.apply(200, 900)));
            T.get("USR02").add(row("SID", k % 5 == 0 ? "PRD_BW" : "PRD_ECC", "MANDT", "100", "BNAME", u.bname(), "USTYP", "A", "UFLAG", lock ? (k % 3 == 0 ? "128" : "64") : "0",
                    "GLTGV", "20190101", "GLTGB", gltgb, "TRDAT", trdat, "CLASS", ""));
            String dept = depts.get((int) Math.floor(rng.next() * depts.size())).get("name").asText();
            T.get("USER_ADDR").add(row("BNAME", u.bname(), "NAME_TEXTC", u.full(), "DEPARTMENT", dept, "SMTP_ADDR", u.email()));
            String role = roleSpecs.get((int) Math.floor(rng.next() * roleSpecs.size())).get("name").asText();
            T.get("AGR_USERS").add(row("SID", "PRD_ECC", "AGR_NAME", role, "UNAME", u.bname(), "FROM_DAT", "20200101", "TO_DAT", "99991231"));
        }
        // technical / interface users
        for (JsonNode i : S.get("interfaces")) {
            T.get("USR02").add(row("SID", i.get("sid").asText(), "MANDT", "100", "BNAME", i.get("user").asText(), "USTYP", i.get("ustyp").asText(), "UFLAG", "0",
                    "GLTGV", "20200101", "GLTGB", "99991231", "TRDAT", sapDate(END), "CLASS", "TECH"));
            T.get("INTERFACE_REGISTRY").add(row("SID", i.get("sid").asText(), "BNAME", i.get("user").asText(), "PARTNER_SYSTEM", i.get("partner").asText(),
                    "PARTNER_ID", i.get("pid").asText(), "ORIGIN_CATEGORY", i.get("origin").asText()));
        }

        // ---------------- Digital Access documents ----------------
        int[] seq = {100000};
        java.util.function.Function<String, String> num = p -> p + pad(seq[0]++, 8);
        List<String> days = new ArrayList<>();
        for (String d = WSTART; d.compareTo(END) <= 0; d = addDays(d, 1)) days.add(d);
        java.util.function.Function<Double, Integer> pois = mean -> {
            int n = 0;
            double L = StrictMath.exp(-mean), p = 1;
            do { n++; p *= rng.next(); } while (p > L);
            return n - 1;
        };
        record Each(double mean, boolean weekdays, Consumer<String> fn) {}
        java.util.function.Consumer<Each> each = e -> {
            for (String d : days) {
                if (e.weekdays()) { DayOfWeek w = LocalDate.parse(d).getDayOfWeek(); if (w == DayOfWeek.SATURDAY || w == DayOfWeek.SUNDAY) continue; }
                int n = pois.apply(e.mean());
                for (int i = 0; i < n; i++) e.fn().accept(d);
            }
        };
        Consumer<String[]> passport = a -> T.get("SAP_PASSPORT").add(row("DOC_NUMBER", a[0], "PASSPORT_COMPONENT", a[1]));

        // Salesforce
        each.accept(new Each(9, true, d -> {
            String so = num.apply("SO");
            T.get("VBAK").add(row("VBELN", so, "ERDAT", sapDate(d), "ERNAM", "SFDC_RFC", "AUART", "ZSF", "VKORG", "1000"));
            if (rng.next() < 0.85) {
                String inv = num.apply("BI");
                String d2 = addDays(d, between.apply(1, 4));
                if (d2.compareTo(END) > 0) return;
                T.get("VBRK").add(row("VBELN", inv, "ERDAT", sapDate(d2), "ERNAM", "SFDC_RFC", "FKART", "F2"));
                T.get("VBFA").add(row("VBELV", so, "VBELN", inv, "VBTYP_N", "M"));
                String fi = num.apply("FI");
                T.get("BKPF").add(row("BELNR", fi, "BUKRS", "1000", "CPUDT", sapDate(d2), "USNAM", "SFDC_RFC", "AWKEY", inv, "LINE_ITEMS", String.valueOf(between.apply(2, 5))));
            }
            if (rng.next() < 0.2) {
                String nd = addDays(d, 1);
                T.get("CDHDR").add(row("OBJECTCLAS", "VERKBELEG", "OBJECTID", so, "USERNAME", "SFDC_RFC", "UDATE", sapDate(nd.compareTo(END) > 0 ? d : nd), "CHANGE_IND", "U"));
            }
        }));
        // Shopify
        each.accept(new Each(11, false, d -> {
            String so = num.apply("SO");
            T.get("VBAK").add(row("VBELN", so, "ERDAT", sapDate(d), "ERNAM", "SHOPIFY_API", "AUART", "ZWEB", "VKORG", "1100"));
            T.get("BKPF").add(row("BELNR", num.apply("FI"), "BUKRS", "1100", "CPUDT", sapDate(d), "USNAM", "SHOPIFY_API", "AWKEY", "", "LINE_ITEMS", "2"));
            if (rng.next() < 0.9) {
                String inv = num.apply("BI");
                T.get("VBRK").add(row("VBELN", inv, "ERDAT", sapDate(d), "ERNAM", "SHOPIFY_API", "FKART", "F2"));
                T.get("VBFA").add(row("VBELV", so, "VBELN", inv, "VBTYP_N", "M"));
            }
        }));
        // MES
        each.accept(new Each(4, true, d -> {
            String po = num.apply("PO");
            T.get("AUFK").add(row("AUFNR", po, "ERDAT", sapDate(d), "ERNAM", "MES_OPCENTER", "AUART", "PP01"));
            String md = num.apply("MD");
            T.get("MKPF").add(row("MBLNR", md, "CPUDT", sapDate(d), "USNAM", "MES_OPCENTER", "REF_DOC", po, "LINE_ITEMS", String.valueOf(between.apply(3, 8))));
        }));
        each.accept(new Each(2, true, d -> { String md = num.apply("MD"); T.get("MKPF").add(row("MBLNR", md, "CPUDT", sapDate(d), "USNAM", "MES_OPCENTER", "REF_DOC", "", "LINE_ITEMS", String.valueOf(between.apply(1, 4)))); }));
        each.accept(new Each(2.2, true, d -> T.get("QALS").add(row("PRUEFLOS", num.apply("QL"), "ENSTEHDAT", sapDate(d), "ERSTELLER", "LIMS_LABWARE"))));
        each.accept(new Each(2.8, true, d -> T.get("QMEL").add(row("QMNUM", num.apply("QN"), "ERDAT", sapDate(d), "ERNAM", "SNOW_INT", "QMART", "M1"))));
        each.accept(new Each(3.5, true, d -> T.get("CATSDB").add(row("COUNTER", num.apply("CT"), "ERSDA", sapDate(d), "ERNAM", "WORKDAY_TIME"))));
        // EDI
        each.accept(new Each(4, true, d -> {
            String so = num.apply("SO"), idoc = num.apply("ID");
            T.get("VBAK").add(row("VBELN", so, "ERDAT", sapDate(d), "ERNAM", "EDI_VAN", "AUART", "ZEDI", "VKORG", "1000"));
            T.get("EDIDC").add(row("DOCNUM", idoc, "CREDAT", sapDate(d), "SNDPRN", "EDIVAN01", "MESTYP", "ORDERS", "DIRECT", "2", "REF_DOC", so));
        }));
        // UiPath
        each.accept(new Each(4.5, true, d -> {
            String inv = num.apply("IV");
            T.get("RBKP").add(row("BELNR", inv, "CPUDT", sapDate(d), "USNAM", "UIPATH_BOT01"));
            String fi = num.apply("FI");
            T.get("BKPF").add(row("BELNR", fi, "BUKRS", "1000", "CPUDT", sapDate(d), "USNAM", "UIPATH_BOT01", "AWKEY", inv, "LINE_ITEMS", String.valueOf(between.apply(2, 6))));
        }));
        // Licensed SAP apps
        each.accept(new Each(6, true, d -> { String po = num.apply("PU"); T.get("EKKO").add(row("EBELN", po, "AEDAT", sapDate(d), "ERNAM", "ARIBA_COMM", "BSART", "NB")); passport.accept(new String[]{po, "SAP_ARIBA"}); }));
        each.accept(new Each(7, true, d -> { String c = num.apply("CT"); T.get("CATSDB").add(row("COUNTER", c, "ERSDA", sapDate(d), "ERNAM", "SF_EC_INT")); passport.accept(new String[]{c, "SAP_SUCCESSFACTORS"}); }));
        each.accept(new Each(4, true, d -> {
            String f = num.apply("FI");
            T.get("BKPF").add(row("BELNR", f, "BUKRS", "1000", "CPUDT", sapDate(d), "USNAM", "CONCUR_INT", "AWKEY", "", "LINE_ITEMS", String.valueOf(between.apply(2, 6))));
            passport.accept(new String[]{f, "SAP_CONCUR"});
        }));
        // Internal batch
        each.accept(new Each(2, false, d -> { String f = num.apply("FI"); T.get("BKPF").add(row("BELNR", f, "BUKRS", "1000", "CPUDT", sapDate(d), "USNAM", "BATCH_FI_JOBS", "AWKEY", "", "LINE_ITEMS", String.valueOf(between.apply(8, 40)))); }));
        each.accept(new Each(1, false, d -> { String md = num.apply("MD"); T.get("MKPF").add(row("MBLNR", md, "CPUDT", sapDate(d), "USNAM", "BATCH_FI_JOBS", "REF_DOC", "", "LINE_ITEMS", String.valueOf(between.apply(5, 20)))); }));
        // MIXED shared PI/PO user
        each.accept(new Each(3, true, d -> { String po = num.apply("PU"); T.get("EKKO").add(row("EBELN", po, "AEDAT", sapDate(d), "ERNAM", "PI_SHARED_RFC", "BSART", "NB")); if (rng.next() < 0.62) passport.accept(new String[]{po, "SAP_ARIBA"}); }));
        each.accept(new Each(1.2, true, d -> T.get("QMEL").add(row("QMNUM", num.apply("QN"), "ERDAT", sapDate(d), "ERNAM", "PI_SHARED_RFC", "QMART", "Q1"))));
        each.accept(new Each(1.5, true, d -> { String so = num.apply("SO"); T.get("VBAK").add(row("VBELN", so, "ERDAT", sapDate(d), "ERNAM", "PI_SHARED_RFC", "AUART", "ZOR", "VKORG", "1000")); if (rng.next() < 0.3) passport.accept(new String[]{so, "SAP_COMMERCE"}); }));

        applyDemoEccLicences(T, S.get("eccLicenses"));
        return new Result(T, CONTRACTED_FUE, CONTRACTED_DOCS);
    }

    /** CSV serialisation identical to shared/demo.ts tableToCsv. */
    public static String tableToCsv(List<Map<String, String>> rows) {
        if (rows.isEmpty()) return "";
        List<String> cols = new ArrayList<>(rows.get(0).keySet());
        StringBuilder sb = new StringBuilder(String.join(",", cols));
        for (Map<String, String> r : rows) {
            sb.append('\n');
            for (int i = 0; i < cols.size(); i++) {
                if (i > 0) sb.append(',');
                String v = r.getOrDefault(cols.get(i), "");
                if (v.contains("\"") || v.contains(",") || v.contains("\n")) sb.append('"').append(v.replace("\"", "\"\"")).append('"');
                else sb.append(v);
            }
        }
        return sb.toString();
    }

    // ---------------------------------------------------------------------------------------------------------------
    // v1.7: ECC licence data (USR06 licence types + ECC_LICENSES entitlements); deterministic post-pass without the PRNG,
    // identical to applyDemoEccLicences() in shared/demo.ts.
    // ---------------------------------------------------------------------------------------------------------------
    public static long fnv1a(String s) {
        int h = 0x811c9dc5;
        for (int i = 0; i < s.length(); i++) { h ^= s.charAt(i); h *= 16777619; }
        return Integer.toUnsignedLong(h);
    }

    static void applyDemoEccLicences(Map<String, List<Map<String, String>>> T, JsonNode eccLicenses) {
        Map<String, java.util.Set<String>> roles = new java.util.HashMap<>();
        for (Map<String, String> a : T.getOrDefault("AGR_USERS", List.of())) {
            if (!"PRD_ECC".equals(a.get("SID")) || !"99991231".equals(a.get("TO_DAT"))) continue;
            roles.computeIfAbsent(a.get("UNAME"), k -> new java.util.HashSet<>()).add(a.get("AGR_NAME"));
        }
        java.util.function.Function<String, String> codeFor = bname -> {
            java.util.Set<String> rs = roles.get(bname);
            if (rs != null && !rs.isEmpty() && rs.stream().allMatch("Z_ESS_EMPLOYEE"::equals)) return "CD";
            long h = fnv1a(bname) % 100;
            return h < 64 ? "CB" : h < 86 ? "CC" : h < 92 ? "CD" : h < 96 ? "" : "CB";
        };
        List<Map<String, String>> out = new ArrayList<>();
        for (Map<String, String> r : T.getOrDefault("USR06", List.of())) {
            String c = "S4_DEV".equals(r.get("SID")) ? "CA" : codeFor.apply(r.get("BNAME"));
            if (!c.isEmpty()) out.add(row("SID", r.get("SID"), "BNAME", r.get("BNAME"), "LIC_TYPE", c));
        }
        for (Map<String, String> u : T.getOrDefault("USR02", List.of())) {
            if ("A".equals(u.get("USTYP")) && (!"0".equals(u.get("UFLAG")) || !"99991231".equals(u.get("GLTGB"))))
                out.add(row("SID", u.get("SID"), "BNAME", u.get("BNAME"), "LIC_TYPE", fnv1a(u.get("BNAME")) % 4 == 0 ? "CC" : "CB"));
        }
        T.put("USR06", out);
        List<Map<String, String>> ent = new ArrayList<>();
        if (eccLicenses != null) for (JsonNode e : eccLicenses) {
            Map<String, String> m = new LinkedHashMap<>();
            e.fields().forEachRemaining(f -> m.put(f.getKey(), f.getValue().asText()));
            ent.add(m);
        }
        T.put("ECC_LICENSES", ent);
    }
}
