package com.riseopt.engine;

import com.riseopt.engine.DigitalAccessEngine.RawDaDoc;
import com.riseopt.engine.Model.AuthCheck;
import com.riseopt.engine.Model.AuthRow;
import com.riseopt.engine.Model.ConsolidatedUser;
import com.riseopt.engine.Model.DaAggRow;
import com.riseopt.engine.Model.DaDocument;
import com.riseopt.engine.Model.ExecEntry;
import com.riseopt.engine.Model.InterfaceUser;
import com.riseopt.engine.Model.RoleDef;
import com.riseopt.engine.Model.SnapshotModel;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Engine A (part 2) — normalises raw SAP table extracts into the tenant snapshot model: dialog-user consolidation across
 * SIDs, lock/validity filtering, composite-role flattening (AGR_AGRS), AGR_1251 classification, USOBT_C/TSTCA check
 * surfaces, 12-month SUSG/ST03N footprint and the Digital Access document stream. 1:1 port of shared/ingest.ts.
 */
public final class Ingestion {
    private Ingestion() {}

    public record Options(String extractionDate, int windowMonths, Model.TierWeights weights, List<Model.Rule> rules) {}
    public record Assignment(int userId, String sid, String roleName, String validFrom, String validTo) {}
    public record ExecRow(int userId, String sid, String entry, String entryType, long count, String lastUsed) {}
    public record ExcludedAccount(String userName, String sid, String userType, String reason, String lastLogon) {}
    public record CheckRow(String entryType, String entryId, String authObject, String authField, String value) {}
    /** v1.7: every USR02 account with its USR06 licence type (ECC AS-IS assessment). */
    public record EccAccount(Integer userId, String userName, String sid, String userType, String licType, String status, String lastLogon) {}

    public record Result(SnapshotModel model, List<AuthRow> compositeRows, List<Assignment> assignments, List<ExecRow> execRows,
                         List<DaDocument> daDocs, List<ExcludedAccount> excluded, List<CheckRow> checkRows, List<EccAccount> eccAccounts, Map<String, Object> stats) {}

    // ------------------------------------------------------------------ helpers (JS semantics)
    static String up(String s) { return s == null ? "" : s.trim().toUpperCase(Locale.ROOT); }
    static String or(String a, String b) { return a == null || a.isEmpty() ? b : a; }
    static String trim(String s) { return s == null ? "" : s.trim(); }
    /** JS Number() semantics for optional numeric extract cells: blank or invalid = null, integral values stay integers. */
    static Number num(String v) {
        String t = v == null ? "" : v.trim().replace(",", "");
        if (t.isEmpty()) return null;
        try { double d = Double.parseDouble(t); if (Double.isNaN(d) || Double.isInfinite(d)) return null; return d == Math.rint(d) && Math.abs(d) < 1e15 ? (Number) (long) d : (Number) d; }
        catch (NumberFormatException e) { return null; }
    }
    static String get(Map<String, String> r, String k) { return r.get(k); }

    /** JavaScript parseInt semantics (leading integer, NaN → null). */
    static Integer jsParseInt(String s) {
        if (s == null) return null;
        String t = s.trim();
        Matcher m = Pattern.compile("^[+-]?\\d+").matcher(t);
        if (!m.find()) return null;
        try { return Integer.parseInt(m.group()); } catch (NumberFormatException e) { return null; }
    }
    static int intOr(String s, int def) { Integer v = jsParseInt(s); return v == null || v == 0 ? def : v; }

    public static String iso(String sap) {
        if (sap == null) return null;
        String s = sap.trim();
        if (s.matches("^\\d{8}$")) return s.equals("00000000") ? null : s.substring(0, 4) + "-" + s.substring(4, 6) + "-" + s.substring(6, 8);
        if (s.matches("^\\d{4}-\\d{2}-\\d{2}.*")) return s.substring(0, 10);
        if (s.matches("^\\d{2}\\.\\d{2}\\.\\d{4}$")) return s.substring(6, 10) + "-" + s.substring(3, 5) + "-" + s.substring(0, 2);
        return null;
    }

    /** JS Date.setUTCMonth semantics (day overflow rolls forward) minus N months, plus one day. */
    public static String minusMonths(String isoDate, int months) {
        LocalDate d = LocalDate.parse(isoDate);
        int total = d.getYear() * 12 + (d.getMonthValue() - 1) - months;
        int y = Math.floorDiv(total, 12), m = Math.floorMod(total, 12) + 1;
        return LocalDate.of(y, m, 1).plusDays(d.getDayOfMonth() - 1L).plusDays(1).toString();
    }

