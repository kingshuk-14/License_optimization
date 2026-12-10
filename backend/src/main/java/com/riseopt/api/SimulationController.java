package com.riseopt.api;

import com.riseopt.engine.AiOptimizer;
import com.riseopt.engine.LicenseModel;
import com.riseopt.engine.Model;
import com.riseopt.engine.Model.AuthRow;
import com.riseopt.engine.Model.ConsolidatedUser;
import com.riseopt.engine.Model.InterfaceUser;
import com.riseopt.engine.Model.SnapshotModel;
import com.riseopt.engine.SimulationEngine;
import com.riseopt.engine.SimulationEngine.Action;
import com.riseopt.engine.SimulationEngine.ActionResult;
import com.riseopt.engine.SimulationEngine.Impact;
import com.riseopt.engine.Tier;
import com.riseopt.persistence.Db;
import com.riseopt.persistence.SnapshotRepository;
import com.riseopt.security.AppPrincipal;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static com.riseopt.engine.Model.round;

/**
 * Engine E — dual simulation API (/api/simulations/**), same contract as edge/src/routes/simulations.ts:
 * manual sandbox scenarios with toggleable granular actions, AI strategy-profile solver, clone-to-manual,
 * Baseline vs Manual vs AI comparison and the PFCG / SU10 remediation runbook (Markdown / CSV).
 */
@RestController
@RequestMapping("/api/simulations")
public class SimulationController {
    static final List<String> ACTION_TYPES = List.of("REMOVE_AUTH_FROM_ROLE", "REASSIGN_USER_COHORT", "LOCK_DORMANT_USER", "ISOLATE_TECHNICAL_USER", "BATCH_CHATTY_INTERFACE");

    private final Db db;
    private final SnapshotRepository repo;
    private final TransactionTemplate tx;

    public SimulationController(Db db, SnapshotRepository repo, TransactionTemplate tx) { this.db = db; this.repo = repo; this.tx = tx; }

    // ------------------------------------------------------------------ helpers
    Map<String, Object> readySnapshot(AppPrincipal p, long id) {
        Map<String, Object> s = repo.snapshotOfTenant(p.tid(), id);
        if (s == null) throw ApiException.notFound("Snapshot");
        if (!"READY".equals(s.get("status"))) throw new ApiException(409, "Snapshot is " + s.get("status"));
        return s;
    }

    Map<String, Object> scenarioOf(AppPrincipal p, long id) {
        Map<String, Object> sc = db.first("SELECT * FROM simulation_scenarios WHERE scenario_id = ? AND tenant_id = ?", id, p.tid());
        if (sc == null) throw ApiException.notFound("Scenario");
        return sc;
    }

    /** Persisted action + its sequence number (exposed as "priority" like the edge API). */
    record Stored(Action action, int seq) {}

    @SuppressWarnings("unchecked")
    List<Stored> actionsOf(long scenarioId) {
        List<Stored> out = new ArrayList<>();
        for (Map<String, Object> r : db.all("SELECT * FROM simulation_actions WHERE scenario_id = ? ORDER BY seq, action_id", scenarioId)) {
            Object params = r.get("params_json");
            Map<String, Object> pm = params instanceof Map<?, ?> m ? (Map<String, Object>) m : new LinkedHashMap<>();
            out.add(new Stored(new Action(Db.l(r.get("action_id")), Db.s(r.get("action_type")), pm, Db.b(r.get("is_enabled")), Db.s(r.get("title")),
                    Db.s(r.get("explanation")), r.get("confidence_score") == null ? null : Db.d(r.get("confidence_score"))), Db.i(r.get("seq"))));
        }
        return out;
    }

    static List<Action> plain(List<Stored> s) { return s.stream().map(Stored::action).toList(); }

    static Map<String, Object> resultJson(ActionResult r) {
        return Json.obj("index", r.index(), "actionType", r.actionType(), "fueSaved", r.fueSaved(), "daUnitsSaved", r.daUnitsSaved(),
                "affectedUserIds", r.affectedUserIds(), "disruptedUserIds", r.disruptedUserIds(), "zeroDisruptionVerified", r.zeroDisruptionVerified(),
                "disruptionNotes", r.disruptionNotes());
    }

