package com.riseopt.persistence;

import com.riseopt.engine.Ingestion;
import com.riseopt.engine.LicenseModel;
import com.riseopt.engine.Model;
import com.riseopt.engine.Model.AuthCheck;
import com.riseopt.engine.Model.AuthRow;
import com.riseopt.engine.Model.ConsolidatedUser;
import com.riseopt.engine.Model.DaAggRow;
import com.riseopt.engine.Model.DaDocument;
import com.riseopt.engine.Model.ExecEntry;
import com.riseopt.engine.Model.InterfaceUser;
import com.riseopt.engine.Model.RoleDef;
import com.riseopt.engine.Model.SnapshotModel;
import com.riseopt.engine.Tier;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Repository;

import java.sql.Connection;
import java.sql.Date;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.Types;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Persists Engine A output into PostgreSQL with JDBC batches and rehydrates the in-memory {@link SnapshotModel} used by
 * Engines B–E (1:1 port of edge/src/repo/snapshotRepo.ts). Snapshots are immutable once READY, so models are cached (LRU).
 */
@Repository
public class SnapshotRepository {
    private final Db db;
    private final int cacheSize;
    private final Map<Long, SnapshotModel> cache;

    public SnapshotRepository(Db db, @Value("${app.model-cache-size:4}") int cacheSize) {
        this.db = db;
        this.cacheSize = Math.max(1, cacheSize);
        this.cache = new LinkedHashMap<>(16, 0.75f, true) {
            @Override protected boolean removeEldestEntry(Map.Entry<Long, SnapshotModel> e) { return size() > SnapshotRepository.this.cacheSize; }
        };
    }

    // ------------------------------------------------------------------ JDBC value helpers
    static void str(PreparedStatement ps, int i, String v) throws SQLException { if (v == null) ps.setNull(i, Types.VARCHAR); else ps.setString(i, v); }
    static void date(PreparedStatement ps, int i, String iso) throws SQLException { if (iso == null || iso.isBlank()) ps.setNull(i, Types.DATE); else ps.setDate(i, Date.valueOf(iso.substring(0, 10))); }
    static void intOrNull(PreparedStatement ps, int i, Integer v) throws SQLException { if (v == null) ps.setNull(i, Types.INTEGER); else ps.setInt(i, v); }
    static java.sql.Array textArray(Connection c, List<String> v) throws SQLException { return c.createArrayOf("text", v.toArray(new String[0])); }