    /** Maps SUSG/ST03N/STAD ENTRY_TYPE values (and SU24/SAM4U object types) onto engine entry types. 1:1 port of usageEntryType(). */
    public static String usageEntryType(String t) {
        String x = up(t);
        return switch (x) {
            case "ODATA", "FIORI", "FIORI_ODATA", "HT", "IWSV" -> "FIORI_ODATA";
            case "RFC", "RF", "FU" -> "RFC";
            case "WEBDYNPRO", "WDYA" -> "WEBDYNPRO";
            case "REPORT", "RE", "PROGRAM" -> "REPORT";
            default -> "TCODE";
        };
    }

    private static final Pattern YM1 = Pattern.compile("^(\\d{4})(\\d{2})$"), YM2 = Pattern.compile("^(\\d{4})[-/.](\\d{1,2})$"),
            MY = Pattern.compile("^(\\d{1,2})[-/.](\\d{4})$");

    /** SAM4U LASTUSEDDATE keeps only month + year (YYYYMM, YYYY-MM, MM.YYYY, MM/YYYY) -> last day of that month, capped at asOf. */
    public static String monthEnd(String v, String asOf) {
        String s = v == null ? "" : v.trim();
        int y, m;
        Matcher a = YM1.matcher(s), b = YM2.matcher(s), c = MY.matcher(s);
        if (a.matches()) { y = Integer.parseInt(a.group(1)); m = Integer.parseInt(a.group(2)); }
        else if (b.matches()) { y = Integer.parseInt(b.group(1)); m = Integer.parseInt(b.group(2)); }
        else if (c.matches()) { y = Integer.parseInt(c.group(2)); m = Integer.parseInt(c.group(1)); }
        else return iso(s);
        if (y == 0 || m < 1 || m > 12) return null;
        String last = java.time.YearMonth.of(y, m).atEndOfMonth().toString();
        return last.compareTo(asOf) > 0 ? asOf : last;
    }

    private static final Pattern ROLE_MODULE = Pattern.compile("^Z[C]?_([A-Z]{2})_");

    static String inferModule(String role, Map<String, String> def) {
        String m = def == null ? "" : up(def.get("MODULE"));
        if (!m.isEmpty()) return m;
        Matcher mm = ROLE_MODULE.matcher(role);
        if (mm.find()) return mm.group(1).equals("ES") ? "HR" : mm.group(1);
        if (role.contains("ESS")) return "HR";
        return "OTHER";
    }

    static String inferOrigin(String user, String ustyp) {
        String u = user.toUpperCase(Locale.ROOT);
        if (Pattern.compile("BATCH|JOB|BWEXT|EXTRACT").matcher(u).find()) return "INTERNAL_BATCH";
        if (Pattern.compile("BOT|RPA|UIPATH|BLUEPRISM|AUTOMATION").matcher(u).find()) return "UNATTENDED_RPA";
        if (Pattern.compile("ARIBA|SFSF|SF_EC|CONCUR|FIELDGLASS|IBP|CPI_SAP").matcher(u).find()) return "LICENSED_SAP_APP";
        if (Pattern.compile("SHARED|PI_|PO_|MIDDLEWARE").matcher(u).find()) return "MIXED";
        return ustyp.equals("S") ? "INTERNAL_BATCH" : "NON_SAP_3RD_PARTY";
    }

    private static final Set<String> ORIGINS = Set.of("NON_SAP_3RD_PARTY", "LICENSED_SAP_APP", "INTERNAL_BATCH", "UNATTENDED_RPA", "MIXED");