    /** Re-runs the scenario through the simulation kernel and persists results on scenario + actions. */
    Map<String, Object> recompute(Map<String, Object> sc) {
        long scenarioId = Db.l(sc.get("scenario_id"));
        SnapshotModel model = repo.loadModel(Db.l(sc.get("snapshot_id")));
        LicenseModel lm = new LicenseModel(model);
        List<Stored> acts = actionsOf(scenarioId);
        Impact impact = SimulationEngine.simulate(lm, plain(acts)).impact();
        tx.executeWithoutResult(s -> {
            List<Object[]> upd = new ArrayList<>();
            for (int i = 0; i < acts.size(); i++) {
                ActionResult r = impact.actions().get(i);
                upd.add(new Object[]{r.fueSaved(), r.daUnitsSaved(), r.affectedUserIds().size(), r.zeroDisruptionVerified(), r.disruptionNotes(), acts.get(i).action().id()});
            }
            if (!upd.isEmpty()) db.jdbc().batchUpdate("UPDATE simulation_actions SET fue_saved = ?, da_units_saved = ?, affected_user_count = ?, zero_disruption_verified = ?, disruption_notes = ? WHERE action_id = ?", upd);
            db.update("""
                    UPDATE simulation_scenarios SET baseline_total_fue = ?, simulated_total_fue = ?, fue_saved = ?, baseline_da_units = ?, simulated_da_units = ?, da_units_saved = ?,
                      disruption_risk_count = ?, updated_at = now() WHERE scenario_id = ?""",
                    impact.baselineFue(), impact.simulatedFue(), impact.fueSaved(), impact.baselineDa(), impact.simulatedDa(), impact.daSaved(), impact.disruptionRiskCount(), scenarioId);
        });
        Map<Integer, String> names = new HashMap<>();
        for (ConsolidatedUser u : model.users) names.put(u.id, u.userName);
        List<Map<String, Object>> actions = new ArrayList<>();
        for (int i = 0; i < acts.size(); i++) {
            Action a = acts.get(i).action();
            ActionResult r = impact.actions().get(i);
            Map<String, Object> res = resultJson(r);
            res.put("affectedUsers", r.affectedUserIds().size());
            res.put("disruptedUsers", r.disruptedUserIds().stream().map(id -> names.getOrDefault(id, String.valueOf(id))).toList());
            actions.add(Json.obj("id", a.id(), "actionType", a.actionType(), "params", a.params(), "enabled", a.enabled(), "priority", acts.get(i).seq(),
                    "explanation", a.explanation(), "confidence", a.confidence(), "title", a.title(), "result", res));
        }
        return Json.obj("impact", impact, "actions", actions);
    }

    Map<String, Object> detail(AppPrincipal p, Map<String, Object> sc) {
        Map<String, Object> r = recompute(sc);
        Map<String, Object> out = Json.obj("scenario", scenarioOf(p, Db.l(sc.get("scenario_id"))));
        out.putAll(r);
        return out;
    }

    static int size(Object o) { return o instanceof List<?> l ? l.size() : 0; }

    @SuppressWarnings("unchecked")
    static Action validateAction(Map<String, Object> b) {
        String type = Db.s(b.get("actionType"));
        if (!ACTION_TYPES.contains(type)) throw ApiException.badRequest("actionType must be one of " + String.join(", ", ACTION_TYPES));
        Map<String, Object> p = b.get("params") instanceof Map<?, ?> m ? new LinkedHashMap<>((Map<String, Object>) m) : new LinkedHashMap<>();
        switch (type) {
            case "REMOVE_AUTH_FROM_ROLE" -> { if (p.get("roleName") == null || !(p.get("rows") instanceof List || p.get("rowIds") instanceof List)) throw ApiException.badRequest("params.roleName and params.rows[] required"); }
            case "REASSIGN_USER_COHORT" -> { if (p.get("fromRole") == null || !(p.get("userIds") instanceof List)) throw ApiException.badRequest("params.fromRole, params.toRole and params.userIds[] required"); }
            case "LOCK_DORMANT_USER" -> { if (size(p.get("userIds")) == 0) throw ApiException.badRequest("params.userIds[] required"); }
            case "ISOLATE_TECHNICAL_USER" -> { if (p.get("interfaceId") == null) throw ApiException.badRequest("params.interfaceId required"); }
            case "BATCH_CHATTY_INTERFACE" -> { if (p.get("interfaceId") == null || p.get("compressionPct") == null) throw ApiException.badRequest("params.interfaceId and params.compressionPct required"); }
            default -> { }
        }
        String title = b.get("title") != null ? Db.s(b.get("title")) : defaultTitle(type, p);
        Double conf = b.get("confidence") == null ? null : Db.d(b.get("confidence"));
        return new Action(null, type, p, !Boolean.FALSE.equals(b.get("enabled")), title, Db.s(b.get("explanation")), conf);
    }

    static String defaultTitle(String t, Map<String, Object> p) {
        return switch (t) {
            case "REMOVE_AUTH_FROM_ROLE" -> "Remove " + size(p.get("rows") != null ? p.get("rows") : p.get("rowIds")) + " auth row(s) from " + p.get("roleName");
            case "REASSIGN_USER_COHORT" -> "Reassign " + size(p.get("userIds")) + " user(s) " + p.get("fromRole") + " → " + (p.get("toRole") == null || "".equals(p.get("toRole")) ? "(remove)" : p.get("toRole"));
            case "LOCK_DORMANT_USER" -> "Lock " + size(p.get("userIds")) + " dormant account(s)";
            case "ISOLATE_TECHNICAL_USER" -> p.get("newOrigin") != null ? "Reclassify interface #" + p.get("interfaceId") + " as " + p.get("newOrigin") : "Isolate shared technical user #" + p.get("interfaceId");
            case "BATCH_CHATTY_INTERFACE" -> "Batch interface #" + p.get("interfaceId") + " (" + p.get("compressionPct") + "% compression)";
            default -> t;
        };
    }