    // ------------------------------------------------------------------ persist
    public void persist(long snapshotId, long tenantId, Ingestion.Result r) {
        SnapshotModel m = r.model();
        db.batch("INSERT INTO sap_roles (snapshot_id, tenant_id, role_name, description, sap_module, is_composite, child_roles, role_fue_tier) VALUES (?,?,?,?,?,?,?,?)",
                new ArrayList<>(m.roles.values()), (ps, x) -> {
                    ps.setLong(1, snapshotId); ps.setLong(2, tenantId); ps.setString(3, x.roleName); str(ps, 4, x.description); ps.setString(5, x.module);
                    ps.setBoolean(6, x.isComposite); ps.setArray(7, textArray(ps.getConnection(), x.children)); ps.setString(8, x.tier.name());
                });
        db.batch("""
                INSERT INTO sap_consolidated_users (snapshot_id, tenant_id, consolidated_user_id, user_name, full_name, email, department, sap_module_primary, mapped_sids,
                  last_logon_date, assigned_fue_tier, assigned_fue_weight, active_usage_fue_tier, active_usage_fue_weight, trimmed_fue_tier, trimmed_fue_weight,
                  is_dormant, execution_count_12m, behavioral_cohort) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                m.users, (ps, u) -> {
                    LicenseModel.Trimmed t = m.trimmed.get(u.id);
                    ps.setLong(1, snapshotId); ps.setLong(2, tenantId); ps.setInt(3, u.id); ps.setString(4, u.userName); str(ps, 5, u.fullName); str(ps, 6, u.email);
                    str(ps, 7, u.department); str(ps, 8, u.modulePrimary); ps.setArray(9, textArray(ps.getConnection(), u.sids)); date(ps, 10, u.lastLogon);
                    ps.setString(11, u.assignedTier.name()); ps.setDouble(12, u.assignedWeight); ps.setString(13, u.activeTier.name()); ps.setDouble(14, u.activeWeight);
                    ps.setString(15, (t == null ? u.assignedTier : t.trimmedTier()).name()); ps.setDouble(16, t == null ? u.assignedWeight : t.trimmedWeight());
                    ps.setBoolean(17, u.dormant); ps.setLong(18, u.executionCount); ps.setString(19, u.cohort);
                });
        db.batch("INSERT INTO sap_excluded_accounts (snapshot_id, tenant_id, user_name, sap_sid, user_type, exclusion_reason, last_logon_date) VALUES (?,?,?,?,?,?,?)",
                r.excluded(), (ps, e) -> {
                    ps.setLong(1, snapshotId); ps.setLong(2, tenantId); ps.setString(3, e.userName()); ps.setString(4, e.sid()); ps.setString(5, e.userType());
                    ps.setString(6, e.reason()); date(ps, 7, e.lastLogon());
                });
        db.batch("INSERT INTO ecc_user_accounts (snapshot_id, tenant_id, consolidated_user_id, user_name, sap_sid, user_type, lic_type, account_status, last_logon_date) VALUES (?,?,?,?,?,?,?,?,?)",
                r.eccAccounts(), (ps, a) -> {
                    ps.setLong(1, snapshotId); ps.setLong(2, tenantId);
                    if (a.userId() == null) ps.setNull(3, java.sql.Types.BIGINT); else ps.setLong(3, a.userId());
                    ps.setString(4, a.userName()); ps.setString(5, a.sid()); ps.setString(6, a.userType()); ps.setString(7, a.licType()); ps.setString(8, a.status());
                    date(ps, 9, a.lastLogon());
                });
        List<AuthRow> rows = new ArrayList<>();
        for (List<AuthRow> rr : m.roleRows.values()) rows.addAll(rr);
        rows.addAll(r.compositeRows());
        db.batch("""
                INSERT INTO role_authorizations (snapshot_id, tenant_id, row_key, role_name, is_composite, source_single_role, auth_object, auth_field, val_low, val_high,
                  classified_tier, is_promoting_auth) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
                rows, (ps, x) -> {
                    ps.setLong(1, snapshotId); ps.setLong(2, tenantId); ps.setInt(3, x.id); ps.setString(4, x.roleName); ps.setBoolean(5, x.isComposite);
                    ps.setString(6, x.sourceSingleRole); ps.setString(7, x.authObject); ps.setString(8, x.authField); ps.setString(9, x.valLow); ps.setString(10, x.valHigh);
                    ps.setString(11, x.tier.name()); ps.setBoolean(12, x.promoting);
                });
        db.batch("INSERT INTO user_role_assignments (snapshot_id, tenant_id, consolidated_user_id, sap_sid, role_name, valid_from, valid_to) VALUES (?,?,?,?,?,?,?)",
                r.assignments(), (ps, a) -> {
                    ps.setLong(1, snapshotId); ps.setLong(2, tenantId); ps.setInt(3, a.userId()); ps.setString(4, a.sid()); ps.setString(5, a.roleName());
                    date(ps, 6, a.validFrom()); date(ps, 7, a.validTo());
                });
        db.batch("INSERT INTO sap_auth_check_defaults (snapshot_id, tenant_id, entry_type, entry_id, auth_object, auth_field, required_val) VALUES (?,?,?,?,?,?,?)",
                r.checkRows(), (ps, c) -> {
                    ps.setLong(1, snapshotId); ps.setLong(2, tenantId); ps.setString(3, c.entryType()); ps.setString(4, c.entryId()); ps.setString(5, c.authObject());
                    ps.setString(6, c.authField()); ps.setString(7, c.value());
                });
        db.batch("""
                INSERT INTO user_execution_logs (snapshot_id, tenant_id, consolidated_user_id, sap_sid, tcode_or_service, entry_type, execution_count, last_used_date)
                VALUES (?,?,?,?,?,?,?,?)""",
                r.execRows(), (ps, e) -> {
                    ps.setLong(1, snapshotId); ps.setLong(2, tenantId); ps.setInt(3, e.userId()); ps.setString(4, e.sid()); ps.setString(5, e.entry());
                    ps.setString(6, e.entryType()); ps.setLong(7, e.count()); date(ps, 8, e.lastUsed());
                });
        db.batch("""
                INSERT INTO sap_interface_registry (snapshot_id, tenant_id, interface_id, tech_user_name, user_type, sap_sid, partner_system_name, origin_category,
                  has_sap_passport, passport_traffic_pct, is_billable_da) VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
                m.interfaces, (ps, i) -> {
                    ps.setLong(1, snapshotId); ps.setLong(2, tenantId); ps.setInt(3, i.id); ps.setString(4, i.userName); ps.setString(5, i.userType); ps.setString(6, i.sid);
                    ps.setString(7, i.partnerSystem); ps.setString(8, i.origin); ps.setBoolean(9, i.hasSapPassport); ps.setDouble(10, i.passportTrafficPct); ps.setBoolean(11, i.isBillable);
                });
        db.batch("""
                INSERT INTO digital_access_consumption (snapshot_id, tenant_id, interface_id, doc_type, sap_doc_number, sap_sid, created_date, created_by, operation,
                  source_table, preceding_doc, raw_unit_count, weight_multiplier, is_downstream_auto, has_sap_passport, excluded_reason, audit_trail)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                r.daDocs(), (ps, d) -> {
                    ps.setLong(1, snapshotId); ps.setLong(2, tenantId); intOrNull(ps, 3, d.interfaceId); ps.setString(4, d.docType); ps.setString(5, d.sapDocNumber);
                    ps.setString(6, d.sid); date(ps, 7, d.createdDate); ps.setString(8, d.createdBy); ps.setString(9, d.operation); ps.setString(10, d.sourceTable);
                    str(ps, 11, d.precedingDoc); ps.setInt(12, d.rawUnitCount); ps.setDouble(13, d.weightMultiplier); ps.setBoolean(14, d.isDownstreamAuto);
                    ps.setBoolean(15, d.hasPassport); str(ps, 16, d.excludedReason); str(ps, 17, d.auditTrail);
                });
    }

