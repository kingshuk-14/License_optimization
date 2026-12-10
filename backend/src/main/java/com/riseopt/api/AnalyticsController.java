package com.riseopt.api;

import com.riseopt.engine.LicenseModel;
import com.riseopt.engine.Model;
import com.riseopt.engine.Model.AuthRow;
import com.riseopt.engine.Model.ConsolidatedUser;
import com.riseopt.engine.Model.SnapshotModel;
import com.riseopt.engine.Tier;
import com.riseopt.persistence.Db;
import com.riseopt.persistence.SnapshotRepository;
import com.riseopt.security.AppPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.stream.Collectors;

import static com.riseopt.engine.Model.round;

/**
 * Engine D — multi-level drill-down analytics (/api/analytics/**), same contract as edge/src/routes/analytics.ts.
 * Direct FUE path: Overview → Module/Department → Role → Cohort → User → promoting auths + executed T-Codes.
 * Digital Access:  Summary → 9 document categories → technical user / partner → documents → dedup audit trail.
 */
@RestController
@RequestMapping("/api/analytics")
public class AnalyticsController {
    private final Db db;
    private final SnapshotRepository repo;

    public AnalyticsController(Db db, SnapshotRepository repo) { this.db = db; this.repo = repo; }

    Map<String, Object> snap(AppPrincipal p, long id) {
        Map<String, Object> s = repo.snapshotOfTenant(p.tid(), id);
        if (s == null) throw ApiException.notFound("Snapshot");
        if (!"READY".equals(s.get("status"))) throw new ApiException(409, "Snapshot is " + s.get("status"));
        return s;
    }

    static double r2(Object v) { return round(Db.d(v), 2); }
    static String cohortLabel(String c) { return Model.COHORT_LABEL.getOrDefault(c, c); }
    static final String DORMANT_N = "SUM(CASE WHEN is_dormant THEN 1 ELSE 0 END)";