    void insertActions(long scenarioId, List<Action> acts, int startSeq) {
        if (acts.isEmpty()) return;
        List<Object[]> rows = new ArrayList<>();
        for (int i = 0; i < acts.size(); i++) {
            Action a = acts.get(i);
            rows.add(new Object[]{scenarioId, startSeq + i, a.actionType(), a.title() != null ? a.title() : defaultTitle(a.actionType(), a.params()), Db.json(a.params()),
                    a.enabled(), a.explanation(), a.confidence()});
        }
        db.jdbc().batchUpdate("INSERT INTO simulation_actions (scenario_id, seq, action_type, title, params_json, is_enabled, explanation, confidence_score) VALUES (?,?,?,?,?::jsonb,?,?,?)", rows);
    }

    // ------------------------------------------------------------------ workbench (powers the Manual Simulator UI)
    @GetMapping("/workbench/{snapshotId}")
    public Map<String, Object> workbench(AppPrincipal p, @PathVariable long snapshotId) {
        readySnapshot(p, snapshotId);
        SnapshotModel model = repo.loadModel(snapshotId);
        LicenseModel lm = new LicenseModel(model);
        List<LicenseModel.TrimProposal> proposals = lm.trimProposals(model.roleRows);
        Map<String, Integer> members = new HashMap<>();
        for (ConsolidatedUser u : model.users) {
            Set<String> rs = new LinkedHashSet<>(u.roles);
            rs.addAll(lm.expandRoles(u.roles));
            for (String r : rs) members.merge(r, 1, Integer::sum);
        }
        List<Map<String, Object>> roles = new ArrayList<>();
        for (Model.RoleDef r : model.roles.values()) {
            List<Map<String, Object>> promoting = new ArrayList<>();
            if (!r.isComposite) for (AuthRow x : model.roleRows.getOrDefault(r.roleName, List.of())) {
                if (!x.promoting) continue;
                LicenseModel.TrimProposal pr = proposals.stream().filter(pp -> pp.rowId() == x.id).findFirst().orElse(null);
                promoting.add(Json.obj("rowId", x.id, "authObject", x.authObject, "authField", x.authField, "valLow", x.valLow, "valHigh", x.valHigh, "tier", x.tier.name(),
                        "unused", pr != null, "suggestedKeep", pr == null ? null : pr.replaceValues()));
            }
            roles.add(Json.obj("roleName", r.roleName, "description", r.description, "module", r.module, "isComposite", r.isComposite, "children", r.children, "tier", r.tier.name(),
                    "members", members.getOrDefault(r.roleName, 0), "promotingRows", promoting));
        }
        roles.sort(Comparator.comparing((Map<String, Object> x) -> Db.s(x.get("module"))).thenComparing(x -> Db.s(x.get("roleName"))));
        // cohorts: users grouped by (role that drives the ceiling, active tier) where active < assigned
        Map<String, Map<String, Object>> cohorts = new LinkedHashMap<>();
        for (ConsolidatedUser u : model.users) {
            if (u.dormant || "RIGHT_SIZED".equals(u.cohort)) continue;
            String driver = u.roles.stream().filter(r -> model.roles.containsKey(r) && model.roles.get(r).tier == u.assignedTier && !r.contains("ESS")).findFirst().orElse(null);
            if (driver == null) continue;
            Map<String, Object> g = cohorts.computeIfAbsent(driver + "|" + u.activeTier.name(), k -> Json.obj("fromRole", driver, "activeTier", u.activeTier.name(), "userIds", new ArrayList<Integer>()));
            @SuppressWarnings("unchecked") List<Integer> ids = (List<Integer>) g.get("userIds");
            ids.add(u.id);
        }
        List<Map<String, Object>> cohortList = new ArrayList<>();
        for (Map<String, Object> g : cohorts.values()) {
            int n = size(g.get("userIds"));
            if (n == 0) continue;
            String from = Db.s(g.get("fromRole"));
            cohortList.add(Json.with(g, "label", from + " · " + Tier.parse(Db.s(g.get("activeTier"))).label + "-only usage", "users", n,
                    "module", model.roles.containsKey(from) ? model.roles.get(from).module : null));
        }
        cohortList.sort(Comparator.comparingInt((Map<String, Object> x) -> Db.i(x.get("users"))).reversed());
        List<Map<String, Object>> dormant = model.users.stream().filter(u -> u.dormant)
                .sorted(Comparator.comparing((ConsolidatedUser u) -> u.lastLogon == null ? "" : u.lastLogon))
                .map(u -> Json.obj("id", u.id, "userName", u.userName, "fullName", u.fullName, "department", u.department, "lastLogon", u.lastLogon,
                        "assignedTier", u.assignedTier.name(), "assignedWeight", u.assignedWeight, "sids", u.sids)).toList();
        List<Map<String, Object>> interfaces = new ArrayList<>();
        for (InterfaceUser i : model.interfaces) {
            List<Model.DaAggRow> rows = model.daAgg.stream().filter(r -> r.interfaceId() != null && r.interfaceId() == i.id).toList();
            List<Model.DaAggRow> billable = rows.stream().filter(r -> r.excludedReason() == null).toList();
            long docs = billable.stream().mapToLong(Model.DaAggRow::docs).sum(), days = billable.stream().mapToLong(Model.DaAggRow::days).sum();
            interfaces.add(Json.obj("id", i.id, "userName", i.userName, "userType", i.userType, "sid", i.sid, "partnerSystem", i.partnerSystem, "origin", i.origin,
                    "hasSapPassport", i.hasSapPassport, "passportTrafficPct", i.passportTrafficPct, "isBillable", i.isBillable,
                    "netUnits", round(rows.stream().mapToDouble(Model.DaAggRow::weightedUnits).sum(), 2), "grossUnits", round(rows.stream().mapToDouble(Model.DaAggRow::grossUnits).sum(), 2),
                    "billableDocs", docs, "docsPerDay", days > 0 ? round((double) docs / days, 1) : 0, "maxCompressionPct", docs > 0 ? (long) Math.floor((1 - (double) days / docs) * 100) : 0));
        }
        return Json.obj("roles", roles, "dormant", dormant, "interfaces", interfaces, "cohorts", cohortList);
    }