    // ------------------------------------------------------------------ load
    public List<Model.Rule> loadRules(String version) {
        List<Model.Rule> out = new ArrayList<>();
        for (Map<String, Object> r : db.all("SELECT rule_id, auth_object, auth_field, val_low, val_high, fue_tier, tier_priority, description FROM fue_classification_ruleset WHERE ruleset_version = ? AND is_active ORDER BY rule_id", version))
            out.add(new Model.Rule(Db.l(r.get("rule_id")), Db.s(r.get("auth_object")), Db.s(r.get("auth_field")), Db.s(r.get("val_low")), Db.s(r.get("val_high")),
                    Tier.parse(Db.s(r.get("fue_tier"))), Db.i(r.get("tier_priority")), Db.s(r.get("description"))));
        return out;
    }

    public static Model.TierWeights weightsOf(Map<String, Object> c) {
        return new Model.TierWeights(Db.d(c.get("developer_weight")), Db.d(c.get("advanced_weight")), Db.d(c.get("core_weight")), Db.d(c.get("self_service_weight")));
    }

    public void evict(long snapshotId) { synchronized (cache) { cache.remove(snapshotId); } }

    /** Contract weights are part of the model: drop all cached models after a contract change. */
    public void evictAll() { synchronized (cache) { cache.clear(); } }

