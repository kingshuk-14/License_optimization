package com.riseopt.engine;

import com.riseopt.engine.LicenseModel.EntryReq;
import com.riseopt.engine.Model.AuthRow;
import com.riseopt.engine.Model.ConsolidatedUser;
import com.riseopt.engine.Model.DaAggRow;
import com.riseopt.engine.Model.ExecEntry;
import com.riseopt.engine.Model.InterfaceUser;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static com.riseopt.engine.Model.round;

/**
 * Engine E (kernel) — shared by the Manual Simulator and the AI Simulator. Applies an ordered list of actions to a
 * sandbox copy of the snapshot, recomputes user-level cross-role FUE ceilings and Digital Access totals and runs the
 * Zero-Disruption Check (all 12-month executed T-Codes stay authorized, ACTVT 03 display intact). Port of shared/simulate.ts.
 */
public final class SimulationEngine {
    private SimulationEngine() {}

    /** One simulation action (persisted as simulation_actions.params_json). */
    public record Action(Long id, String actionType, Map<String, Object> params, boolean enabled, String title, String explanation, Double confidence) {
        public Action withId(Long newId) { return new Action(newId, actionType, params, enabled, title, explanation, confidence); }
    }

    public record ActionResult(int index, String actionType, double fueSaved, double daUnitsSaved, List<Integer> affectedUserIds,
                               List<Integer> disruptedUserIds, boolean zeroDisruptionVerified, String disruptionNotes) {}

    public record TierCell(int users, double fue) {}

    public record Impact(double baselineFue, double simulatedFue, double fueSaved, double baselineActiveFue, double baselineDa, double simulatedDa,
                         double daSaved, int disruptionRiskCount, Map<String, TierCell> tierBaseline, Map<String, TierCell> tierSimulated,
                         Map<String, Double> daByTypeBaseline, Map<String, Double> daByTypeSimulated, List<ActionResult> actions) {}

    record Applied(List<Integer> affected, List<Integer> disrupted, String notes, boolean verified) {}

    record DaAggPlus(Integer interfaceId, String docType, boolean structural, String reason, boolean passport, long docs, double units, long days) {}

    record Footprint(Set<String> auth, Set<String> display) {}

    // ------------------------------------------------------------------ param helpers
    static String str(Map<String, Object> p, String k) { Object v = p.get(k); return v == null ? null : String.valueOf(v); }
    static List<Integer> ints(Object o) {
        List<Integer> out = new ArrayList<>();
        if (o instanceof List<?> l) for (Object x : l) if (x instanceof Number n) out.add(n.intValue()); else if (x != null) out.add(Integer.parseInt(String.valueOf(x)));
        return out;
    }
    static List<String> strs(Object o) {
        List<String> out = new ArrayList<>();
        if (o instanceof List<?> l) for (Object x : l) if (x != null) out.add(String.valueOf(x));
        return out;
    }
    static double num(Object o, double def) {
        if (o instanceof Number n) return n.doubleValue();
        if (o == null) return def;
        try { return Double.parseDouble(String.valueOf(o)); } catch (NumberFormatException e) { return def; }
    }

    // ------------------------------------------------------------------ state
    public static final class State {
        public final LicenseModel m;
        public final Map<String, List<AuthRow>> roleRows;
        public final Map<Integer, List<String>> userRoles = new LinkedHashMap<>();
        public final Set<Integer> locked = new LinkedHashSet<>();
        public final Map<Integer, String> originOverride = new HashMap<>();
        public final Set<Integer> isolated = new HashSet<>();
        public final Map<Integer, Double> batching = new HashMap<>();
        public final Map<Integer, Tier> userTier = new HashMap<>();

        public State(LicenseModel m) {
            this.m = m;
            this.roleRows = new LinkedHashMap<>(m.snap.roleRows);
            for (ConsolidatedUser u : m.snap.users) { userRoles.put(u.id, new ArrayList<>(u.roles)); userTier.put(u.id, u.assignedTier); }
        }

        List<String> rolesOf(int id) { return userRoles.getOrDefault(id, List.of()); }

        public List<ConsolidatedUser> membersOfSingleRole(String role) {
            List<ConsolidatedUser> out = new ArrayList<>();
            for (ConsolidatedUser u : m.snap.users) if (!locked.contains(u.id) && m.expandRoles(rolesOf(u.id)).contains(role)) out.add(u);
            return out;
        }

        public double totalFue() {
            double t = 0;
            for (ConsolidatedUser u : m.snap.users) if (!locked.contains(u.id)) t += m.snap.weights.of(userTier.getOrDefault(u.id, Tier.NONE));
            return t;
        }