    // ------------------------------------------------------------------ Level 0 — overview (feeds all 4 dashboard charts)
    @GetMapping("/{snapshotId}/overview")
    public Map<String, Object> overview(AppPrincipal p, @PathVariable long snapshotId) {
        Map<String, Object> s = snap(p, snapshotId);
        long id = snapshotId;
        List<Map<String, Object>> assignedT = db.all("SELECT assigned_fue_tier t, COUNT(*) n, SUM(assigned_fue_weight) w FROM sap_consolidated_users WHERE snapshot_id = ? GROUP BY assigned_fue_tier", id);
        List<Map<String, Object>> activeT = db.all("SELECT active_usage_fue_tier t, COUNT(*) n, SUM(active_usage_fue_weight) w FROM sap_consolidated_users WHERE snapshot_id = ? GROUP BY active_usage_fue_tier", id);
        Map<String, Object> T = db.first("""
                SELECT COUNT(*) users, SUM(assigned_fue_weight) assigned, SUM(active_usage_fue_weight) active,
                  SUM(CASE WHEN is_dormant THEN assigned_fue_weight ELSE 0 END) dormant_fue, SUM(CASE WHEN is_dormant THEN 1 ELSE 0 END) dormant_users,
                  SUM(CASE WHEN NOT is_dormant THEN assigned_fue_weight - trimmed_fue_weight ELSE 0 END) unused_auth_fue,
                  SUM(CASE WHEN NOT is_dormant AND assigned_fue_weight > trimmed_fue_weight THEN 1 ELSE 0 END) unused_auth_users,
                  SUM(CASE WHEN NOT is_dormant THEN trimmed_fue_weight - active_usage_fue_weight ELSE 0 END) reassign_fue,
                  SUM(CASE WHEN NOT is_dormant AND trimmed_fue_weight > active_usage_fue_weight THEN 1 ELSE 0 END) reassign_users
                FROM sap_consolidated_users WHERE snapshot_id = ?""", id);
        List<Map<String, Object>> modules = db.all("SELECT sap_module_primary module, COUNT(*) users, SUM(assigned_fue_weight) assigned, SUM(active_usage_fue_weight) active, " + DORMANT_N
                + " dormant FROM sap_consolidated_users WHERE snapshot_id = ? GROUP BY sap_module_primary ORDER BY assigned DESC", id);
        List<Map<String, Object>> depts = db.all("SELECT department, COUNT(*) users, SUM(assigned_fue_weight) assigned, SUM(active_usage_fue_weight) active, " + DORMANT_N
                + " dormant FROM sap_consolidated_users WHERE snapshot_id = ? GROUP BY department ORDER BY assigned DESC", id);
        List<Map<String, Object>> cohorts = db.all("SELECT behavioral_cohort cohort, COUNT(*) users, SUM(assigned_fue_weight) assigned, SUM(active_usage_fue_weight) active FROM sap_consolidated_users WHERE snapshot_id = ? GROUP BY behavioral_cohort", id);
        List<Map<String, Object>> daRows = db.all("""
                SELECT doc_type, COALESCE(excluded_reason, 'NET') reason, COUNT(*) docs, SUM(raw_unit_count * weight_multiplier) gross, SUM(weighted_da_units) net
                FROM digital_access_consumption WHERE snapshot_id = ? GROUP BY doc_type, COALESCE(excluded_reason, 'NET')""", id);
        long excluded = Db.l(db.first("SELECT COUNT(*) n FROM sap_excluded_accounts WHERE snapshot_id = ?", id).get("n"));
        List<Map<String, Object>> ifaces = db.all("SELECT origin_category, COUNT(*) n FROM sap_interface_registry WHERE snapshot_id = ? GROUP BY origin_category", id);

        Map<String, Double> planned = new LinkedHashMap<>();
        planned.put("DEVELOPER", Db.d(s.get("planned_developer_fue"))); planned.put("ADVANCED", Db.d(s.get("planned_advanced_fue")));
        planned.put("CORE", Db.d(s.get("planned_core_fue"))); planned.put("SELF_SERVICE", Db.d(s.get("planned_self_service_fue")));
        List<Map<String, Object>> tiers = new ArrayList<>();
        for (Tier t : Tier.LICENSE_TIERS) {
            Map<String, Object> as = assignedT.stream().filter(x -> t.name().equals(x.get("t"))).findFirst().orElse(Map.of());
            Map<String, Object> ac = activeT.stream().filter(x -> t.name().equals(x.get("t"))).findFirst().orElse(Map.of());
            tiers.add(Json.obj("tier", t.name(), "label", t.label, "contracted", round(planned.getOrDefault(t.name(), 0.0), 2), "assigned", r2(as.get("w")), "active", r2(ac.get("w")),
                    "assignedUsers", Db.l(as.get("n")), "activeUsers", Db.l(ac.get("n"))));
        }
        double assigned = r2(T.get("assigned"));
        long users = Db.l(T.get("users")), dormantUsers = Db.l(T.get("dormant_users"));
        List<Map<String, Object>> waterfall = List.of(
                Json.obj("key", "BASELINE", "label", "Assigned Baseline FUE", "value", assigned, "type", "total", "users", users),
                Json.obj("key", "DORMANT", "label", "Less Dormant Users", "value", -r2(T.get("dormant_fue")), "type", "delta", "users", dormantUsers),
                Json.obj("key", "UNUSED_AUTHS", "label", "Less Unused Advanced Auths", "value", -r2(T.get("unused_auth_fue")), "type", "delta", "users", Db.l(T.get("unused_auth_users"))),
                Json.obj("key", "REASSIGN", "label", "Less Role Reassignments", "value", -r2(T.get("reassign_fue")), "type", "delta", "users", Db.l(T.get("reassign_users"))),
                Json.obj("key", "NET_ACTIVE", "label", "Net Active FUE", "value", r2(T.get("active")), "type", "total", "users", users - dormantUsers));
        double running = 0;
        List<Map<String, Object>> wf = new ArrayList<>();
        for (Map<String, Object> w : waterfall) {
            double v = Db.d(w.get("value"));
            if ("total".equals(w.get("type"))) { running = v; wf.add(Json.with(w, "start", 0, "end", v)); }
            else { double start = running + v; wf.add(Json.with(w, "start", round(start, 2), "end", round(running, 2))); running = start; }
        }
        List<Map<String, Object>> byType = new ArrayList<>();
        double[] tot = new double[7]; // gross nonCreate followOn passport batch net docs
        for (String t : Model.DA_DOC_TYPES) {
            List<Map<String, Object>> rows = daRows.stream().filter(r -> t.equals(r.get("doc_type"))).toList();
            java.util.function.Function<String, Double> sum = reason -> round(rows.stream().filter(r -> reason.equals(r.get("reason"))).mapToDouble(r -> Db.d(r.get("gross"))).sum(), 2);
            double gross = round(rows.stream().mapToDouble(r -> Db.d(r.get("gross"))).sum(), 2);
            long docs = rows.stream().mapToLong(r -> Db.l(r.get("docs"))).sum();
            double nonCreate = sum.apply("NON_CREATE_OPERATION"), followOn = sum.apply("DOWNSTREAM_FOLLOW_ON"), passport = sum.apply("SAP_APP_PASSPORT"), batch = sum.apply("INTERNAL_BATCH"), net = sum.apply("NET");
            byType.add(Json.obj("docType", t, "label", Model.DA_DOC_LABEL.get(t), "multiplier", Model.daMultiplier(t), "docs", docs, "gross", gross,
                    "nonCreate", nonCreate, "followOn", followOn, "passport", passport, "batch", batch, "net", net));
            double[] add = {gross, nonCreate, followOn, passport, batch, net, docs};
            for (int i = 0; i < 7; i++) tot[i] += add[i];
        }
        Map<String, Object> daTot = Json.obj("gross", round(tot[0], 2), "nonCreate", round(tot[1], 2), "followOn", round(tot[2], 2), "passport", round(tot[3], 2),
                "batch", round(tot[4], 2), "net", round(tot[5], 2), "docs", (long) tot[6]);
        double contractYears = Math.max(1, ChronoUnit.DAYS.between(LocalDate.parse(Db.s(s.get("contract_start_date"))), LocalDate.parse(Db.s(s.get("contract_end_date")))) / 365.25);
        double contractedFue = Db.d(s.get("contracted_fue")), contractedDocs = Db.d(s.get("contracted_digital_docs"));
        double active = Db.d(T.get("active"));
        return Json.obj(
                "snapshot", Json.obj("id", id, "name", s.get("snapshot_name"), "extractionDate", s.get("extraction_date"), "windowMonths", s.get("usage_window_months"),
                        "rulesetVersion", s.get("ruleset_version"), "stats", s.get("stats_json")),
                "contract", Json.obj("id", s.get("contract_id"), "name", s.get("contract_name"), "contractedFue", contractedFue, "contractedDigitalDocs", contractedDocs,
                        "startDate", s.get("contract_start_date"), "endDate", s.get("contract_end_date"), "years", round(contractYears, 1),
                        "weights", Json.obj("DEVELOPER", Db.d(s.get("developer_weight")), "ADVANCED", Db.d(s.get("advanced_weight")), "CORE", Db.d(s.get("core_weight")), "SELF_SERVICE", Db.d(s.get("self_service_weight"))),
                        "planned", planned),
                "kpis", Json.obj("totalUsers", users, "dormantUsers", dormantUsers, "excludedAccounts", excluded, "interfaces", ifaces.stream().mapToLong(r -> Db.l(r.get("n"))).sum(),
                        "contractedFue", contractedFue, "assignedFue", assigned, "activeFue", round(active, 2), "optimizationPotential", round(assigned - active, 2),
                        "fueUtilizationPct", contractedFue != 0 ? round(assigned / contractedFue * 100, 1) : null,
                        "daGross", daTot.get("gross"), "daNet", daTot.get("net"), "contractedDigitalDocs", contractedDocs,
                        "daUtilizationPct", contractedDocs != 0 ? round(Db.d(daTot.get("net")) / contractedDocs * 100, 1) : null),
                "tiers", tiers, "waterfall", wf,
                "modules", modules.stream().map(m -> { double a = Db.d(m.get("assigned")), ac = Db.d(m.get("active"));
                    return Json.with(m, "assigned", round(a, 2), "active", round(ac, 2), "bloat", round(a - ac, 2), "bloatPct", a != 0 ? round((a - ac) / a * 100, 1) : 0); }).toList(),
                "departments", depts.stream().map(m -> Json.with(m, "assigned", r2(m.get("assigned")), "active", r2(m.get("active")), "bloat", round(Db.d(m.get("assigned")) - Db.d(m.get("active")), 2))).toList(),
                "cohorts", cohorts.stream().map(x -> Json.with(x, "label", cohortLabel(Db.s(x.get("cohort"))), "assigned", r2(x.get("assigned")), "active", r2(x.get("active")))).toList(),
                "da", Json.obj("byType", byType, "totals", daTot, "byOrigin", ifaces));
    }