    /** Stateless what-if: evaluates an action list without persisting (live preview). */
    @SuppressWarnings("unchecked")
    @PostMapping("/preview/{snapshotId}")
    public Impact preview(AppPrincipal p, @PathVariable long snapshotId, @RequestBody Map<String, Object> b) {
        readySnapshot(p, snapshotId);
        List<Action> acts = new ArrayList<>();
        if (b.get("actions") instanceof List<?> l) for (Object o : l) if (o instanceof Map<?, ?> m) acts.add(validateAction((Map<String, Object>) m));
        return SimulationEngine.simulate(new LicenseModel(repo.loadModel(snapshotId)), acts).impact();
    }

    // ------------------------------------------------------------------ scenario CRUD
    @GetMapping("/scenarios")
    public List<Map<String, Object>> scenarios(AppPrincipal p, @RequestParam(required = false) Long snapshotId) {
        String base = "SELECT sc.*, (SELECT COUNT(*) FROM simulation_actions a WHERE a.scenario_id = sc.scenario_id) action_count FROM simulation_scenarios sc WHERE tenant_id = ?";
        return snapshotId != null ? db.all(base + " AND snapshot_id = ? ORDER BY scenario_id DESC", p.tid(), snapshotId) : db.all(base + " ORDER BY scenario_id DESC", p.tid());
    }

    @PostMapping("/scenarios")
    public ResponseEntity<Map<String, Object>> createScenario(AppPrincipal p, @RequestBody Map<String, Object> b) {
        long snapshotId = Db.l(b.get("snapshotId"));
        readySnapshot(p, snapshotId);
        String name = b.get("scenarioName") == null || Db.s(b.get("scenarioName")).isBlank()
                ? "Manual Sandbox " + LocalDateTime.now().toString().substring(0, 16).replace('T', ' ') : Db.s(b.get("scenarioName"));
        Map<String, Object> sc = db.first("INSERT INTO simulation_scenarios (tenant_id, snapshot_id, scenario_name, simulation_mode) VALUES (?,?,?, 'MANUAL') RETURNING *", p.tid(), snapshotId, name);
        return ResponseEntity.status(201).body(detail(p, sc));
    }

    @GetMapping("/scenarios/{id}")
    public Map<String, Object> scenario(AppPrincipal p, @PathVariable long id) { return detail(p, scenarioOf(p, id)); }

    @PatchMapping("/scenarios/{id}")
    public Map<String, Object> renameScenario(AppPrincipal p, @PathVariable long id, @RequestBody Map<String, Object> b) {
        Map<String, Object> sc = scenarioOf(p, id);
        if (b.get("scenarioName") != null && !Db.s(b.get("scenarioName")).isBlank())
            db.update("UPDATE simulation_scenarios SET scenario_name = ? WHERE scenario_id = ?", Db.s(b.get("scenarioName")), Db.l(sc.get("scenario_id")));
        return scenarioOf(p, id);
    }

    @DeleteMapping("/scenarios/{id}")
    public Map<String, Object> deleteScenario(AppPrincipal p, @PathVariable long id) {
        scenarioOf(p, id);
        db.update("DELETE FROM simulation_scenarios WHERE scenario_id = ?", id); // actions cascade
        return Json.obj("deleted", id);
    }