    public SnapshotModel loadModel(long snapshotId) {
        synchronized (cache) {
            SnapshotModel hit = cache.get(snapshotId);
            if (hit != null) return hit;
        }
        SnapshotModel model = readModel(snapshotId);
        synchronized (cache) { cache.put(snapshotId, model); }
        return model;
    }

    SnapshotModel readModel(long snapshotId) {
        Map<String, Object> snap = db.first("""
                SELECT s.*, c.developer_weight, c.advanced_weight, c.core_weight, c.self_service_weight FROM sap_snapshots s
                JOIN landscape_contracts c ON c.contract_id = s.contract_id WHERE s.snapshot_id = ?""", snapshotId);
        if (snap == null) throw new IllegalStateException("Snapshot not found");
        SnapshotModel m = new SnapshotModel();
        m.snapshotId = snapshotId;
        m.weights = weightsOf(snap);
        m.rules = loadRules(Db.s(snap.get("ruleset_version")));
        for (Map<String, Object> r : db.all("SELECT * FROM sap_roles WHERE snapshot_id = ? ORDER BY id", snapshotId)) {
            RoleDef d = new RoleDef(Db.s(r.get("role_name")), Db.s(r.get("description")), Db.s(r.get("sap_module")), Db.b(r.get("is_composite")), Db.strs(r.get("child_roles")));
            d.tier = Tier.parse(Db.s(r.get("role_fue_tier")));
            m.roles.put(d.roleName, d);
        }
        db.jdbc().query("""
                SELECT row_key, role_name, source_single_role, auth_object, auth_field, val_low, val_high, classified_tier, is_promoting_auth
                FROM role_authorizations WHERE snapshot_id = ? AND NOT is_composite ORDER BY row_key""", rs -> {
            AuthRow row = new AuthRow(rs.getInt(1), rs.getString(2), rs.getString(3), false, rs.getString(4), rs.getString(5), rs.getString(6), rs.getString(7),
                    Tier.parse(rs.getString(8)), rs.getBoolean(9));
            m.roleRows.computeIfAbsent(row.roleName, k -> new ArrayList<>()).add(row);
        }, snapshotId);
        db.jdbc().query("SELECT entry_id, auth_object, auth_field, required_val FROM sap_auth_check_defaults WHERE snapshot_id = ? ORDER BY check_id",
                rs -> { m.checks.computeIfAbsent(rs.getString(1), k -> new ArrayList<>()).add(new AuthCheck(rs.getString(2), rs.getString(3), rs.getString(4))); }, snapshotId);
        Map<Integer, ConsolidatedUser> users = new LinkedHashMap<>();
        for (Map<String, Object> u : db.all("SELECT * FROM sap_consolidated_users WHERE snapshot_id = ? ORDER BY consolidated_user_id", snapshotId)) {
            ConsolidatedUser c = new ConsolidatedUser();
            c.id = Db.i(u.get("consolidated_user_id")); c.userName = Db.s(u.get("user_name")); c.fullName = Db.s(u.get("full_name")); c.email = Db.s(u.get("email"));
            c.department = Db.s(u.get("department")); c.modulePrimary = Db.s(u.get("sap_module_primary")); c.sids = new ArrayList<>(Db.strs(u.get("mapped_sids")));
            c.lastLogon = Db.s(u.get("last_logon_date")); c.executionCount = Db.l(u.get("execution_count_12m"));
            c.assignedTier = Tier.parse(Db.s(u.get("assigned_fue_tier"))); c.activeTier = Tier.parse(Db.s(u.get("active_usage_fue_tier")));
            c.assignedWeight = Db.d(u.get("assigned_fue_weight")); c.activeWeight = Db.d(u.get("active_usage_fue_weight"));
            c.dormant = Db.b(u.get("is_dormant")); c.cohort = Db.s(u.get("behavioral_cohort"));
            users.put(c.id, c);
        }
        db.jdbc().query("""
                SELECT consolidated_user_id, role_name FROM user_role_assignments WHERE snapshot_id = ?
                GROUP BY consolidated_user_id, role_name ORDER BY MIN(assignment_id)""", rs -> {
            ConsolidatedUser u = users.get(rs.getInt(1));
            if (u != null && !u.roles.contains(rs.getString(2))) u.roles.add(rs.getString(2));
        }, snapshotId);
        db.jdbc().query("""
                SELECT consolidated_user_id, sap_sid, tcode_or_service, entry_type, execution_count, last_used_date FROM user_execution_logs
                WHERE snapshot_id = ? ORDER BY log_id""", rs -> {
            ConsolidatedUser u = users.get(rs.getInt(1));
            if (u != null) u.exec.add(new ExecEntry(rs.getString(3), rs.getString(4), rs.getLong(5), rs.getDate(6).toLocalDate().toString(), List.of(rs.getString(2))));
        }, snapshotId);
        for (ConsolidatedUser u : users.values()) u.exec = LicenseModel.mergeExec(u.exec);
        m.users = new ArrayList<>(users.values());
        for (Map<String, Object> i : db.all("SELECT * FROM sap_interface_registry WHERE snapshot_id = ? ORDER BY interface_id", snapshotId)) {
            InterfaceUser x = new InterfaceUser();
            x.id = Db.i(i.get("interface_id")); x.userName = Db.s(i.get("tech_user_name")); x.userType = Db.s(i.get("user_type")); x.sid = Db.s(i.get("sap_sid"));
            x.partnerSystem = Db.s(i.get("partner_system_name")); x.origin = Db.s(i.get("origin_category")); x.hasSapPassport = Db.b(i.get("has_sap_passport"));
            x.passportTrafficPct = Db.d(i.get("passport_traffic_pct")); x.isBillable = Db.b(i.get("is_billable_da"));
            m.interfaces.add(x);
        }
        for (Map<String, Object> d : db.all("""
                SELECT interface_id, doc_type, excluded_reason, has_sap_passport, COUNT(*) docs, SUM(weighted_da_units) wu, SUM(raw_unit_count * weight_multiplier) gu,
                  COUNT(DISTINCT created_date) days FROM digital_access_consumption WHERE snapshot_id = ?
                GROUP BY interface_id, doc_type, excluded_reason, has_sap_passport ORDER BY interface_id NULLS FIRST, doc_type, excluded_reason NULLS FIRST, has_sap_passport""", snapshotId))
            m.daAgg.add(new DaAggRow(d.get("interface_id") == null ? null : Db.i(d.get("interface_id")), Db.s(d.get("doc_type")), Db.s(d.get("excluded_reason")),
                    Db.b(d.get("has_sap_passport")), Db.l(d.get("docs")), Db.d(d.get("wu")), Db.d(d.get("gu")), Db.l(d.get("days"))));
        return m;
    }

    /** Snapshot joined with its contract, or null unless it belongs to the tenant. */
    public Map<String, Object> snapshotOfTenant(long tenantId, long snapshotId) {
        return db.first("""
                SELECT s.*, c.contract_name, c.contracted_fue, c.contracted_digital_docs, c.developer_weight, c.advanced_weight, c.core_weight, c.self_service_weight,
                  c.planned_developer_fue, c.planned_advanced_fue, c.planned_core_fue, c.planned_self_service_fue, c.contract_start_date, c.contract_end_date
                FROM sap_snapshots s JOIN landscape_contracts c ON c.contract_id = s.contract_id WHERE s.snapshot_id = ? AND s.tenant_id = ?""", snapshotId, tenantId);
    }

    /** Unused import guard. */
    static Class<?> keep() { return DaDocument.class; }
}