    // ------------------------------------------------------------------ Level 1 — modules / departments
    @GetMapping("/drilldown/{snapshotId}/modules")
    public List<Map<String, Object>> modules(AppPrincipal p, @PathVariable long snapshotId, @RequestParam(required = false) String by) {
        snap(p, snapshotId);
        String g = "department".equals(by) ? "department" : "sap_module_primary";
        return db.all("SELECT " + g + " name, COUNT(*) users, SUM(assigned_fue_weight) assigned, SUM(active_usage_fue_weight) active, SUM(trimmed_fue_weight) trimmed, " + DORMANT_N + """
                 dormant, SUM(CASE WHEN assigned_fue_tier='DEVELOPER' THEN 1 ELSE 0 END) developer, SUM(CASE WHEN assigned_fue_tier='ADVANCED' THEN 1 ELSE 0 END) advanced,
                  SUM(CASE WHEN assigned_fue_tier='CORE' THEN 1 ELSE 0 END) core, SUM(CASE WHEN assigned_fue_tier='SELF_SERVICE' THEN 1 ELSE 0 END) self_service
                FROM sap_consolidated_users WHERE snapshot_id = ? GROUP BY\s""" + g + " ORDER BY assigned DESC", snapshotId).stream()
                .map(r -> Json.with(r, "assigned", r2(r.get("assigned")), "active", r2(r.get("active")), "trimmed", r2(r.get("trimmed")), "bloat", round(Db.d(r.get("assigned")) - Db.d(r.get("active")), 2))).toList();
    }

    // ------------------------------------------------------------------ Level 2 — roles
    @GetMapping("/drilldown/{snapshotId}/roles")
    public List<Map<String, Object>> roles(AppPrincipal p, @PathVariable long snapshotId, @RequestParam Map<String, String> q) {
        snap(p, snapshotId);
        List<String> where = new ArrayList<>(List.of("r.snapshot_id = ?"));
        List<Object> binds = new ArrayList<>(List.of(snapshotId));
        if (has(q, "module")) { where.add("r.sap_module = ?"); binds.add(q.get("module")); }
        if (has(q, "tier")) { where.add("r.role_fue_tier = ?"); binds.add(q.get("tier")); }
        if (has(q, "q")) { where.add("(r.role_name ILIKE ? OR r.description ILIKE ?)"); binds.add("%" + q.get("q") + "%"); binds.add("%" + q.get("q") + "%"); }
        List<String> uf = new ArrayList<>(); List<Object> ub = new ArrayList<>();
        if (has(q, "department")) { uf.add("u.department = ?"); ub.add(q.get("department")); }
        if (has(q, "userModule")) { uf.add("u.sap_module_primary = ?"); ub.add(q.get("userModule")); }
        String ufs = uf.isEmpty() ? "" : " AND " + String.join(" AND ", uf);
        List<Object> all = new ArrayList<>();
        all.add(snapshotId); all.addAll(ub); all.addAll(binds);
        List<Map<String, Object>> rows = db.all("""
                SELECT r.role_name, r.description, r.sap_module, r.is_composite, r.child_roles, r.role_fue_tier,
                  (SELECT COUNT(*) FROM role_authorizations ra WHERE ra.snapshot_id = r.snapshot_id AND ra.role_name = r.role_name) auth_rows,
                  (SELECT COUNT(*) FROM role_authorizations ra WHERE ra.snapshot_id = r.snapshot_id AND ra.role_name = r.role_name AND ra.is_promoting_auth) promoting_rows,
                  COUNT(DISTINCT u.consolidated_user_id) members, COALESCE(SUM(u.assigned_fue_weight), 0) members_assigned_fue, COALESCE(SUM(u.active_usage_fue_weight), 0) members_active_fue,
                  COALESCE(SUM(CASE WHEN u.is_dormant THEN 1 ELSE 0 END), 0) dormant_members,
                  COALESCE(SUM(CASE WHEN u.active_usage_fue_tier IN ('CORE','SELF_SERVICE','NONE') AND u.assigned_fue_tier IN ('ADVANCED','DEVELOPER') THEN 1 ELSE 0 END), 0) overlicensed_members
                FROM sap_roles r
                LEFT JOIN (SELECT DISTINCT snapshot_id, consolidated_user_id, role_name FROM user_role_assignments WHERE snapshot_id = ?) a ON a.role_name = r.role_name
                LEFT JOIN sap_consolidated_users u ON u.snapshot_id = r.snapshot_id AND u.consolidated_user_id = a.consolidated_user_id""" + ufs + """

                WHERE\s""" + String.join(" AND ", where) + " GROUP BY r.id ORDER BY members_assigned_fue DESC, r.role_name", all.toArray());
        boolean userFiltered = has(q, "department") || has(q, "userModule");
        return rows.stream().filter(r -> !userFiltered || Db.l(r.get("members")) > 0)
                .map(r -> Json.with(r, "members_assigned_fue", r2(r.get("members_assigned_fue")), "members_active_fue", r2(r.get("members_active_fue")),
                        "bloat", round(Db.d(r.get("members_assigned_fue")) - Db.d(r.get("members_active_fue")), 2))).toList();
    }