    // ------------------------------------------------------------------ main
    public static Result ingest(Map<String, List<Map<String, String>>> T, Options opt) {
        String asOf = opt.extractionDate();
        String windowStart = minusMonths(asOf, opt.windowMonths());
        List<Model.Rule> rules = opt.rules() != null ? opt.rules() : Rulesets.defaultRules();
        java.util.function.Function<String, List<Map<String, String>>> tbl = n -> T.getOrDefault(n, List.of());
        Map<String, Object> stats = new LinkedHashMap<>();
        stats.put("usr02Rows", tbl.apply("USR02").size());

        // ---------------- users ----------------
        Map<String, Map<String, String>> addr = new HashMap<>();
        for (Map<String, String> r : tbl.apply("USER_ADDR")) addr.put(up(r.get("BNAME")), r);
        Map<String, Map<String, String>> registry = new HashMap<>();
        for (Map<String, String> r : tbl.apply("INTERFACE_REGISTRY")) registry.put(up(r.get("BNAME")), r);

        List<ExcludedAccount> excluded = new ArrayList<>();
        Map<String, ConsolidatedUser> users = new LinkedHashMap<>();
        Map<String, String> sidUserToKey = new HashMap<>();
        List<InterfaceUser> interfaces = new ArrayList<>();
        Set<String> ifaceSeen = new HashSet<>();
        int uid = 1, iid = 1;
        Set<String> sids = new TreeSet<>();
        // v1.7: USR06 licence type per SID|BNAME and the account list for the ECC assessment
        Map<String, String> licType = new HashMap<>();
        for (Map<String, String> r : tbl.apply("USR06")) {
            String k = or(up(r.get("SID")), "PRD") + "|" + up(r.get("BNAME"));
            String v = r.get("LIC_TYPE") == null ? "" : r.get("LIC_TYPE").trim().toUpperCase(Locale.ROOT);
            if (!v.isEmpty()) licType.putIfAbsent(k, v);
        }
        List<Object[]> accts = new ArrayList<>(); // {sid, bname, ustyp, status, key, lastLogon}
        Set<String> acctSeen = new HashSet<>();
        java.util.function.Consumer<Object[]> acct = a -> { if (acctSeen.add(a[0] + "|" + a[1])) accts.add(a); };
        for (Map<String, String> r : tbl.apply("USR02")) {
            String sid = or(up(r.get("SID")), "PRD");
            sids.add(sid);
            String bname = up(r.get("BNAME"));
            String ustyp = or(up(r.get("USTYP")), "A");
            Integer uf = jsParseInt(or(r.get("UFLAG"), "0"));
            int uflag = uf == null ? 0 : uf;
            String validTo = iso(r.get("GLTGB")), validFrom = iso(r.get("GLTGV")), lastLogon = iso(r.get("TRDAT"));
            if (ustyp.equals("A") || ustyp.equals("L")) {
                if (uflag > 0) { excluded.add(new ExcludedAccount(bname, sid, ustyp, "LOCKED (UFLAG=" + uflag + ")", lastLogon)); acct.accept(new Object[]{sid, bname, ustyp, "LOCKED", null, lastLogon}); continue; }
                if (validTo != null && validTo.compareTo(asOf) < 0) { excluded.add(new ExcludedAccount(bname, sid, ustyp, "EXPIRED (GLTGB=" + validTo + ")", lastLogon)); acct.accept(new Object[]{sid, bname, ustyp, "EXPIRED", null, lastLogon}); continue; }
                if (validFrom != null && validFrom.compareTo(asOf) > 0) { excluded.add(new ExcludedAccount(bname, sid, ustyp, "NOT_YET_VALID", lastLogon)); acct.accept(new Object[]{sid, bname, ustyp, "NOT_YET_VALID", null, lastLogon}); continue; }
                if (ustyp.equals("L")) { excluded.add(new ExcludedAccount(bname, sid, ustyp, "REFERENCE_USER", lastLogon)); acct.accept(new Object[]{sid, bname, ustyp, "REFERENCE_USER", null, lastLogon}); continue; }
                Map<String, String> a = addr.get(bname);
                String key = or(up(a == null ? null : a.get("SMTP_ADDR")), bname);
                ConsolidatedUser u = users.get(key);
                if (u == null) {
                    u = new ConsolidatedUser();
                    u.id = uid++;
                    u.userName = bname;
                    u.fullName = a != null && a.get("NAME_TEXTC") != null ? a.get("NAME_TEXTC") : bname;
                    u.email = a != null && a.get("SMTP_ADDR") != null ? a.get("SMTP_ADDR") : "";
                    u.department = or(a == null ? null : a.get("DEPARTMENT"), or(up(r.get("CLASS")), "Unassigned"));
                    users.put(key, u);
                }
                if (!u.sids.contains(sid)) u.sids.add(sid);
                if (lastLogon != null && (u.lastLogon == null || lastLogon.compareTo(u.lastLogon) > 0)) u.lastLogon = lastLogon;
                sidUserToKey.put(sid + "|" + bname, key);
                acct.accept(new Object[]{sid, bname, ustyp, "ACTIVE", key, lastLogon});
            } else if (ustyp.equals("B") || ustyp.equals("C") || ustyp.equals("S")) {
                acct.accept(new Object[]{sid, bname, ustyp, "TECHNICAL", null, lastLogon});
                if (uflag > 0) { excluded.add(new ExcludedAccount(bname, sid, ustyp, "LOCKED (UFLAG=" + uflag + ")", lastLogon)); continue; }
                if (!ifaceSeen.add(sid + "|" + bname)) continue;
                Map<String, String> reg = registry.get(bname);
                String o = up(reg == null ? null : reg.get("ORIGIN_CATEGORY"));
                String origin = !o.isEmpty() && ORIGINS.contains(o) ? o : inferOrigin(bname, ustyp);
                InterfaceUser i = new InterfaceUser();
                i.id = iid++; i.userName = bname; i.userType = ustyp; i.sid = sid;
                i.partnerSystem = or(reg == null ? null : reg.get("PARTNER_SYSTEM"), bname);
                i.origin = origin;
                i.isBillable = origin.equals("NON_SAP_3RD_PARTY") || origin.equals("UNATTENDED_RPA") || origin.equals("MIXED");
                interfaces.add(i);
            }
        }
        stats.put("sids", new ArrayList<>(sids));
        List<EccAccount> eccAccounts = new ArrayList<>();
        for (Object[] a : accts) {
            String key = (String) a[4];
            eccAccounts.add(new EccAccount(key == null ? null : users.get(key).id, (String) a[1], (String) a[0], (String) a[2],
                    licType.getOrDefault(a[0] + "|" + a[1], ""), (String) a[3], (String) a[5]));
        }
        List<Map<String, Object>> eccEntitlements = new ArrayList<>();
        for (Map<String, String> r : tbl.apply("ECC_LICENSES")) {
            String kind = up(r.get("KIND")).equals("ENGINE") ? "ENGINE" : "USER";
            Map<String, Object> e = new LinkedHashMap<>();
            e.put("kind", kind); e.put("code", up(r.get("CODE"))); e.put("name", trim(r.get("NAME")));
            e.put("metric", r.get("METRIC") == null ? (kind.equals("USER") ? "Named users" : "") : r.get("METRIC").trim());
            e.put("licensedQty", num(r.get("LICENSED_QTY"))); e.put("measuredQty", num(r.get("MEASURED_QTY")));
            e.put("s4Target", trim(r.get("S4_TARGET"))); e.put("status", up(r.get("STATUS"))); e.put("unitPrice", num(r.get("UNIT_PRICE"))); e.put("notes", trim(r.get("NOTES")));
            if (!((String) e.get("code")).isEmpty() || !((String) e.get("name")).isEmpty()) eccEntitlements.add(e);
        }
        Map<String, Object> eccStats = new LinkedHashMap<>();
        eccStats.put("usr06Rows", tbl.apply("USR06").size()); eccStats.put("accounts", eccAccounts.size());
        eccStats.put("accountsWithLicType", eccAccounts.stream().filter(a -> !a.licType().isEmpty()).count()); eccStats.put("entitlements", eccEntitlements.size());
        stats.put("ecc", eccStats);
        if (!eccEntitlements.isEmpty()) stats.put("eccEntitlements", eccEntitlements);

        // ---------------- roles ----------------
        Map<String, Map<String, String>> defs = new LinkedHashMap<>();
        for (Map<String, String> r : tbl.apply("AGR_DEFINE")) defs.put(up(r.get("AGR_NAME")), r);
        Map<String, List<String>> children = new LinkedHashMap<>();
        for (Map<String, String> r : tbl.apply("AGR_AGRS")) {
            List<String> a = children.computeIfAbsent(up(r.get("AGR_NAME")), k -> new ArrayList<>());
            String c = up(r.get("CHILD_AGR"));
            if (!a.contains(c)) a.add(c);
        }
        Map<String, RoleDef> roles = new LinkedHashMap<>();
        java.util.function.Consumer<String> ensureRole = name -> {
            if (roles.containsKey(name)) return;
            Map<String, String> d = defs.get(name);
            List<String> ch = children.getOrDefault(name, new ArrayList<>());
            String text = d != null && d.get("TEXT") != null ? d.get("TEXT") : name;
            roles.put(name, new RoleDef(name, text, inferModule(name, d), !ch.isEmpty() || (d != null && up(d.get("COMPOSITE")).equals("X")), ch));
        };
        for (String n : defs.keySet()) ensureRole.accept(n);
        for (Map.Entry<String, List<String>> e : children.entrySet()) { ensureRole.accept(e.getKey()); e.getValue().forEach(ensureRole); }

        SnapshotModel model = new SnapshotModel();
        model.weights = opt.weights();
        model.rules = rules;
        model.roles = roles;
        model.interfaces = interfaces;
        LicenseModel.RuleIndex ruleIdx = new LicenseModel.RuleIndex(rules);
        Map<String, List<AuthRow>> roleRows = new LinkedHashMap<>();
        int rowId = 1;
        Set<String> seenRow = new HashSet<>();
        for (Map<String, String> r : tbl.apply("AGR_1251")) {
            if (up(r.get("DELETED")).equals("X")) continue;
            String role = up(r.get("AGR_NAME"));
            ensureRole.accept(role);
            String obj = up(r.get("OBJECT")), field = up(or(r.get("FIELD"), r.get("VARBL")));
            String low = r.get("LOW") == null ? "" : r.get("LOW").trim(), high = r.get("HIGH") == null ? "" : r.get("HIGH").trim();
            if (obj.isEmpty() || field.isEmpty()) continue;
            if (!seenRow.add(role + "|" + obj + "|" + field + "|" + low + "|" + high)) continue;
            Tier tier = ruleIdx.classify(obj, field, low, high);
            roleRows.computeIfAbsent(role, k -> new ArrayList<>()).add(new AuthRow(rowId++, role, role, false, obj, field, low, high, tier, tier.priority >= Tier.CORE.priority));
        }
        List<AuthRow> compositeRows = new ArrayList<>();
        for (RoleDef role : roles.values()) {
            if (!role.isComposite) continue;
            for (String ch : role.children) for (AuthRow r : roleRows.getOrDefault(ch, List.of()))
                compositeRows.add(new AuthRow(rowId++, role.roleName, ch, true, r.authObject, r.authField, r.valLow, r.valHigh, r.tier, r.promoting));
        }

        // ---------------- check surfaces ----------------
        Map<String, List<AuthCheck>> checks = new LinkedHashMap<>();
        List<CheckRow> checkRows = new ArrayList<>();
        Map<String, String> typeMap = Map.of("TR", "TCODE", "HT", "FIORI_ODATA", "FU", "RFC", "TCODE", "TCODE", "ODATA", "FIORI_ODATA", "RFC", "RFC", "FIORI_ODATA", "FIORI_ODATA");
        java.util.function.Consumer<String[]> addCheck = a -> {
            String entryType = a[0], id = a[1], obj = a[2], field = a[3], val = a[4];
            if (id.isEmpty() || obj.isEmpty() || field.isEmpty() || val.isEmpty()) return;
            List<AuthCheck> l = checks.computeIfAbsent(id, k -> new ArrayList<>());
            AuthCheck c = new AuthCheck(obj, field, val);
            if (l.contains(c)) return;
            l.add(c);
            checkRows.add(new CheckRow(entryType, id, obj, field, val));
        };
        for (Map<String, String> r : tbl.apply("USOBT_C")) {
            String ok = up(r.get("OKFLAG"));
            if (!ok.isEmpty() && !ok.equals("Y") && !ok.equals("X")) continue;
            addCheck.accept(new String[]{typeMap.getOrDefault(up(r.get("TYPE")), "TCODE"), up(r.get("NAME")), up(r.get("OBJECT")), up(r.get("FIELD")), up(r.get("LOW"))});
        }
        for (Map<String, String> r : tbl.apply("TSTCA")) addCheck.accept(new String[]{"TCODE", up(r.get("TCODE")), up(r.get("OBJCT")), up(r.get("FIELD")), up(r.get("VALUE"))});
        int defaultsUsed = 0;
        for (Catalog.Entry e : Catalog.ENTRIES) if (!checks.containsKey(e.id())) {
            defaultsUsed++;
            for (Catalog.Check c : e.checks()) addCheck.accept(new String[]{e.type(), e.id(), c.obj(), c.field(), c.val()});
        }
        stats.put("checkSurfaceDefaultsUsed", defaultsUsed);

        // ---------------- assignments ----------------
        List<Assignment> assignments = new ArrayList<>();
        int expiredAssign = 0;
        for (Map<String, String> r : tbl.apply("AGR_USERS")) {
            String sid = or(up(r.get("SID")), "PRD");
            String key = sidUserToKey.get(sid + "|" + up(r.get("UNAME")));
            if (key == null) continue;
            ConsolidatedUser u = users.get(key);
            String from = or(iso(r.get("FROM_DAT")), "1900-01-01"), to = or(iso(r.get("TO_DAT")), "9999-12-31");
            if (to.compareTo(asOf) < 0 || from.compareTo(asOf) > 0) { expiredAssign++; continue; }
            String role = up(r.get("AGR_NAME"));
            ensureRole.accept(role);
            assignments.add(new Assignment(u.id, sid, role, from, to));
            if (!u.roles.contains(role)) u.roles.add(role);
        }
        stats.put("expiredAssignmentsIgnored", expiredAssign);

        // ---------------- SUSG / ST03N / STAD footprint ----------------
        List<ExecRow> execRows = new ArrayList<>();
        List<Map<String, String>> usage = new ArrayList<>(tbl.apply("SUSG"));
        usage.addAll(tbl.apply("ST03N"));
        usage.addAll(tbl.apply("STAD"));
        for (Map<String, String> r : usage) {
            String sid = or(up(r.get("SID")), "PRD");
            String key = sidUserToKey.get(sid + "|" + up(or(or(r.get("ACCOUNT"), r.get("UNAME")), r.get("BNAME"))));
            if (key == null) continue;
            String last = or(iso(or(r.get("LAST_USED"), r.get("LAST_DATE"))), asOf);
            if (last.compareTo(windowStart) < 0) continue;
            Integer cnt = jsParseInt(or(or(or(r.get("COUNTER"), r.get("EXECUTIONS")), r.get("COUNT")), "0"));
            long count = cnt == null ? 0 : cnt;
            if (count <= 0) continue;
            ConsolidatedUser u = users.get(key);
            String entry = up(or(or(r.get("ENTRY_ID"), r.get("TCODE")), r.get("ENTRY")));
            String entryType = usageEntryType(or(r.get("ENTRY_TYPE"), "TCODE"));
            execRows.add(new ExecRow(u.id, sid, entry, entryType, count, last));
            u.exec.add(new ExecEntry(entry, entryType, count, last, List.of(sid)));
        }

        // ---------------- SAM4U /SAM4U/BEXDUSE (MONI + STAD active usage) ----------------
        List<Map<String, String>> bex = tbl.apply("BEXDUSE");
        if (!bex.isEmpty()) {
            // S_SERVICE values in real roles are usually the USOBHASH hash (= BEXDUSE.PROGRAM_NAME); demo/custom roles may use names.
            Set<String> srvValues = new HashSet<>();
            for (Map<String, String> r : tbl.apply("AGR_1251"))
                if (up(r.get("OBJECT")).equals("S_SERVICE") && up(or(r.get("FIELD"), r.get("VARBL"))).equals("SRV_NAME")) srvValues.add(up(r.get("LOW")));
            for (Map<String, String> r : tbl.apply("USOBT_C")) if (up(r.get("TYPE")).equals("HT")) srvValues.add(up(r.get("NAME")));
            Map<String, Object> st = new LinkedHashMap<>();
            for (String k : new String[]{"rows", "accepted", "tcode", "rfc", "odata", "webdynpro", "report", "odataMatchedByHash",
                    "unknownUser", "outOfWindow", "unresolvedHttp", "placeholder", "unknownType"}) st.put(k, 0);
            st.put("rows", bex.size());
            java.util.function.Consumer<String> inc = k -> st.put(k, (Integer) st.get(k) + 1);
            for (Map<String, String> r : bex) {
                String sid = or(up(r.get("SID")), "PRD");
                String key = sidUserToKey.get(sid + "|" + up(r.get("BNAME")));
                if (key == null) { inc.accept("unknownUser"); continue; }
                String last = monthEnd(or(r.get("LASTUSEDDATE"), r.get("LAST_USED")), asOf);
                if (last == null || last.compareTo(windowStart) < 0) { inc.accept("outOfWindow"); continue; }
                String program = up(r.get("PROGRAM_NAME")), objName = up(r.get("OBJECT_NAME")), objType = up(r.get("OBJECT_TYPE"));
                if (program.isEmpty() || program.startsWith("<")) { inc.accept("placeholder"); continue; }
                Integer cnt = jsParseInt(or(or(or(r.get("COUNTER"), r.get("EXECUTIONS")), r.get("COUNT")), "1"));
                long count = cnt == null || cnt == 0 ? 1 : cnt; // BEXDUSE keeps no counter: 1 row = used in the window
                String typ = up(or(r.get("TYPE"), r.get("TYP")));
                String entry = program, entryType;
                switch (typ) {
                    case "TR" -> { entryType = "TCODE"; inc.accept("tcode"); }
                    case "RF" -> { entryType = "RFC"; inc.accept("rfc"); }
                    case "RE" -> { entryType = "REPORT"; inc.accept("report"); }
                    case "HT" -> {
                        // PROGRAM_NAME is the SU24 hash (USOBHASH); OBJECT_NAME is the readable WDYA / IWSV name.
                        if (!objType.equals("WDYA") && !objType.equals("IWSV") && objName.isEmpty()) { inc.accept("unresolvedHttp"); continue; }
                        entryType = objType.equals("WDYA") ? "WEBDYNPRO" : "FIORI_ODATA";
                        inc.accept(entryType.equals("WEBDYNPRO") ? "webdynpro" : "odata");
                        if (srvValues.contains(program) || objName.isEmpty()) { entry = program; inc.accept("odataMatchedByHash"); } else entry = objName;
                    }
                    default -> { inc.accept("unknownType"); continue; }
                }
                inc.accept("accepted");
                ConsolidatedUser u = users.get(key);
                execRows.add(new ExecRow(u.id, sid, entry, entryType, count, last));
                u.exec.add(new ExecEntry(entry, entryType, count, last, List.of(sid)));
            }
            stats.put("sam4u", st);
        }
        for (ConsolidatedUser u : users.values()) {
            u.exec = LicenseModel.mergeExec(u.exec);
            long s = 0;
            for (ExecEntry e : u.exec) s += e.count;
            u.executionCount = s;
        }

        // ---------------- model + FUE ----------------
        model.roleRows = roleRows;
        model.checks = checks;
        model.users = new ArrayList<>(users.values());
        LicenseModel lm = new LicenseModel(model);
        LicenseModel.BaselineResult base = lm.computeAll();
        for (Map.Entry<String, Tier> e : base.roleTiers().entrySet()) roles.get(e.getKey()).tier = e.getValue();
        for (ConsolidatedUser u : model.users) {
            String bestM = "OTHER";
            int bestP = -1;
            for (String r : u.roles) {
                RoleDef def = roles.get(r);
                int p = def.tier.priority * 10 + (r.contains("ESS") ? 0 : 5);
                if (p > bestP) { bestP = p; bestM = def.module; }
            }
            u.modulePrimary = bestM;
        }
        model.trimmed = base.perUser();

        // ---------------- Digital Access ----------------
        Set<String> passport = new HashSet<>();
        for (Map<String, String> r : tbl.apply("SAP_PASSPORT")) passport.add(up(r.get("DOC_NUMBER")));
        Map<String, String> vbfaPrev = new HashMap<>();
        for (Map<String, String> r : tbl.apply("VBFA")) vbfaPrev.put(up(r.get("VBELN")), up(r.get("VBELV")));
        Set<String> edi = new HashSet<>();
        for (Map<String, String> r : tbl.apply("EDIDC")) if (!up(r.get("REF_DOC")).isEmpty()) edi.add(up(r.get("REF_DOC")));
        List<RawDaDoc> raw = new ArrayList<>();
        record P(String type, String num, String sid, String date, String by, String src, String prev, int units, String op, String key, List<String> prevKeys) {
            P(String type, String num, String sid, String date, String by, String src, String prev, int units, String op) { this(type, num, sid, date, by, src, prev, units, op, null, null); }
        }
        java.util.function.Function<String, String> sidOf = s -> or(up(s), "PRD_ECC");
        java.util.function.Consumer<P> push = p -> {
            if (p.num() == null || p.num().isEmpty() || p.date() == null) return;
            String n = up(p.num());
            raw.add(new RawDaDoc(p.type(), n, sidOf.apply(p.sid()), p.date(), up(p.by()), p.op(), p.src(), p.prev() == null || p.prev().isEmpty() ? null : p.prev(), p.units(), passport.contains(n), null,
                    p.key(), p.prevKeys()));
        };
        java.util.function.Function<Map<String, String>, List<String>> sdPrev = r -> {
            String pv = vbfaPrev.get(up(r.get("VBELN")));
            return pv == null || pv.isEmpty() ? List.of() : List.of(DaKeys.sdKey(sidOf.apply(r.get("SID")), pv));
        };
        for (Map<String, String> r : tbl.apply("VBAK")) push.accept(new P("SALES", r.get("VBELN"), r.get("SID"), iso(r.get("ERDAT")), r.get("ERNAM"), edi.contains(up(r.get("VBELN"))) ? "VBAK/EDIDC" : "VBAK", vbfaPrev.get(up(r.get("VBELN"))), 1, "CREATE",
                DaKeys.sdKey(sidOf.apply(r.get("SID")), r.get("VBELN")), sdPrev.apply(r)));
        for (Map<String, String> r : tbl.apply("VBRK")) push.accept(new P("INVOICE", r.get("VBELN"), r.get("SID"), iso(r.get("ERDAT")), r.get("ERNAM"), "VBRK", vbfaPrev.get(up(r.get("VBELN"))), 1, "CREATE",
                DaKeys.sdKey(sidOf.apply(r.get("SID")), r.get("VBELN")), sdPrev.apply(r)));
        for (Map<String, String> r : tbl.apply("RBKP")) {
            String d = iso(r.get("CPUDT"));
            push.accept(new P("INVOICE", r.get("BELNR"), r.get("SID"), d, r.get("USNAM"), "RBKP", null, 1, "CREATE", DaKeys.rbkpKey(sidOf.apply(r.get("SID")), r.get("BELNR"), r.get("GJAHR"), d), null));
        }
        for (Map<String, String> r : tbl.apply("EKKO")) push.accept(new P("PURCHASE", r.get("EBELN"), r.get("SID"), iso(or(r.get("AEDAT"), r.get("BEDAT"))), r.get("ERNAM"), "EKKO", null, 1, "CREATE",
                DaKeys.poKey(sidOf.apply(r.get("SID")), r.get("EBELN")), null));
        for (Map<String, String> r : tbl.apply("AUFK")) push.accept(new P("MANUFACTURING", r.get("AUFNR"), r.get("SID"), iso(r.get("ERDAT")), r.get("ERNAM"), "AUFK", null, 1, "CREATE"));
        for (Map<String, String> r : tbl.apply("QALS")) push.accept(new P("QM", r.get("PRUEFLOS"), r.get("SID"), iso(r.get("ENSTEHDAT")), r.get("ERSTELLER"), "QALS", null, 1, "CREATE"));
        for (Map<String, String> r : tbl.apply("QMEL")) push.accept(new P(up(r.get("QMART")).startsWith("M") ? "SERVICE_MAINT" : "QM", r.get("QMNUM"), r.get("SID"), iso(r.get("ERDAT")), r.get("ERNAM"), "QMEL", null, 1, "CREATE"));
        for (Map<String, String> r : tbl.apply("CATSDB")) push.accept(new P("TIME", r.get("COUNTER"), r.get("SID"), iso(r.get("ERSDA")), r.get("ERNAM"), "CATSDB", null, 1, "CREATE"));
        // BKPF: identity = company code + number + fiscal year; AWTYP/AWKEY resolved to the originating document
        for (Map<String, String> r : tbl.apply("BKPF")) {
            String d = iso(or(r.get("CPUDT"), r.get("BLDAT"))), sid = sidOf.apply(r.get("SID"));
            String awkey = up(r.get("AWKEY"));
            push.accept(new P("FINANCIAL", r.get("BELNR"), r.get("SID"), d, r.get("USNAM"), "BKPF", awkey,
                    Math.max(1, intOr(or(r.get("LINE_ITEMS"), "1"), 1)), "CREATE",
                    DaKeys.fiKey(sid, r.get("BUKRS"), r.get("BELNR"), r.get("GJAHR"), d), DaKeys.awkeyRefs(sid, r.get("AWTYP"), r.get("AWKEY"))));
        }
        for (Map<String, String> r : tbl.apply("MKPF")) {
            String d = iso(or(r.get("CPUDT"), r.get("BLDAT")));
            push.accept(new P("MATERIAL", r.get("MBLNR"), r.get("SID"), d, r.get("USNAM"), "MKPF", up(r.get("REF_DOC")),
                    Math.max(1, intOr(or(r.get("LINE_ITEMS"), "1"), 1)), "CREATE", DaKeys.mkpfKey(sidOf.apply(r.get("SID")), r.get("MBLNR"), r.get("MJAHR"), d), null));
        }
        Map<String, String> cdMap = Map.of("VERKBELEG", "SALES", "EINKBELEG", "PURCHASE", "BELEG", "FINANCIAL", "MATERIAL", "MATERIAL", "ORDER", "MANUFACTURING", "QMEL", "QM");
        // CDHDR inserts (CHANGE_IND = I) of VBAK/EKKO/BKPF documents share the primary table's key → counted once
        for (Map<String, String> r : tbl.apply("CDHDR"))
            push.accept(new P(cdMap.getOrDefault(up(r.get("OBJECTCLAS")), "SALES"), r.get("OBJECTID"), r.get("SID"), iso(r.get("UDATE")), r.get("USERNAME"), "CDHDR", null, 1,
                    up(r.get("CHANGE_IND")).equals("I") ? "CREATE" : "CHANGE", DaKeys.cdhdrKey(sidOf.apply(r.get("SID")), r.get("OBJECTCLAS"), r.get("OBJECTID")), null));

        DigitalAccessEngine.Result scored = DigitalAccessEngine.score(raw, interfaces, windowStart, asOf);
        Map<Integer, long[]> ptot = new HashMap<>();
        for (DaDocument d : scored.docs()) {
            if (d.interfaceId == null || !d.operation.equals("CREATE")) continue;
            long[] x = ptot.computeIfAbsent(d.interfaceId, k -> new long[2]);
            x[0]++;
            if (d.hasPassport) x[1]++;
        }
        for (InterfaceUser i : interfaces) {
            long[] x = ptot.get(i.id);
            i.passportTrafficPct = x != null && x[0] > 0 ? Math.round((double) x[1] / x[0] * 1000) / 10.0 : 0;
            i.hasSapPassport = x != null && x[1] > 0;
        }
        final class Agg { Integer iface; String type; String reason; boolean pp; long docs; double wu; double gu; Set<String> days = new HashSet<>(); }
        Map<String, Agg> agg = new LinkedHashMap<>();
        for (DaDocument d : scored.docs()) {
            String k = d.interfaceId + "|" + d.docType + "|" + d.excludedReason + "|" + d.hasPassport;
            Agg a = agg.get(k);
            if (a == null) { a = new Agg(); a.iface = d.interfaceId; a.type = d.docType; a.reason = d.excludedReason; a.pp = d.hasPassport; agg.put(k, a); }
            a.docs++; a.wu += d.weightedUnits; a.gu += d.rawUnitCount * d.weightMultiplier; a.days.add(d.createdDate);
        }
        List<DaAggRow> daAgg = new ArrayList<>();
        for (Agg a : agg.values()) daAgg.add(new DaAggRow(a.iface, a.type, a.reason, a.pp, a.docs, Math.round(a.wu * 100) / 100.0, Math.round(a.gu * 100) / 100.0, a.days.size()));
        model.daAgg = daAgg;

        stats.put("windowStart", windowStart);
        stats.put("windowEnd", asOf);
        stats.put("consolidatedUsers", model.users.size());
        stats.put("interfaces", interfaces.size());
        stats.put("excludedAccounts", excluded.size());
        stats.put("roles", roles.size());
        stats.put("authRows", rowId - 1);
        stats.put("assignments", assignments.size());
        stats.put("execRows", execRows.size());
        stats.put("daDocuments", scored.docs().size());
        stats.put("daStats", scored.stats().toMap());
        stats.put("trimProposals", base.proposals().size());
        return new Result(model, compositeRows, assignments, execRows, scored.docs(), excluded, checkRows, eccAccounts, stats);
    }

    /** Unused-set guard to keep imports explicit. */
    static Set<String> orderedSet() { return new LinkedHashSet<>(); }
}