        public Map<String, TierCell> tierBreakdown() {
            Map<String, int[]> users = new LinkedHashMap<>();
            Map<String, Double> fue = new LinkedHashMap<>();
            for (Tier t : Tier.LICENSE_TIERS) { users.put(t.name(), new int[]{0}); fue.put(t.name(), 0.0); }
            for (ConsolidatedUser u : m.snap.users) {
                if (locked.contains(u.id)) continue;
                Tier t = userTier.getOrDefault(u.id, Tier.NONE);
                if (t == Tier.NONE) continue;
                users.get(t.name())[0]++;
                fue.put(t.name(), fue.get(t.name()) + m.snap.weights.of(t));
            }
            Map<String, TierCell> out = new LinkedHashMap<>();
            for (Tier t : Tier.LICENSE_TIERS) out.put(t.name(), new TierCell(users.get(t.name())[0], round(fue.get(t.name()), 3)));
            return out;
        }

        public List<DaAggPlus> daAgg() {
            List<DaAggPlus> out = new ArrayList<>();
            for (DaAggRow r : m.snap.daAgg) {
                boolean structural = "DOWNSTREAM_FOLLOW_ON".equals(r.excludedReason()) || "NON_CREATE_OPERATION".equals(r.excludedReason());
                out.add(new DaAggPlus(r.interfaceId(), r.docType(), structural, r.excludedReason(), r.passport(), r.docs(), r.grossUnits(), r.days()));
            }
            return out;
        }

        String ifaceOrigin(InterfaceUser i) {
            String o = originOverride.getOrDefault(i.id, i.origin);
            if ("MIXED".equals(o) && isolated.contains(i.id)) return "NON_SAP_3RD_PARTY";
            return o;
        }

        public Map<String, Double> daByType() {
            Map<String, Double> out = new LinkedHashMap<>();
            for (String t : Model.DA_DOC_TYPES) out.put(t, 0.0);
            Map<Integer, InterfaceUser> ifaces = new HashMap<>();
            for (InterfaceUser i : m.snap.interfaces) ifaces.put(i.id, i);
            for (DaAggPlus r : daAgg()) {
                if (r.structural()) continue;
                InterfaceUser iface = r.interfaceId() != null ? ifaces.get(r.interfaceId()) : null;
                String reason = iface != null ? DigitalAccessEngine.originExclusion(ifaceOrigin(iface), r.passport()) : r.reason();
                if (reason != null) continue;
                double comp = iface != null ? batching.getOrDefault(iface.id, 0.0) : 0.0;
                out.put(r.docType(), out.get(r.docType()) + r.units() * (1 - comp));
            }
            for (String t : Model.DA_DOC_TYPES) out.put(t, round(out.get(t), 2));
            return out;
        }

        public double totalDa() {
            double s = 0;
            for (double v : daByType().values()) s += v;
            return round(s, 2);
        }

        void recomputeUsers(List<ConsolidatedUser> users) {
            for (ConsolidatedUser u : users) userTier.put(u.id, LicenseModel.rowsTier(m.effectiveRows(rolesOf(u.id), roleRows)));
        }

        Map<Integer, Footprint> footprint(List<ConsolidatedUser> users) {
            Map<Integer, Footprint> out = new HashMap<>();
            for (ConsolidatedUser u : users) {
                Map<String, List<AuthRow>> idx = LicenseModel.buildRowIdx(m.effectiveRows(rolesOf(u.id), roleRows));
                Set<String> auth = new LinkedHashSet<>();
                for (ExecEntry e : u.exec) {
                    if (e.count <= 0) continue;
                    EntryReq req = m.entryReq(e.entry, e.entryType);
                    if (LicenseModel.isAuthorized(idx, req)) auth.add(e.entry);
                }
                out.put(u.id, new Footprint(auth, LicenseModel.displayObjects(idx)));
            }
            return out;
        }

        record Verify(List<Integer> disrupted, List<String> notes) {}