    static boolean has(Map<String, String> q, String k) { String v = q.get(k); return v != null && !v.isEmpty(); }

    // ------------------------------------------------------------------ Level 2b — role detail
    @GetMapping("/drilldown/{snapshotId}/roles/{role}")
    public Map<String, Object> role(AppPrincipal p, @PathVariable long snapshotId, @PathVariable String role) {
        snap(p, snapshotId);
        Map<String, Object> r = db.first("SELECT * FROM sap_roles WHERE snapshot_id = ? AND role_name = ?", snapshotId, role);
        if (r == null) throw ApiException.notFound("Role");
        List<Map<String, Object>> rows = db.all("""
                SELECT row_key, role_name, is_composite, source_single_role, auth_object, auth_field, val_low, val_high, classified_tier, is_promoting_auth
                FROM role_authorizations WHERE snapshot_id = ? AND role_name = ? ORDER BY source_single_role, auth_object, auth_field, val_low""", snapshotId, role);
        List<Map<String, Object>> members = db.all("""
                SELECT DISTINCT u.consolidated_user_id, u.user_name, u.full_name, u.department, u.assigned_fue_tier, u.active_usage_fue_tier, u.assigned_fue_weight,
                  u.active_usage_fue_weight, u.behavioral_cohort, u.is_dormant, u.execution_count_12m
                FROM user_role_assignments a JOIN sap_consolidated_users u ON u.snapshot_id = a.snapshot_id AND u.consolidated_user_id = a.consolidated_user_id
                WHERE a.snapshot_id = ? AND a.role_name = ? ORDER BY u.user_name""", snapshotId, role);
        SnapshotModel model = repo.loadModel(snapshotId);
        LicenseModel lm = new LicenseModel(model);
        Set<String> singles = Db.b(r.get("is_composite")) ? new HashSet<>(Db.strs(r.get("child_roles"))) : Set.of(role);
        Map<Integer, List<String>> usedByKey = new LinkedHashMap<>();
        for (Map.Entry<AuthRow, Set<String>> e : lm.rowUsage(model.roleRows, null).entrySet())
            if (singles.contains(e.getKey().roleName)) usedByKey.put(e.getKey().id, new ArrayList<>(new TreeSet<>(e.getValue())));
        List<LicenseModel.TrimProposal> proposals = lm.trimProposals(model.roleRows).stream().filter(x -> singles.contains(x.roleName())).toList();
        Map<String, Integer> cohortCounts = new LinkedHashMap<>();
        for (Map<String, Object> m : members) cohortCounts.merge(Db.s(m.get("behavioral_cohort")), 1, Integer::sum);
        List<Map<String, Object>> auths = new ArrayList<>();
        for (Map<String, Object> x : rows) {
            int key;
            if (Db.b(x.get("is_composite"))) {
                key = model.roleRows.getOrDefault(Db.s(x.get("source_single_role")), List.of()).stream()
                        .filter(y -> y.authObject.equals(x.get("auth_object")) && y.authField.equals(x.get("auth_field")) && y.valLow.equals(x.get("val_low")) && y.valHigh.equals(x.get("val_high")))
                        .map(y -> y.id).findFirst().orElse(-1);
            } else key = Db.i(x.get("row_key"));
            List<String> used = usedByKey.getOrDefault(key, List.of());
            final int k = key;
            LicenseModel.TrimProposal prop = proposals.stream().filter(pp -> pp.rowId() == k).findFirst().orElse(null);
            auths.add(Json.with(x, "single_row_key", key, "used_values", used, "used_by_members", !used.isEmpty(),
                    "trim_proposal", prop == null ? null : Json.obj("kind", prop.kind(), "replaceValues", prop.replaceValues(), "tierAfter", prop.tierAfter().name())));
        }
        return Json.obj("role", r, "authorizations", auths, "members", members,
                "cohorts", cohortCounts.entrySet().stream().map(e -> Json.obj("cohort", e.getKey(), "label", cohortLabel(e.getKey()), "users", e.getValue())).toList(),
                "proposals", proposals.stream().map(AnalyticsController::proposalJson).toList());
    }