    // ------------------------------------------------------------------ manual simulator — granular actions
    @SuppressWarnings("unchecked")
    @PostMapping("/scenarios/{id}/actions")
    public ResponseEntity<Map<String, Object>> addActions(AppPrincipal p, @PathVariable long id, @RequestBody Object body) {
        Map<String, Object> sc = scenarioOf(p, id);
        List<Object> list = body instanceof List<?> l ? new ArrayList<>(l) : List.of(body);
        List<Action> acts = new ArrayList<>();
        for (Object o : list) {
            if (!(o instanceof Map<?, ?> m)) throw ApiException.badRequest("action object expected");
            acts.add(validateAction((Map<String, Object>) m));
        }
        int mx = Db.i(db.first("SELECT COALESCE(MAX(seq), 0) m FROM simulation_actions WHERE scenario_id = ?", id).get("m"));
        insertActions(id, acts, mx + 1);
        return ResponseEntity.status(201).body(detail(p, sc));
    }

    @SuppressWarnings("unchecked")
    @PatchMapping("/scenarios/{id}/actions/{actionId}")
    public Map<String, Object> patchAction(AppPrincipal p, @PathVariable long id, @PathVariable long actionId, @RequestBody Map<String, Object> b) {
        Map<String, Object> sc = scenarioOf(p, id);
        Map<String, Object> a = db.first("SELECT * FROM simulation_actions WHERE action_id = ? AND scenario_id = ?", actionId, id);
        if (a == null) throw ApiException.notFound("Action");
        Map<String, Object> params = b.get("params") instanceof Map<?, ?> m ? (Map<String, Object>) m : null;
        if (params != null) validateAction(Json.obj("actionType", a.get("action_type"), "params", params));
        boolean enabled = b.containsKey("enabled") && b.get("enabled") != null ? Boolean.TRUE.equals(b.get("enabled")) : Db.b(a.get("is_enabled"));
        String title = b.get("title") != null ? Db.s(b.get("title")) : params != null ? defaultTitle(Db.s(a.get("action_type")), params) : Db.s(a.get("title"));
        db.update("UPDATE simulation_actions SET is_enabled = ?, params_json = ?::jsonb, title = ? WHERE action_id = ?",
                enabled, params != null ? Db.json(params) : Db.json(a.get("params_json")), title, actionId);
        return detail(p, sc);
    }

    @DeleteMapping("/scenarios/{id}/actions/{actionId}")
    public Map<String, Object> deleteAction(AppPrincipal p, @PathVariable long id, @PathVariable long actionId) {
        Map<String, Object> sc = scenarioOf(p, id);
        db.update("DELETE FROM simulation_actions WHERE action_id = ? AND scenario_id = ?", actionId, id);
        return detail(p, sc);
    }

    // ------------------------------------------------------------------ AI simulator
    @PostMapping("/ai/run")
    public ResponseEntity<Map<String, Object>> runAi(AppPrincipal p, @RequestBody Map<String, Object> b) {
        AiOptimizer.Profile profile;
        try { profile = AiOptimizer.Profile.valueOf(Db.s(b.get("profile"))); }
        catch (Exception e) { throw ApiException.badRequest("profile must be one of CONSERVATIVE, BALANCED, AGGRESSIVE"); }
        Map<String, Object> snap = readySnapshot(p, Db.l(b.get("snapshotId")));
        long snapshotId = Db.l(snap.get("snapshot_id"));
        Double target = b.get("targetFueReduction") != null && Db.d(b.get("targetFueReduction")) > 0 ? Db.d(b.get("targetFueReduction")) : null;
        AiOptimizer.Plan plan = AiOptimizer.run(new LicenseModel(repo.loadModel(snapshotId)), profile, target, Db.s(snap.get("extraction_date")));
        String name = b.get("scenarioName") != null && !Db.s(b.get("scenarioName")).isBlank() ? Db.s(b.get("scenarioName"))
                : "AI " + profile + " plan" + (target != null ? " (target " + com.riseopt.engine.Fmt.num(target) + " FUE)" : "");
        Map<String, Object> sc = tx.execute(s -> {
            Map<String, Object> row = db.first("""
                    INSERT INTO simulation_scenarios (tenant_id, snapshot_id, scenario_name, simulation_mode, ai_strategy_profile, target_fue_reduction, summary)
                    VALUES (?,?,?, 'AI_AUTO', ?, ?, ?) RETURNING *""", p.tid(), snapshotId, name, profile.name(), target, plan.summary());
            insertActions(Db.l(row.get("scenario_id")), plan.actions(), 1);
            return row;
        });
        Map<String, Object> out = detail(p, sc);
        out.put("summary", plan.summary());
        out.put("candidatesConsidered", plan.candidatesConsidered());
        return ResponseEntity.status(201).body(out);
    }

