package com.riseopt.api;

import com.riseopt.engine.Model;
import com.riseopt.persistence.Db;
import com.riseopt.persistence.SnapshotRepository;
import com.riseopt.security.AppPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static com.riseopt.engine.Model.round;

/**
 * ECC → S/4HANA / RISE assessment data (/api/ecc/{snapshotId}), v1.7 — same contract as edge/src/routes/ecc.ts.
 * Returns consolidated users with FUE tiers, every SAP account with its USR06 licence type, technical users,
 * Digital Access per document type and ECC entitlements. The assessment is computed client-side by shared/ecc.ts.
 */
@RestController
@RequestMapping("/api/ecc")
public class EccController {
    private static final List<String> DA_TYPES = List.of("SALES", "INVOICE", "PURCHASE", "SERVICE_MAINT", "MANUFACTURING", "QM", "TIME", "FINANCIAL", "MATERIAL");
    private static final Map<String, String> DA_LABEL = Map.of(
            "SALES", "Sales Documents", "INVOICE", "Invoice Documents", "PURCHASE", "Purchase Documents", "SERVICE_MAINT", "Service & Maintenance",
            "MANUFACTURING", "Manufacturing Documents", "QM", "Quality Management", "TIME", "Time Management",
            "FINANCIAL", "Financial Documents (line items)", "MATERIAL", "Material Documents (line items)");

    private final Db db;
    private final SnapshotRepository repo;

    public EccController(Db db, SnapshotRepository repo) { this.db = db; this.repo = repo; }

    private static Map<String, Object> m(Object... kv) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (int i = 0; i < kv.length; i += 2) out.put((String) kv[i], kv[i + 1]);
        return out;
    }

    @GetMapping("/{snapshotId}")
    public Map<String, Object> data(AppPrincipal p, @PathVariable long snapshotId) {
        Map<String, Object> s = repo.snapshotOfTenant(p.tid(), snapshotId);
        if (s == null) throw ApiException.notFound("Snapshot");
        if (!"READY".equals(s.get("status"))) throw new ApiException(409, "Snapshot is " + s.get("status"));
        long id = snapshotId;
        Object statsObj = s.get("stats_json");
        @SuppressWarnings("unchecked") Map<String, Object> stats = statsObj instanceof Map<?, ?> mm ? (Map<String, Object>) mm : Map.of();

        List<Map<String, Object>> users = new ArrayList<>();
        for (Map<String, Object> u : db.all("""
                SELECT consolidated_user_id, user_name, full_name, department, sap_module_primary, mapped_sids, last_logon_date, assigned_fue_tier, active_usage_fue_tier, trimmed_fue_tier, is_dormant, execution_count_12m
                FROM sap_consolidated_users WHERE snapshot_id = ? ORDER BY consolidated_user_id""", id))
            users.add(m("id", Db.l(u.get("consolidated_user_id")), "userName", u.get("user_name"), "fullName", u.get("full_name"), "department", u.get("department"),
                    "module", u.get("sap_module_primary"), "sids", Db.strs(u.get("mapped_sids")), "lastLogon", u.get("last_logon_date"),
                    "assignedTier", u.get("assigned_fue_tier"), "activeTier", u.get("active_usage_fue_tier"), "trimmedTier", u.get("trimmed_fue_tier"),
                    "dormant", Db.b(u.get("is_dormant")), "executionCount", Db.l(u.get("execution_count_12m"))));

        List<Map<String, Object>> accounts = new ArrayList<>();
        for (Map<String, Object> a : db.all("SELECT consolidated_user_id, user_name, sap_sid, user_type, lic_type, account_status, last_logon_date FROM ecc_user_accounts WHERE snapshot_id = ? ORDER BY account_id", id))
            accounts.add(m("userId", a.get("consolidated_user_id") == null ? null : Db.l(a.get("consolidated_user_id")), "userName", a.get("user_name"), "sid", a.get("sap_sid"),
                    "userType", a.get("user_type"), "licType", a.get("lic_type") == null ? "" : a.get("lic_type"), "status", a.get("account_status"), "lastLogon", a.get("last_logon_date")));

        List<Map<String, Object>> ifaces = new ArrayList<>();
        for (Map<String, Object> i : db.all("SELECT interface_id, tech_user_name, user_type, sap_sid, partner_system_name, origin_category, is_billable_da FROM sap_interface_registry WHERE snapshot_id = ? ORDER BY interface_id", id))
            ifaces.add(m("id", Db.l(i.get("interface_id")), "userName", i.get("tech_user_name"), "userType", i.get("user_type"), "sid", i.get("sap_sid"),
                    "partnerSystem", i.get("partner_system_name"), "origin", i.get("origin_category"), "isBillable", Db.b(i.get("is_billable_da"))));

        List<Map<String, Object>> daRows = db.all("SELECT doc_type, COUNT(*) docs, SUM(raw_unit_count * weight_multiplier) gross, SUM(weighted_da_units) net FROM digital_access_consumption WHERE snapshot_id = ? GROUP BY doc_type", id);
        List<Map<String, Object>> da = new ArrayList<>();
        for (String t : DA_TYPES)
            daRows.stream().filter(x -> t.equals(x.get("doc_type"))).findFirst().ifPresent(x ->
                    da.add(m("docType", t, "label", DA_LABEL.get(t), "docs", Db.l(x.get("docs")), "grossUnits", round(Db.d(x.get("gross")), 2), "netUnits", round(Db.d(x.get("net")), 2))));

        return m(
                "snapshot", m("snapshotId", id, "name", s.get("snapshot_name"), "extractionDate", s.get("extraction_date"), "windowMonths", s.get("usage_window_months"),
                        "rulesetVersion", s.get("ruleset_version"), "sids", stats.getOrDefault("sids", List.of()), "contractName", s.get("contract_name"), "contractedFue", s.get("contracted_fue")),
                "weights", m("DEVELOPER", Db.d(s.get("developer_weight")), "ADVANCED", Db.d(s.get("advanced_weight")), "CORE", Db.d(s.get("core_weight")), "SELF_SERVICE", Db.d(s.get("self_service_weight"))),
                "users", users, "accounts", accounts, "interfaces", ifaces, "digitalAccess", da,
                "entitlements", stats.getOrDefault("eccEntitlements", List.of()));
    }

    /** Unused import guard. */
    static Class<?> keep() { return Model.class; }
}