    static Map<String, Object> proposalJson(LicenseModel.TrimProposal x) {
        return Json.obj("roleName", x.roleName(), "rowId", x.rowId(), "authObject", x.authObject(), "authField", x.authField(), "valLow", x.valLow(), "valHigh", x.valHigh(),
                "tierBefore", x.tierBefore().name(), "tierAfter", x.tierAfter().name(), "kind", x.kind(), "usedValues", x.usedValues(), "replaceValues", x.replaceValues());
    }

    // ------------------------------------------------------------------ Level 3/4 — cohorts + users
    record Where(String sql, List<Object> binds) {}

    static Where userWhere(Map<String, String> q, long snapshotId) {
        List<String> w = new ArrayList<>(List.of("u.snapshot_id = ?"));
        List<Object> b = new ArrayList<>(List.of(snapshotId));
        if (has(q, "module")) { w.add("u.sap_module_primary = ?"); b.add(q.get("module")); }
        if (has(q, "department")) { w.add("u.department = ?"); b.add(q.get("department")); }
        if (has(q, "cohort")) { w.add("u.behavioral_cohort = ?"); b.add(q.get("cohort")); }
        if (has(q, "assignedTier")) { w.add("u.assigned_fue_tier = ?"); b.add(q.get("assignedTier")); }
        if (has(q, "activeTier")) { w.add("u.active_usage_fue_tier = ?"); b.add(q.get("activeTier")); }
        if (has(q, "sid")) { w.add("? = ANY(u.mapped_sids)"); b.add(q.get("sid")); }
        if ("true".equals(q.get("dormant"))) w.add("u.is_dormant");
        if ("false".equals(q.get("dormant"))) w.add("NOT u.is_dormant");
        if (has(q, "role")) { w.add("EXISTS (SELECT 1 FROM user_role_assignments a WHERE a.snapshot_id = u.snapshot_id AND a.consolidated_user_id = u.consolidated_user_id AND a.role_name = ?)"); b.add(q.get("role")); }
        if (has(q, "tcode")) { w.add("EXISTS (SELECT 1 FROM user_execution_logs l WHERE l.snapshot_id = u.snapshot_id AND l.consolidated_user_id = u.consolidated_user_id AND l.tcode_or_service = ?)"); b.add(q.get("tcode").toUpperCase()); }
        if (has(q, "ids")) {
            List<Integer> ids = Arrays.stream(q.get("ids").split(",")).map(String::trim).filter(x -> x.matches("-?\\d+")).map(Integer::parseInt).limit(5000).toList();
            if (!ids.isEmpty()) w.add("u.consolidated_user_id IN (" + ids.stream().map(String::valueOf).collect(Collectors.joining(",")) + ")");
        }
        switch (q.getOrDefault("waterfall", "")) {
            case "DORMANT" -> w.add("u.is_dormant");
            case "UNUSED_AUTHS" -> w.add("NOT u.is_dormant AND u.assigned_fue_weight > u.trimmed_fue_weight");
            case "REASSIGN" -> w.add("NOT u.is_dormant AND u.trimmed_fue_weight > u.active_usage_fue_weight");
            case "NET_ACTIVE" -> w.add("NOT u.is_dormant AND u.active_usage_fue_weight > 0");
            default -> { }
        }
        if (has(q, "q")) {
            w.add("(u.user_name ILIKE ? OR u.full_name ILIKE ? OR u.email ILIKE ? OR u.department ILIKE ?)");
            String like = "%" + q.get("q").trim() + "%";
            for (int i = 0; i < 4; i++) b.add(like);
        }
        return new Where(String.join(" AND ", w), b);
    }

    @GetMapping("/drilldown/{snapshotId}/cohorts")
    public List<Map<String, Object>> cohorts(AppPrincipal p, @PathVariable long snapshotId, @RequestParam Map<String, String> q) {
        snap(p, snapshotId);
        Where w = userWhere(q, snapshotId);
        return db.all("SELECT u.behavioral_cohort cohort, COUNT(*) users, SUM(u.assigned_fue_weight) assigned, SUM(u.active_usage_fue_weight) active FROM sap_consolidated_users u WHERE "
                + w.sql() + " GROUP BY u.behavioral_cohort ORDER BY assigned DESC", w.binds().toArray()).stream()
                .map(r -> Json.with(r, "label", cohortLabel(Db.s(r.get("cohort"))), "assigned", r2(r.get("assigned")), "active", r2(r.get("active")),
                        "savings", round(Db.d(r.get("assigned")) - Db.d(r.get("active")), 2))).toList();
    }

    static final List<String> USER_SORT = List.of("user_name", "full_name", "department", "sap_module_primary", "assigned_fue_weight", "active_usage_fue_weight",
            "execution_count_12m", "last_logon_date", "behavioral_cohort", "savings");