    /** "Clone AI Plan to Manual Sandbox" — copies all actions into a new editable MANUAL scenario. */
    @PostMapping("/scenarios/{id}/clone")
    public ResponseEntity<Map<String, Object>> clone(AppPrincipal p, @PathVariable long id, @RequestBody(required = false) Map<String, Object> b) {
        Map<String, Object> src = scenarioOf(p, id);
        List<Action> acts = plain(actionsOf(id));
        String name = b != null && b.get("scenarioName") != null && !Db.s(b.get("scenarioName")).isBlank() ? Db.s(b.get("scenarioName"))
                : "Manual fine-tune of \"" + src.get("scenario_name") + "\"";
        String summary = src.get("summary") != null ? "Cloned from " + src.get("scenario_name") + ": " + src.get("summary") : null;
        Map<String, Object> sc = tx.execute(s -> {
            Map<String, Object> row = db.first("""
                    INSERT INTO simulation_scenarios (tenant_id, snapshot_id, scenario_name, simulation_mode, cloned_from_id, summary)
                    VALUES (?,?,?, 'MANUAL', ?, ?) RETURNING *""", p.tid(), Db.l(src.get("snapshot_id")), name, id, summary);
            insertActions(Db.l(row.get("scenario_id")), acts, 1);
            return row;
        });
        return ResponseEntity.status(201).body(detail(p, sc));
    }

    // ------------------------------------------------------------------ comparison — Baseline vs Manual vs AI
    @GetMapping("/compare")
    public Map<String, Object> compare(AppPrincipal p, @RequestParam(required = false) String ids) {
        List<Long> list = ids == null ? List.of() : Arrays.stream(ids.split(",")).map(String::trim).filter(x -> x.matches("\\d+")).map(Long::parseLong).filter(x -> x > 0).limit(4).toList();
        if (list.isEmpty()) throw ApiException.badRequest("ids query parameter required (comma separated scenario ids)");
        List<Map<String, Object>> scs = list.stream().map(i -> scenarioOf(p, i)).toList();
        long snapshotId = Db.l(scs.get(0).get("snapshot_id"));
        if (scs.stream().anyMatch(x -> Db.l(x.get("snapshot_id")) != snapshotId)) throw ApiException.badRequest("All scenarios must belong to the same snapshot");
        Map<String, Object> snap = readySnapshot(p, snapshotId);
        LicenseModel lm = new LicenseModel(repo.loadModel(snapshotId));
        List<Map<String, Object>> results = new ArrayList<>();
        for (Map<String, Object> sc : scs) {
            List<Action> acts = plain(actionsOf(Db.l(sc.get("scenario_id"))));
            Impact impact = SimulationEngine.simulate(lm, acts).impact();
            Map<String, Map<String, Object>> byType = new LinkedHashMap<>();
            for (int i = 0; i < acts.size(); i++) {
                if (!acts.get(i).enabled()) continue;
                ActionResult r = impact.actions().get(i);
                Map<String, Object> t = byType.computeIfAbsent(acts.get(i).actionType(), k -> Json.obj("count", 0, "fue", 0.0, "da", 0.0));
                t.put("count", Db.i(t.get("count")) + 1);
                t.put("fue", round(Db.d(t.get("fue")) + r.fueSaved(), 3));
                t.put("da", round(Db.d(t.get("da")) + r.daUnitsSaved(), 2));
            }
            results.add(Json.obj("scenarioId", sc.get("scenario_id"), "name", sc.get("scenario_name"), "mode", sc.get("simulation_mode"), "profile", sc.get("ai_strategy_profile"),
                    "actionCount", acts.stream().filter(Action::enabled).count(), "simulatedFue", impact.simulatedFue(), "fueSaved", impact.fueSaved(),
                    "simulatedDa", impact.simulatedDa(), "daSaved", impact.daSaved(), "disruptionRiskCount", impact.disruptionRiskCount(),
                    "tiers", impact.tierSimulated(), "daByType", impact.daByTypeSimulated(), "byActionType", byType));
        }
        Impact base = SimulationEngine.simulate(lm, List.of()).impact();
        return Json.obj(
                "snapshot", Json.obj("id", snapshotId, "name", snap.get("snapshot_name"), "contractedFue", snap.get("contracted_fue"), "contractedDigitalDocs", snap.get("contracted_digital_docs")),
                "baseline", Json.obj("name", "Baseline", "simulatedFue", base.baselineFue(), "activeFue", base.baselineActiveFue(), "simulatedDa", base.baselineDa(),
                        "tiers", base.tierBaseline(), "daByType", base.daByTypeBaseline()),
                "scenarios", results);
    }

    // ------------------------------------------------------------------ PFCG / SU10 remediation runbook (Markdown or CSV)
    static List<Integer> ints(Object o) {
        List<Integer> out = new ArrayList<>();
        if (o instanceof List<?> l) for (Object x : l) if (x != null) out.add(x instanceof Number n ? n.intValue() : Integer.parseInt(String.valueOf(x)));
        return out;
    }

    static String csvCell(String v) { return v != null && (v.contains("\"") || v.contains(",") || v.contains("\n")) ? "\"" + v.replace("\"", "\"\"") + "\"" : v == null ? "" : v; }