        Verify verify(List<ConsolidatedUser> users, Map<Integer, Footprint> before) {
            Map<Integer, Footprint> after = footprint(users);
            List<Integer> disrupted = new ArrayList<>();
            List<String> notes = new ArrayList<>();
            for (ConsolidatedUser u : users) {
                Footprint b = before.get(u.id), a = after.get(u.id);
                List<String> lostT = new ArrayList<>(), lostD = new ArrayList<>();
                for (String x : b.auth()) if (!a.auth().contains(x)) lostT.add(x);
                for (String x : b.display()) if (!a.display().contains(x)) lostD.add(x);
                if (!lostT.isEmpty() || !lostD.isEmpty()) {
                    disrupted.add(u.id);
                    if (notes.size() < 8) {
                        String s = u.userName + ": " + (lostT.isEmpty() ? "" : "loses " + String.join(", ", lostT.subList(0, Math.min(4, lostT.size()))))
                                + (!lostT.isEmpty() && !lostD.isEmpty() ? "; " : "")
                                + (lostD.isEmpty() ? "" : "loses ACTVT 03 on " + String.join(", ", lostD.subList(0, Math.min(3, lostD.size()))));
                        notes.add(s);
                    }
                }
            }
            return new Verify(disrupted, notes);
        }
    }

    // ------------------------------------------------------------------ action application
    @SuppressWarnings("unchecked")
    static Applied apply(State st, Action a) {
        LicenseModel m = st.m;
        Map<Integer, ConsolidatedUser> byId = new HashMap<>();
        for (ConsolidatedUser u : m.snap.users) byId.put(u.id, u);
        Map<String, Object> p = a.params() == null ? Map.of() : a.params();
        switch (a.actionType()) {
            case "REMOVE_AUTH_FROM_ROLE" -> {
                String role = str(p, "roleName");
                record Change(int rowId, List<String> keep) {}
                List<Change> changes = new ArrayList<>();
                if (p.get("rows") instanceof List<?> rows) {
                    for (Object o : rows) if (o instanceof Map<?, ?> mm) changes.add(new Change((int) num(mm.get("rowId"), 0), strs(mm.get("keepValues"))));
                } else {
                    boolean keepDisplay = Boolean.TRUE.equals(p.get("keepDisplay"));
                    for (int id : ints(p.get("rowIds"))) changes.add(new Change(id, keepDisplay ? List.of("03") : List.of()));
                }
                List<ConsolidatedUser> users = st.membersOfSingleRole(role);
                Map<Integer, Footprint> before = st.footprint(users);
                List<AuthRow> next = new ArrayList<>();
                for (AuthRow r : st.roleRows.getOrDefault(role, List.of())) {
                    Change ch = null;
                    for (Change c : changes) if (c.rowId() == r.id) { ch = c; break; }
                    if (ch == null) { next.add(r); continue; }
                    for (String v : ch.keep()) next.add(m.makeRow(r, v, ""));
                }
                st.roleRows.put(role, next);
                st.recomputeUsers(users);
                State.Verify v = st.verify(users, before);
                return new Applied(users.stream().map(u -> u.id).toList(), v.disrupted(),
                        v.notes().isEmpty() ? "All 12-month executed T-Codes and ACTVT 03 display access remain authorized." : String.join(" • ", v.notes()), v.disrupted().isEmpty());
            }
            case "REASSIGN_USER_COHORT" -> {
                String from = str(p, "fromRole");
                String to = p.get("toRole") == null ? "" : str(p, "toRole");
                List<Integer> ids = new ArrayList<>();
                for (int id : ints(p.get("userIds"))) if (!st.locked.contains(id)) ids.add(id);
                List<ConsolidatedUser> users = new ArrayList<>();
                for (int id : ids) if (byId.containsKey(id)) users.add(byId.get(id));
                Map<Integer, Footprint> before = st.footprint(users);
                for (ConsolidatedUser u : users) {
                    List<String> rs = new ArrayList<>();
                    for (String r : st.rolesOf(u.id)) if (!r.equals(from)) rs.add(r);
                    if (!to.isEmpty() && !rs.contains(to)) rs.add(to);
                    st.userRoles.put(u.id, rs);
                }
                st.recomputeUsers(users);
                State.Verify v = st.verify(users, before);
                return new Applied(ids, v.disrupted(), v.notes().isEmpty()
                        ? "All " + users.size() + " users keep every executed T-Code after moving " + from + " → " + (to.isEmpty() ? "(removed)" : to) + "."
                        : String.join(" • ", v.notes()), v.disrupted().isEmpty());
            }
            case "LOCK_DORMANT_USER" -> {
                List<Integer> ids = ints(p.get("userIds"));
                List<Integer> active = new ArrayList<>();
                for (int id : ids) { ConsolidatedUser u = byId.get(id); if (u != null && u.executionCount > 0) active.add(id); }
                st.locked.addAll(ids);
                String notes;
                if (!active.isEmpty()) {
                    List<String> names = new ArrayList<>();
                    for (int id : active.subList(0, Math.min(5, active.size()))) names.add(byId.get(id).userName);
                    notes = active.size() + " selected user(s) executed transactions in the last 12 months: " + String.join(", ", names);
                } else notes = "All " + ids.size() + " accounts have zero dialog executions in the 12-month window (SU10 lock + validity end-date).";
                return new Applied(ids, active, notes, active.isEmpty());
            }
            case "ISOLATE_TECHNICAL_USER" -> {
                int id = (int) num(p.get("interfaceId"), -1);
                InterfaceUser iface = null;
                for (InterfaceUser i : m.snap.interfaces) if (i.id == id) iface = i;
                if (iface == null) return new Applied(List.of(), List.of(), "Unknown interface", false);
                String newOrigin = str(p, "newOrigin");
                if (newOrigin != null && !newOrigin.isEmpty() && !newOrigin.equals(iface.origin)) st.originOverride.put(id, newOrigin);
                else st.isolated.add(id);
                boolean risky = "INTERNAL_BATCH".equals(newOrigin) || ("LICENSED_SAP_APP".equals(newOrigin) && !iface.hasSapPassport);
                return new Applied(List.of(), List.of(), risky
                        ? "Reclassifying " + iface.userName + " as " + newOrigin + " is not evidenced by SAP Passport headers — audit risk."
                        : "Split " + iface.userName + " into dedicated per-origin communication users; SAP Passport traffic (" + Fmt.num(iface.passportTrafficPct) + "%) becomes attributable.", !risky);
            }
            case "BATCH_CHATTY_INTERFACE" -> {
                int id = (int) num(p.get("interfaceId"), -1);
                double want = Math.max(0, Math.min(100, num(p.get("compressionPct"), 0))) / 100;
                long docs = 0, days = 0;
                for (DaAggPlus r : st.daAgg()) if (r.interfaceId() != null && r.interfaceId() == id && !r.structural()) { docs += r.docs(); days += r.days(); }
                double maxComp = docs > 0 ? Math.max(0, 1 - (double) days / docs) : 0;
                st.batching.put(id, Math.min(want, 1));
                boolean ok = want <= maxComp + 1e-9;
                return new Applied(List.of(), List.of(), ok
                        ? "Compression " + Math.round(want * 100) + "% ≤ feasible " + Math.round(maxComp * 100) + "% (min. one consolidated document per active day & type)."
                        : "Requested " + Math.round(want * 100) + "% exceeds feasible " + Math.round(maxComp * 100) + "% daily consolidation — business disruption risk.", ok);
            }
            default -> throw new IllegalArgumentException("Unknown action type " + a.actionType());
        }
    }