    @GetMapping("/drilldown/{snapshotId}/users")
    public Map<String, Object> users(AppPrincipal p, @PathVariable long snapshotId, @RequestParam Map<String, String> q) {
        snap(p, snapshotId);
        Paging pg = Paging.of(q, USER_SORT, "savings", "DESC");
        Map<String, String> q2 = new LinkedHashMap<>(q);
        q2.put("q", pg.q());
        Where w = userWhere(q2, snapshotId);
        String order = "savings".equals(pg.sort()) ? "(u.assigned_fue_weight - u.active_usage_fue_weight) " + pg.dir() + ", u.user_name"
                : "u." + pg.sort() + " " + pg.dir() + " NULLS LAST, u.user_name";
        List<Object> binds = new ArrayList<>(w.binds());
        binds.add(pg.size()); binds.add(pg.offset());
        List<Map<String, Object>> rows = db.all("""
                SELECT u.*, (SELECT string_agg(DISTINCT a.role_name, ',') FROM user_role_assignments a WHERE a.snapshot_id = u.snapshot_id AND a.consolidated_user_id = u.consolidated_user_id) roles
                FROM sap_consolidated_users u WHERE\s""" + w.sql() + " ORDER BY " + order + " LIMIT ? OFFSET ?", binds.toArray());
        Map<String, Object> tot = db.first("SELECT COUNT(*) n, SUM(u.assigned_fue_weight) assigned, SUM(u.active_usage_fue_weight) active FROM sap_consolidated_users u WHERE " + w.sql(), w.binds().toArray());
        List<Map<String, Object>> content = rows.stream().map(u -> Json.obj(
                "id", u.get("consolidated_user_id"), "userName", u.get("user_name"), "fullName", u.get("full_name"), "email", u.get("email"), "department", u.get("department"),
                "module", u.get("sap_module_primary"), "sids", u.get("mapped_sids"), "lastLogon", u.get("last_logon_date"), "assignedTier", u.get("assigned_fue_tier"),
                "assignedWeight", u.get("assigned_fue_weight"), "activeTier", u.get("active_usage_fue_tier"), "activeWeight", u.get("active_usage_fue_weight"),
                "trimmedTier", u.get("trimmed_fue_tier"), "trimmedWeight", u.get("trimmed_fue_weight"), "dormant", u.get("is_dormant"), "executions", u.get("execution_count_12m"),
                "cohort", u.get("behavioral_cohort"), "savings", round(Db.d(u.get("assigned_fue_weight")) - Db.d(u.get("active_usage_fue_weight")), 4),
                "roles", u.get("roles") == null ? List.of() : Arrays.stream(Db.s(u.get("roles")).split(",")).filter(x -> !x.isEmpty()).toList())).toList();
        Map<String, Object> page = pg.pageOf(content, Db.l(tot.get("n")));
        page.put("aggregates", Json.obj("assigned", r2(tot.get("assigned")), "active", r2(tot.get("active"))));
        return page;
    }

    // ------------------------------------------------------------------ Level 5 — individual user
    @GetMapping("/drilldown/{snapshotId}/users/{userId}")
    public Map<String, Object> user(AppPrincipal p, @PathVariable long snapshotId, @PathVariable int userId) {
        snap(p, snapshotId);
        SnapshotModel model = repo.loadModel(snapshotId);
        ConsolidatedUser u = model.users.stream().filter(x -> x.id == userId).findFirst().orElseThrow(() -> ApiException.notFound("User"));
        LicenseModel lm = new LicenseModel(model);
        List<Map<String, Object>> assignments = db.all("SELECT sap_sid, role_name, valid_from, valid_to FROM user_role_assignments WHERE snapshot_id = ? AND consolidated_user_id = ? ORDER BY role_name, sap_sid", snapshotId, userId);
        List<Map<String, Object>> execs = db.all("SELECT sap_sid, tcode_or_service, entry_type, execution_count, last_used_date FROM user_execution_logs WHERE snapshot_id = ? AND consolidated_user_id = ? ORDER BY execution_count DESC", snapshotId, userId);
        Map<String, Object> row = db.first("SELECT trimmed_fue_tier, trimmed_fue_weight FROM sap_consolidated_users WHERE snapshot_id = ? AND consolidated_user_id = ?", snapshotId, userId);
        List<AuthRow> rows = lm.effectiveRows(u.roles, model.roleRows);
        Map<String, List<AuthRow>> idx = LicenseModel.buildRowIdx(rows);
        Map<Integer, Set<String>> used = new LinkedHashMap<>();
        List<Map<String, Object>> executed = new ArrayList<>();
        for (Model.ExecEntry e : u.exec) {
            LicenseModel.EntryReq req = lm.entryReq(e.entry, e.entryType);
            boolean ok = LicenseModel.isAuthorized(idx, req);
            if (ok) for (Model.AuthCheck ch : req.reqs()) for (AuthRow r : LicenseModel.coveringRows(idx, ch)) used.computeIfAbsent(r.id, k -> new TreeSet<>()).add(ch.value());
            executed.add(Json.obj("entry", e.entry, "entryType", e.entryType, "count", e.count, "lastUsed", e.lastUsed, "sids", e.sids, "requiredTier", req.tier().name(),
                    "authorized", ok, "checks", req.reqs().stream().map(c -> c.authObject() + "-" + c.authField() + "=" + c.value()).toList()));
        }
        executed.sort(Comparator.comparingLong((Map<String, Object> x) -> Db.l(x.get("count"))).reversed());
        java.util.function.Function<String, String> roleOf = single -> u.roles.stream().filter(r -> r.equals(single)).findFirst()
                .orElse(u.roles.stream().filter(r -> model.roles.containsKey(r) && model.roles.get(r).children.contains(single)).findFirst().orElse(single));
        List<Map<String, Object>> auths = new ArrayList<>();
        for (AuthRow r : rows) auths.add(Json.obj("viaRole", roleOf.apply(r.roleName), "singleRole", r.roleName, "authObject", r.authObject, "authField", r.authField,
                "valLow", r.valLow, "valHigh", r.valHigh, "tier", r.tier.name(), "promoting", r.promoting,
                "usedValues", new ArrayList<>(used.getOrDefault(r.id, Set.of())), "used", used.containsKey(r.id), "drivesCeiling", r.tier == u.assignedTier));
        auths.sort(Comparator.comparingInt((Map<String, Object> x) -> -Tier.parse(Db.s(x.get("tier"))).priority).thenComparing(x -> Db.s(x.get("authObject"))));
        List<Map<String, Object>> roles = u.roles.stream().map(rn -> {
            Model.RoleDef def = model.roles.get(rn);
            return Json.obj("roleName", rn, "description", def == null ? null : def.description, "module", def == null ? null : def.module, "isComposite", def != null && def.isComposite,
                    "children", def == null ? List.of() : def.children, "tier", def == null ? "NONE" : def.tier.name(),
                    "sids", assignments.stream().filter(x -> rn.equals(x.get("role_name"))).map(x -> x.get("sap_sid")).toList());
        }).toList();
        return Json.obj(
                "user", Json.obj("id", u.id, "userName", u.userName, "fullName", u.fullName, "email", u.email, "department", u.department, "module", u.modulePrimary, "sids", u.sids,
                        "lastLogon", u.lastLogon, "assignedTier", u.assignedTier.name(), "assignedWeight", u.assignedWeight, "activeTier", u.activeTier.name(), "activeWeight", u.activeWeight,
                        "trimmedTier", row == null ? null : row.get("trimmed_fue_tier"), "trimmedWeight", row == null ? null : row.get("trimmed_fue_weight"),
                        "dormant", u.dormant, "executions", u.executionCount, "cohort", u.cohort, "cohortLabel", cohortLabel(u.cohort)),
                "roles", roles, "assignments", assignments, "authorizations", auths, "promotingAuthorizations", auths.stream().filter(a -> Db.b(a.get("promoting"))).toList(),
                "executions", executed, "executionLogs", execs);
    }