    @SuppressWarnings("unchecked")
    @GetMapping("/scenarios/{id}/runbook")
    public ResponseEntity<byte[]> runbook(AppPrincipal p, @PathVariable long id, @RequestParam(required = false) String format) {
        Map<String, Object> sc = scenarioOf(p, id);
        boolean csvFmt = "csv".equals(format);
        SnapshotModel model = repo.loadModel(Db.l(sc.get("snapshot_id")));
        LicenseModel lm = new LicenseModel(model);
        List<Action> acts = plain(actionsOf(id)).stream().filter(Action::enabled).toList();
        Impact impact = SimulationEngine.simulate(lm, acts).impact();
        Map<Integer, ConsolidatedUser> users = new HashMap<>();
        for (ConsolidatedUser u : model.users) users.put(u.id, u);
        Map<Integer, InterfaceUser> ifaces = new HashMap<>();
        for (InterfaceUser i : model.interfaces) ifaces.put(i.id, i);
        Map<Integer, AuthRow> allRows = new HashMap<>();
        for (List<AuthRow> rr : model.roleRows.values()) for (AuthRow r : rr) allRows.put(r.id, r);
        List<List<String>> csv = new ArrayList<>();
        csv.add(List.of("Step", "Transaction", "Action", "Object", "Detail", "FUE Saved", "DA Units Saved", "Zero-Disruption", "Notes"));
        List<String> md = new ArrayList<>();
        String mode = Db.s(sc.get("simulation_mode")), profile = Db.s(sc.get("ai_strategy_profile")), scName = Db.s(sc.get("scenario_name"));
        md.add("# SAP License Remediation Runbook — " + scName); md.add("");
        md.add("- **Mode:** " + mode + (profile != null ? " (" + profile + ")" : ""));
        md.add("- **Baseline FUE:** " + num(impact.baselineFue()) + " → **Simulated FUE:** " + num(impact.simulatedFue()) + " (**−" + num(impact.fueSaved()) + " FUE**)");
        md.add("- **Digital Access units:** " + num(impact.baselineDa()) + " → " + num(impact.simulatedDa()) + " (**−" + num(impact.daSaved()) + "**)");
        md.add("- **Disruption risk count:** " + impact.disruptionRiskCount()); md.add("- **Generated:** " + Instant.now()); md.add("");
        md.add("> Execute in DEV → QAS → PRD via transport. Re-run the snapshot extraction after go-live to verify realised savings."); md.add("");
        for (int i = 0; i < acts.size(); i++) {
            Action a = acts.get(i);
            ActionResult r = impact.actions().get(i);
            String step = String.valueOf(i + 1), zd = r.zeroDisruptionVerified() ? "PASSED" : "FAILED";
            Map<String, Object> pm = a.params();
            md.add("## Step " + step + ": " + (a.title() != null ? a.title() : a.actionType())); md.add("");
            if (a.explanation() != null) { md.add("_" + a.explanation() + "_"); md.add(""); }
            md.add("- Savings: **" + num(r.fueSaved()) + " FUE**, **" + num(r.daUnitsSaved()) + " DA units** · Zero-Disruption: **" + zd + "** — " + r.disruptionNotes()); md.add("");
            switch (a.actionType()) {
                case "REMOVE_AUTH_FROM_ROLE" -> {
                    String role = Db.s(pm.get("roleName"));
                    md.add("**PFCG** → role `" + role + "` → *Change Authorization Data* (expert mode \"Read old status and merge with new data\"):"); md.add("");
                    md.add("| Object | Field | Current value | New value |"); md.add("|---|---|---|---|");
                    List<Map<String, Object>> rows = new ArrayList<>();
                    if (pm.get("rows") instanceof List<?> l) { for (Object o : l) if (o instanceof Map<?, ?> m) rows.add((Map<String, Object>) m); }
                    else for (int rid : ints(pm.get("rowIds"))) rows.add(Json.obj("rowId", rid, "keepValues", List.of()));
                    for (Map<String, Object> row : rows) {
                        AuthRow orig = allRows.get(Db.i(row.get("rowId")));
                        String obj = orig != null ? orig.authObject : Db.s(row.get("authObject")), fld = orig != null ? orig.authField : Db.s(row.get("authField"));
                        String low = orig != null ? orig.valLow : String.valueOf(row.getOrDefault("valLow", "")), high = orig != null ? orig.valHigh : String.valueOf(row.getOrDefault("valHigh", ""));
                        String cur = low + (high != null && !high.isEmpty() && !"null".equals(high) ? "–" + high : "");
                        List<String> keep = Db.strs(row.get("keepValues"));
                        String nv = keep.isEmpty() ? "(deactivate field value)" : String.join(", ", keep);
                        md.add("| " + obj + " | " + fld + " | " + cur + " | " + nv + " |");
                        csv.add(List.of(step, "PFCG", "REMOVE_AUTH_FROM_ROLE", role, obj + "-" + fld + " " + cur + " -> " + nv, num(r.fueSaved()), num(r.daUnitsSaved()), zd, r.disruptionNotes()));
                    }
                    md.add(""); md.add("Generate profile, transport role, then run **PFUD** (user master comparison)."); md.add("");
                }
                case "REASSIGN_USER_COHORT" -> {
                    List<String> names = ints(pm.get("userIds")).stream().map(uid -> users.containsKey(uid) ? users.get(uid).userName : String.valueOf(uid)).toList();
                    String to = pm.get("toRole") == null || "".equals(pm.get("toRole")) ? null : Db.s(pm.get("toRole"));
                    md.add("**SU10** (mass maintenance) → Roles tab: remove `" + pm.get("fromRole") + "`" + (to != null ? ", add `" + to + "`" : "") + " for " + names.size() + " users:");
                    md.add(""); md.add("```"); md.add(String.join("\n", names)); md.add("```"); md.add("");
                    for (String n : names) csv.add(List.of(step, "SU10", "REASSIGN_USER_COHORT", n, pm.get("fromRole") + " -> " + (to != null ? to : "(remove)"),
                            num(round(r.fueSaved() / Math.max(1, names.size()), 4)), "0", zd, ""));
                }
                case "LOCK_DORMANT_USER" -> {
                    List<ConsolidatedUser> us = ints(pm.get("userIds")).stream().map(users::get).filter(java.util.Objects::nonNull).toList();
                    md.add("**SU10** → select users → *Lock* (UFLAG 64) and set *Valid through* (GLTGB) = today. Accounts (" + us.size() + "):");
                    md.add(""); md.add("```"); md.add(String.join("\n", us.stream().map(u -> u.userName).toList())); md.add("```"); md.add("");
                    for (ConsolidatedUser u : us) csv.add(List.of(step, "SU10", "LOCK_DORMANT_USER", u.userName, "Last logon " + (u.lastLogon == null ? "never" : u.lastLogon) + "; tier " + u.assignedTier.name(),
                            num(u.assignedWeight), "0", zd, ""));
                }
                case "ISOLATE_TECHNICAL_USER" -> {
                    InterfaceUser iu = ifaces.get(Db.i(pm.get("interfaceId")));
                    String un = iu == null ? "" : iu.userName;
                    String newOrigin = pm.get("newOrigin") == null ? null : Db.s(pm.get("newOrigin"));
                    md.add(newOrigin != null
                            ? "**SU01** → user `" + un + "`: update interface registry origin to **" + newOrigin + "**; attach SAP Passport evidence (SM59 / ST05 traces) for audit."
                            : "**SU01** → create dedicated communication users per origin system (e.g. `" + un + "_ARIBA`, `" + un + "_3P`), **SM59** → repoint RFC destinations, ensure SAP Passport (DSR) headers are forwarded by licensed SAP apps, then lock `" + un + "`.");
                    md.add("");
                    csv.add(List.of(step, newOrigin != null ? "SU01" : "SU01/SM59", "ISOLATE_TECHNICAL_USER", un,
                            newOrigin != null ? "Reclassify " + (iu == null ? "" : iu.origin) + " -> " + newOrigin : "Split shared user (" + (iu == null ? "" : num(iu.passportTrafficPct)) + "% passport traffic)",
                            "0", num(r.daUnitsSaved()), zd, r.disruptionNotes()));
                }
                case "BATCH_CHATTY_INTERFACE" -> {
                    InterfaceUser iu = ifaces.get(Db.i(pm.get("interfaceId")));
                    String un = iu == null ? "" : iu.userName, partner = iu == null ? "" : iu.partnerSystem;
                    md.add("**Integration change** for " + partner + " (`" + un + "`): switch from per-transaction posting to periodic collective documents (target compression "
                            + num(Db.d(pm.get("compressionPct"))) + "%). Adjust middleware iFlow / IDoc packet size (WE20 → \"Collect IDocs\") and schedule **RBDAPP01** batch posting.");
                    md.add("");
                    csv.add(List.of(step, "WE20/RBDAPP01", "BATCH_CHATTY_INTERFACE", un, num(Db.d(pm.get("compressionPct"))) + "% compression", "0", num(r.daUnitsSaved()), zd, r.disruptionNotes()));
                }
                default -> { }
            }
        }
        String fname = "runbook_" + scName.replaceAll("[^A-Za-z0-9]+", "_");
        if (fname.length() > 68) fname = fname.substring(0, 68);
        String body = csvFmt ? String.join("\n", csv.stream().map(r -> String.join(",", r.stream().map(SimulationController::csvCell).toList())).toList()) : String.join("\n", md);
        return ResponseEntity.ok().contentType(MediaType.parseMediaType(csvFmt ? "text/csv; charset=utf-8" : "text/markdown; charset=utf-8"))
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + fname + (csvFmt ? ".csv" : ".md") + "\"").body(body.getBytes(StandardCharsets.UTF_8));
    }

    static String num(double v) { return com.riseopt.engine.Fmt.num(v); }
}