    public record SimResult(Impact impact, State state) {}

    public static SimResult simulate(LicenseModel m, List<Action> actions) {
        State st = new State(m);
        double baselineFue = round(st.totalFue(), 3);
        double baselineDa = st.totalDa();
        Map<String, TierCell> tierBaseline = st.tierBreakdown();
        Map<String, Double> daByTypeBaseline = st.daByType();
        List<ActionResult> results = new ArrayList<>();
        Set<Integer> disruptedAll = new LinkedHashSet<>();
        double prevFue = baselineFue, prevDa = baselineDa;
        for (int index = 0; index < actions.size(); index++) {
            Action a = actions.get(index);
            if (!a.enabled()) {
                results.add(new ActionResult(index, a.actionType(), 0, 0, List.of(), List.of(), true, "Disabled"));
                continue;
            }
            Applied r = apply(st, a);
            double fue = round(st.totalFue(), 3), da = st.totalDa();
            disruptedAll.addAll(r.disrupted());
            results.add(new ActionResult(index, a.actionType(), round(prevFue - fue, 3), round(prevDa - da, 2), r.affected(), r.disrupted(),
                    r.verified() && r.disrupted().isEmpty(), r.notes()));
            prevFue = fue;
            prevDa = da;
        }
        double simulatedFue = round(st.totalFue(), 3);
        double simulatedDa = st.totalDa();
        double activeSum = 0;
        for (ConsolidatedUser u : m.snap.users) activeSum += u.activeWeight;
        long riskActions = results.stream().filter(r -> !r.zeroDisruptionVerified() && r.disruptedUserIds().isEmpty() && !"Disabled".equals(r.disruptionNotes())).count();
        Impact impact = new Impact(baselineFue, simulatedFue, round(baselineFue - simulatedFue, 3), round(activeSum, 3), baselineDa, simulatedDa,
                round(baselineDa - simulatedDa, 2), disruptedAll.size() + (int) riskActions, tierBaseline, st.tierBreakdown(), daByTypeBaseline, st.daByType(), results);
        return new SimResult(impact, st);
    }
}