    @GetMapping("/drilldown/{snapshotId}/excluded")
    public List<Map<String, Object>> excluded(AppPrincipal p, @PathVariable long snapshotId) {
        snap(p, snapshotId);
        return db.all("SELECT user_name, sap_sid, user_type, exclusion_reason, last_logon_date FROM sap_excluded_accounts WHERE snapshot_id = ? ORDER BY exclusion_reason, user_name", snapshotId);
    }

    // ------------------------------------------------------------------ Digital Access path
    @GetMapping("/drilldown/{snapshotId}/da/interfaces")
    public List<Map<String, Object>> daInterfaces(AppPrincipal p, @PathVariable long snapshotId, @RequestParam(required = false) String docType) {
        snap(p, snapshotId);
        boolean f = docType != null && !docType.isEmpty();
        List<Object> binds = new ArrayList<>();
        if (f) binds.add(docType);
        binds.add(snapshotId);
        List<Map<String, Object>> rows = db.all("""
                SELECT i.interface_id, i.tech_user_name, i.user_type, i.sap_sid, i.partner_system_name, i.origin_category, i.has_sap_passport, i.passport_traffic_pct, i.is_billable_da,
                  COUNT(d.da_id) docs, COALESCE(SUM(d.raw_unit_count * d.weight_multiplier), 0) gross, COALESCE(SUM(d.weighted_da_units), 0) net,
                  COALESCE(SUM(CASE WHEN d.excluded_reason = 'DOWNSTREAM_FOLLOW_ON' THEN d.raw_unit_count * d.weight_multiplier ELSE 0 END), 0) follow_on,
                  COALESCE(SUM(CASE WHEN d.excluded_reason = 'SAP_APP_PASSPORT' THEN d.raw_unit_count * d.weight_multiplier ELSE 0 END), 0) passport,
                  COALESCE(SUM(CASE WHEN d.excluded_reason = 'INTERNAL_BATCH' THEN d.raw_unit_count * d.weight_multiplier ELSE 0 END), 0) batch,
                  COALESCE(SUM(CASE WHEN d.excluded_reason = 'NON_CREATE_OPERATION' THEN d.raw_unit_count * d.weight_multiplier ELSE 0 END), 0) non_create,
                  COUNT(DISTINCT d.created_date) active_days
                FROM sap_interface_registry i LEFT JOIN digital_access_consumption d ON d.snapshot_id = i.snapshot_id AND d.interface_id = i.interface_id AND\s""" + (f ? "d.doc_type = ?" : "1=1") + """

                WHERE i.snapshot_id = ? GROUP BY i.id ORDER BY net DESC, gross DESC""", binds.toArray());
        return rows.stream().filter(r -> !f || Db.l(r.get("docs")) > 0).map(r -> Json.with(r, "gross", r2(r.get("gross")), "net", r2(r.get("net")), "follow_on", r2(r.get("follow_on")),
                "passport", r2(r.get("passport")), "batch", r2(r.get("batch")), "non_create", r2(r.get("non_create")),
                "docs_per_day", Db.l(r.get("active_days")) > 0 ? round(Db.d(r.get("docs")) / Db.d(r.get("active_days")), 1) : 0)).toList();
    }

