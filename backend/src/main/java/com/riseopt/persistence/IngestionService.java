package com.riseopt.persistence;

import com.riseopt.api.ApiException;
import com.riseopt.engine.Catalog;
import com.riseopt.engine.Ingestion;
import com.riseopt.engine.Rulesets;
import com.riseopt.engine.Tier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Engine A orchestration: creates the snapshot row (PROCESSING), runs ingestion + FUE + Digital Access scoring, persists
 * everything in one transaction and flips the snapshot to READY (or FAILED with the error message). Mirrors runIngestion()
 * in edge/src/routes/snapshots.ts.
 */
@Service
public class IngestionService {
    private static final Logger log = LoggerFactory.getLogger(IngestionService.class);
    private final Db db;
    private final SnapshotRepository repo;
    private final TransactionTemplate tx;

    public IngestionService(Db db, SnapshotRepository repo, TransactionTemplate tx) { this.db = db; this.repo = repo; this.tx = tx; }

    /** The V2 migration seeds the ruleset; this re-seeds it from the Java catalog if it is missing (e.g. a new version). */
    public void ensureRuleset() {
        Map<String, Object> n = db.first("SELECT COUNT(*) n FROM fue_classification_ruleset WHERE ruleset_version = ?", Catalog.RULESET_VERSION);
        if (Db.l(n.get("n")) > 0) return;
        Map<Tier, Double> w = Map.of(Tier.DEVELOPER, 2.0, Tier.ADVANCED, 1.0, Tier.CORE, 0.2, Tier.SELF_SERVICE, 1.0 / 30);
        db.batch("""
                INSERT INTO fue_classification_ruleset (ruleset_version, auth_object, auth_field, val_low, val_high, fue_tier, tier_priority, fue_weight, description)
                VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING""", Rulesets.defaultRuleset(), (ps, r) -> {
            ps.setString(1, Catalog.RULESET_VERSION); ps.setString(2, r.authObject()); ps.setString(3, r.authField()); ps.setString(4, r.valLow()); ps.setString(5, r.valHigh());
            ps.setString(6, r.tier().name()); ps.setInt(7, r.tier().priority); ps.setDouble(8, w.get(r.tier())); ps.setString(9, r.description());
        });
    }

    public Map<String, Object> run(long tenantId, Map<String, Object> contract, String name, String extractionDate, int windowMonths,
                                   Map<String, List<Map<String, String>>> tables, String source, Map<String, Object> extraStats) {
        ensureRuleset();
        long sid = Db.l(db.first("""
                INSERT INTO sap_snapshots (tenant_id, contract_id, snapshot_name, extraction_date, usage_window_months, status, source_type, ruleset_version)
                VALUES (?,?,?,?::date,?, 'PROCESSING', ?, ?) RETURNING snapshot_id""",
                tenantId, Db.l(contract.get("contract_id")), name, extractionDate, windowMonths, source, Catalog.RULESET_VERSION).get("snapshot_id"));
        try {
            long t0 = System.currentTimeMillis();
            Ingestion.Result res = Ingestion.ingest(tables, new Ingestion.Options(extractionDate, windowMonths, SnapshotRepository.weightsOf(contract), repo.loadRules(Catalog.RULESET_VERSION)));
            if (res.model().users.isEmpty() && res.model().interfaces.isEmpty())
                throw new IllegalArgumentException("No dialog or technical users found — upload at least USR02 (and AGR_USERS/AGR_1251/SUSG for FUE analysis).");
            Map<String, Object> stats = new LinkedHashMap<>(res.stats());
            stats.putAll(extraStats);
            tx.executeWithoutResult(s -> {
                repo.persist(sid, tenantId, res);
                db.update("UPDATE sap_snapshots SET status = 'READY', stats_json = ?::jsonb WHERE snapshot_id = ?", Db.json(stats), sid);
            });
            log.info("Snapshot {} ({}) ingested in {} ms: {} users, {} DA documents", sid, name, System.currentTimeMillis() - t0, res.model().users.size(), res.daDocs().size());
            return new LinkedHashMap<>(Map.of("snapshotId", sid, "status", "READY", "stats", stats));
        } catch (RuntimeException e) {
            String msg = String.valueOf(e.getMessage());
            db.update("UPDATE sap_snapshots SET status = 'FAILED', error_message = ? WHERE snapshot_id = ?", msg.length() > 1000 ? msg.substring(0, 1000) : msg, sid);
            log.warn("Snapshot {} failed", sid, e);
            throw new ApiException(422, "Ingestion failed: " + msg);
        }
    }
}