    @GetMapping("/drilldown/{snapshotId}/da/monthly")
    public List<Map<String, Object>> daMonthly(AppPrincipal p, @PathVariable long snapshotId, @RequestParam(required = false) String docType, @RequestParam(required = false) Integer interfaceId) {
        snap(p, snapshotId);
        List<String> w = new ArrayList<>(List.of("snapshot_id = ?"));
        List<Object> b = new ArrayList<>(List.of(snapshotId));
        if (docType != null && !docType.isEmpty()) { w.add("doc_type = ?"); b.add(docType); }
        if (interfaceId != null) { w.add("interface_id = ?"); b.add(interfaceId); }
        return db.all("SELECT to_char(created_date, 'YYYY-MM') AS month, SUM(raw_unit_count * weight_multiplier) gross, SUM(weighted_da_units) net, COUNT(*) docs FROM digital_access_consumption WHERE "
                + String.join(" AND ", w) + " GROUP BY 1 ORDER BY 1", b.toArray()).stream().map(r -> Json.with(r, "gross", r2(r.get("gross")), "net", r2(r.get("net")))).toList();
    }

    static final List<String> DOC_SORT = List.of("created_date", "sap_doc_number", "doc_type", "created_by", "weighted_da_units", "raw_unit_count", "source_table", "excluded_reason");

    @GetMapping("/drilldown/{snapshotId}/da/documents")
    public Map<String, Object> daDocuments(AppPrincipal p, @PathVariable long snapshotId, @RequestParam Map<String, String> q) {
        snap(p, snapshotId);
        Paging pg = Paging.of(q, DOC_SORT, "created_date", "DESC");
        List<String> w = new ArrayList<>(List.of("d.snapshot_id = ?"));
        List<Object> b = new ArrayList<>(List.of(snapshotId));
        if (has(q, "docType")) { w.add("d.doc_type = ?"); b.add(q.get("docType")); }
        if (has(q, "interfaceId")) { w.add("d.interface_id = ?"); b.add(Integer.parseInt(q.get("interfaceId"))); }
        if ("NET".equals(q.get("excluded"))) w.add("d.excluded_reason IS NULL");
        else if (has(q, "excluded")) { w.add("d.excluded_reason = ?"); b.add(q.get("excluded")); }
        if (has(q, "month")) { w.add("to_char(d.created_date, 'YYYY-MM') = ?"); b.add(q.get("month")); }
        if (!pg.q().isEmpty()) {
            w.add("(d.sap_doc_number ILIKE ? OR d.created_by ILIKE ? OR d.preceding_doc ILIKE ? OR d.source_table ILIKE ?)");
            for (int i = 0; i < 4; i++) b.add("%" + pg.q() + "%");
        }
        String ws = String.join(" AND ", w);
        List<Object> bb = new ArrayList<>(b);
        bb.add(pg.size()); bb.add(pg.offset());
        List<Map<String, Object>> rows = db.all("""
                SELECT d.*, i.partner_system_name, i.origin_category FROM digital_access_consumption d
                LEFT JOIN sap_interface_registry i ON i.snapshot_id = d.snapshot_id AND i.interface_id = d.interface_id
                WHERE\s""" + ws + " ORDER BY d." + pg.sort() + " " + pg.dir() + " NULLS LAST, d.da_id LIMIT ? OFFSET ?", bb.toArray());
        Map<String, Object> tot = db.first("SELECT COUNT(*) n, SUM(d.raw_unit_count * d.weight_multiplier) gross, SUM(d.weighted_da_units) net FROM digital_access_consumption d WHERE " + ws, b.toArray());
        Map<String, Object> page = pg.pageOf(rows, Db.l(tot.get("n")));
        page.put("aggregates", Json.obj("gross", r2(tot.get("gross")), "net", r2(tot.get("net"))));
        return page;
    }

    /** Full deduplication audit trail of one SAP document incl. its VBFA / AWKEY chain. */
    @GetMapping("/drilldown/{snapshotId}/da/documents/{docNumber}")
    public Map<String, Object> daDocument(AppPrincipal p, @PathVariable long snapshotId, @PathVariable String docNumber) {
        snap(p, snapshotId);
        Map<String, Object> doc = db.first("""
                SELECT d.*, i.partner_system_name, i.origin_category, i.tech_user_name FROM digital_access_consumption d
                LEFT JOIN sap_interface_registry i ON i.snapshot_id = d.snapshot_id AND i.interface_id = d.interface_id
                WHERE d.snapshot_id = ? AND d.sap_doc_number = ? ORDER BY d.da_id LIMIT 1""", snapshotId, docNumber);
        if (doc == null) throw ApiException.notFound("Document");
        List<Map<String, Object>> chain = new ArrayList<>();
        String cur = Db.s(doc.get("preceding_doc"));
        for (int i = 0; cur != null && !cur.isEmpty() && i < 6; i++) {
            Map<String, Object> pr = db.first("""
                    SELECT sap_doc_number, doc_type, created_date, source_table, excluded_reason, weighted_da_units, preceding_doc FROM digital_access_consumption
                    WHERE snapshot_id = ? AND sap_doc_number = ? ORDER BY da_id LIMIT 1""", snapshotId, cur);
            if (pr == null) break;
            chain.add(pr);
            cur = Db.s(pr.get("preceding_doc"));
        }
        List<Map<String, Object>> followers = db.all("""
                SELECT sap_doc_number, doc_type, created_date, source_table, excluded_reason, weighted_da_units FROM digital_access_consumption
                WHERE snapshot_id = ? AND preceding_doc = ? ORDER BY da_id""", snapshotId, docNumber);
        String trail = Db.s(doc.get("audit_trail"));
        return Json.obj("document", Json.with(doc, "audit", Arrays.asList((trail == null ? "" : trail).split(" \\| "))), "precedingChain", chain, "followOnDocuments", followers);
    }
}
