package com.riseopt.engine;

import com.riseopt.engine.LicenseModel.EntryReq;
import com.riseopt.engine.LicenseModel.TrimProposal;
import com.riseopt.engine.Model.AuthRow;
import com.riseopt.engine.Model.ConsolidatedUser;
import com.riseopt.engine.Model.ExecEntry;
import com.riseopt.engine.Model.InterfaceUser;
import com.riseopt.engine.Model.RoleDef;
import com.riseopt.engine.SimulationEngine.Action;
import com.riseopt.engine.SimulationEngine.Impact;

import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static com.riseopt.engine.Model.round;

/**
 * Engine E (AI) — deterministic, explainable optimization solver over the snapshot's real usage footprint
 * (USOBT_C/TSTCA check surfaces × SUSG/ST03N executions) and Digital Access logs. Every candidate action is
 * replayed through the simulation kernel, so savings are exact and each action carries a Zero-Disruption verdict.
 * Port of shared/ai.ts.
 */
public final class AiOptimizer {
    private AiOptimizer() {}

    public enum Profile { CONSERVATIVE, BALANCED, AGGRESSIVE }

    record Rules(int dormantMinDays, int trimMinActiveMembers, boolean allowReassign, boolean allowRoleRemoval, int reassignMinCohort,
                 boolean isolateMixed, double batchShare, double minConfidence) {}

    static Rules rules(Profile p) {
        return switch (p) {
            case CONSERVATIVE -> new Rules(180, 5, false, false, 99999, false, 0, 0.9);
            case BALANCED -> new Rules(90, 2, true, false, 3, true, 0.5, 0.75);
            case AGGRESSIVE -> new Rules(0, 0, true, true, 1, true, 0.9, 0.5);
        };
    }

    public record Plan(Profile profile, Double targetFue, List<Action> actions, Impact impact, String summary, int candidatesConsidered) {}

    private static final class Candidate {
        final int group; final String actionType; final Map<String, Object> params; final String title; final String explanation; final double confidence;
        double estSaving; double daSaving;
        Candidate(int group, String actionType, Map<String, Object> params, String title, String explanation, double confidence) {
            this.group = group; this.actionType = actionType; this.params = params; this.title = title; this.explanation = explanation; this.confidence = confidence;
        }
        Action toAction() { return new Action(null, actionType, params, true, title, explanation, confidence); }
    }

    static long daysBetween(String a, String b) {
        if (a == null) return 99999;
        return ChronoUnit.DAYS.between(LocalDate.parse(a), LocalDate.parse(b));
    }

    private static Map<String, Object> map(Object... kv) {
        Map<String, Object> m = new LinkedHashMap<>();
        for (int i = 0; i < kv.length; i += 2) m.put((String) kv[i], kv[i + 1]);
        return m;
    }

    public static Plan run(LicenseModel m, Profile profile, Double targetFue, String asOf) {
        Rules R = rules(profile);
        List<Candidate> candidates = new ArrayList<>();

        // 1. Dormant accounts
        List<ConsolidatedUser> dormant = new ArrayList<>();
        for (ConsolidatedUser u : m.snap.users) if (u.dormant && daysBetween(u.lastLogon, asOf) >= R.dormantMinDays() && u.assignedWeight > 0) dormant.add(u);
        if (!dormant.isEmpty()) {
            double fue = 0;
            for (ConsolidatedUser u : dormant) fue += u.assignedWeight;
            candidates.add(new Candidate(1, "LOCK_DORMANT_USER", map("userIds", dormant.stream().map(u -> u.id).toList()),
                    "Lock " + dormant.size() + " dormant dialog accounts",
                    dormant.size() + " consolidated users recorded zero dialog executions in SUSG/ST03N across all SIDs during the 12-month window"
                            + (R.dormantMinDays() > 0 ? " and have not logged on for ≥ " + R.dormantMinDays() + " days" : "")
                            + ". Locking them (SU10: UFLAG=64 + GLTGB end-date) releases " + Fmt.num(round(fue, 2)) + " assigned FUE with no operational impact.", 0.97));
        }

        // 2. Usage-proven authorization trims per single role
        SimulationEngine.State st0 = new SimulationEngine.State(m);
        List<TrimProposal> proposals = m.trimProposals(m.snap.roleRows);
        Map<String, List<TrimProposal>> byRole = new LinkedHashMap<>();
        for (TrimProposal p : proposals) byRole.computeIfAbsent(p.roleName(), k -> new ArrayList<>()).add(p);
        for (Map.Entry<String, List<TrimProposal>> e : byRole.entrySet()) {
            String role = e.getKey();
            List<TrimProposal> ps = e.getValue();
            List<ConsolidatedUser> members = st0.membersOfSingleRole(role);
            long activeMembers = members.stream().filter(u -> u.executionCount > 0).count();
            if (activeMembers < R.trimMinActiveMembers()) continue;
            boolean keepsDisplay = ps.stream().allMatch(p -> p.replaceValues().contains("03") || "REMOVE".equals(p.kind()));
            double conf = Math.min(0.98, 0.7 + Math.min(activeMembers, 30) / 100.0 + (keepsDisplay ? 0.05 : 0));
            if (conf < R.minConfidence()) continue;
            Tier before = LicenseModel.rowsTier(m.snap.roleRows.getOrDefault(role, List.of()));
            List<String> descParts = new ArrayList<>();
            for (TrimProposal p : ps.subList(0, Math.min(4, ps.size())))
                descParts.add(p.authObject() + "-" + p.authField() + " " + p.valLow() + (p.valHigh().isEmpty() ? "" : "–" + p.valHigh()) + " → "
                        + (p.replaceValues().isEmpty() ? "removed" : String.join(",", p.replaceValues())));
            List<Map<String, Object>> rows = new ArrayList<>();
            for (TrimProposal p : ps) rows.add(map("rowId", p.rowId(), "keepValues", p.replaceValues(), "authObject", p.authObject(), "authField", p.authField(), "valLow", p.valLow(), "valHigh", p.valHigh()));
            candidates.add(new Candidate(2, "REMOVE_AUTH_FROM_ROLE", map("roleName", role, "rows", rows),
                    "Trim " + ps.size() + " unused promoting auth" + (ps.size() > 1 ? "s" : "") + " in " + role,
                    "None of the " + members.size() + " holders of " + role + " (" + activeMembers + " active) executed a T-Code/OData service/RFC whose USOBT_C check surface needs these "
                            + before.label + "-tier values in 12 months. Narrowing to the proven values (" + String.join("; ", descParts) + (ps.size() > 4 ? "; …" : "") + ") keeps ACTVT 03 display intact.",
                    round(conf, 2)));
        }

        // 3. Cohort reassignments to lower-FUE roles (evaluated on the trimmed landscape)
        if (R.allowReassign()) {
            Map<String, List<AuthRow>> trimmed = m.applyTrims(m.snap.roleRows, proposals);
            Map<String, Tier> roleTier = new HashMap<>();
            for (String r : m.snap.roles.keySet()) roleTier.put(r, LicenseModel.rowsTier(m.effectiveRows(List.of(r), trimmed)));
            List<RoleDef> roleList = new ArrayList<>(m.snap.roles.values());
            record Group(String from, String to, List<Integer> users) {}
            Map<String, Group> groups = new LinkedHashMap<>();
            for (ConsolidatedUser u : m.snap.users) {
                if (u.dormant || u.roles.isEmpty()) continue;
                List<AuthRow> curRows = m.effectiveRows(u.roles, trimmed);
                Tier curTier = LicenseModel.rowsTier(curRows);
                if (curTier.priority <= u.activeTier.priority) continue;
                Map<String, List<AuthRow>> idx0 = LicenseModel.buildRowIdx(curRows);
                List<EntryReq> needed = new ArrayList<>();
                for (ExecEntry e : u.exec) {
                    if (e.count <= 0) continue;
                    EntryReq req = m.entryReq(e.entry, e.entryType);
                    if (LicenseModel.isAuthorized(idx0, req)) needed.add(req);
                }
                String bestFrom = null, bestTo = null;
                Tier bestTier = null;
                for (String from : u.roles) {
                    if (roleTier.get(from) != curTier) continue;
                    RoleDef fromDef = m.snap.roles.get(from);
                    String fromModule = fromDef == null ? null : fromDef.module;
                    List<String> options = new ArrayList<>();
                    for (RoleDef r : roleList)
                        if (r.module.equals(fromModule) && !r.roleName.equals(from) && !u.roles.contains(r.roleName)
                                && roleTier.getOrDefault(r.roleName, Tier.NONE).priority < curTier.priority) options.add(r.roleName);
                    if (R.allowRoleRemoval()) options.add("");
                    for (String to : options) {
                        List<String> nr = new ArrayList<>();
                        for (String r : u.roles) if (!r.equals(from)) nr.add(r);
                        if (!to.isEmpty()) nr.add(to);
                        List<AuthRow> rows = m.effectiveRows(nr, trimmed);
                        Tier t = LicenseModel.rowsTier(rows);
                        if (t.priority >= curTier.priority) continue;
                        Map<String, List<AuthRow>> idx = LicenseModel.buildRowIdx(rows);
                        boolean all = true;
                        for (EntryReq req : needed) if (!LicenseModel.isAuthorized(idx, req)) { all = false; break; }
                        if (!all) continue;
                        if (bestTier == null || t.priority < bestTier.priority || (t.priority == bestTier.priority && bestTo.isEmpty() && !to.isEmpty())) {
                            bestFrom = from; bestTo = to; bestTier = t;
                        }
                    }
                }
                if (bestTier != null) {
                    String k = bestFrom + ">" + bestTo;
                    final String bf = bestFrom, bt = bestTo;
                    groups.computeIfAbsent(k, kk -> new Group(bf, bt, new ArrayList<>())).users().add(u.id);
                }
            }
            for (Group g : groups.values()) {
                int n = g.users().size();
                if (n < R.reassignMinCohort()) continue;
                double conf = Math.min(0.95, 0.65 + Math.min(n, 25) / 100.0);
                if (conf < R.minConfidence()) continue;
                boolean hasTo = !g.to().isEmpty();
                candidates.add(new Candidate(3, "REASSIGN_USER_COHORT", map("fromRole", g.from(), "toRole", g.to(), "userIds", g.users()),
                        hasTo ? "Move " + n + " users " + g.from() + " → " + g.to() : "Remove unused role " + g.from() + " from " + n + " users",
                        hasTo ? n + " users hold " + g.from() + " but their entire 12-month execution footprint is covered by " + g.to() + " ("
                                + roleTier.getOrDefault(g.to(), Tier.NONE).label + " tier). Replacing the role lowers each user's cross-role FUE ceiling while every executed T-Code remains authorized."
                                : n + " users never exercised anything exclusive to " + g.from() + "; their other roles cover all executions. Removing the assignment lowers their FUE ceiling.",
                        round(conf, 2)));
            }
        }

        // 4. Digital Access: isolate MIXED shared technical users
        if (R.isolateMixed()) {
            for (InterfaceUser i : m.snap.interfaces) {
                if (!"MIXED".equals(i.origin) || !i.hasSapPassport) continue;
                candidates.add(new Candidate(4, "ISOLATE_TECHNICAL_USER", map("interfaceId", i.id), "Isolate shared technical user " + i.userName,
                        i.userName + " is shared by " + i.partnerSystem + ". " + Fmt.num(i.passportTrafficPct) + "% of its document creations carry SAP Passport headers from licensed SAP applications, "
                                + "but SAP cannot attribute shared-user traffic. Splitting into dedicated per-origin communication users makes that traffic exempt.", 0.86));
            }
        }

        // 5. Digital Access: batch chatty 3rd-party interfaces
        if (R.batchShare() > 0) {
            List<SimulationEngine.DaAggPlus> agg = st0.daAgg();
            for (InterfaceUser i : m.snap.interfaces) {
                if (!"NON_SAP_3RD_PARTY".equals(i.origin) && !"UNATTENDED_RPA".equals(i.origin)) continue;
                long docs = 0, days = 0;
                for (SimulationEngine.DaAggPlus r : agg) if (r.interfaceId() != null && r.interfaceId() == i.id && !r.structural() && r.reason() == null) { docs += r.docs(); days += r.days(); }
                if (docs < 500 || days == 0 || (double) docs / days < 4) continue;
                double feasible = 1 - (double) days / docs;
                int pct = (int) Math.floor(feasible * R.batchShare() * 100);
                if (pct < 10) continue;
                candidates.add(new Candidate(5, "BATCH_CHATTY_INTERFACE", map("interfaceId", i.id, "compressionPct", pct),
                        "Batch " + i.partnerSystem + " postings (" + pct + "% compression)",
                        i.partnerSystem + " (" + i.userName + ") creates " + Fmt.num(round((double) docs / days, 1)) + " documents per active day. Consolidating into periodic collective documents "
                                + "(e.g. daily summary orders / collective invoices) can compress up to " + Math.round(feasible * 100) + "%; this plan applies " + pct + "%.",
                        profile == Profile.AGGRESSIVE ? 0.62 : 0.8));
            }
        }

        // 6. Exact savings via replay, then target-driven selection
        List<Candidate> ordered = new ArrayList<>(candidates);
        ordered.sort(Comparator.comparingInt(c -> c.group));
        Impact full = SimulationEngine.simulate(m, ordered.stream().map(Candidate::toAction).toList()).impact();
        List<Candidate> selected = new ArrayList<>();
        for (int i = 0; i < ordered.size(); i++) {
            Candidate c = ordered.get(i);
            c.estSaving = full.actions().get(i).fueSaved();
            c.daSaving = full.actions().get(i).daUnitsSaved();
            if (full.actions().get(i).zeroDisruptionVerified() && (c.estSaving > 0.0001 || c.daSaving > 0.0001)) selected.add(c);
        }
        if (targetFue != null && targetFue > 0) {
            List<Candidate> fueActs = new ArrayList<>(selected.stream().filter(c -> c.estSaving > 0).toList());
            fueActs.sort((a, b) -> Double.compare(b.confidence * 10 + b.estSaving / 50, a.confidence * 10 + a.estSaving / 50));
            Set<Candidate> keep = new HashSet<>();
            double acc = 0;
            for (Candidate c : fueActs) { if (acc >= targetFue) break; keep.add(c); acc += c.estSaving; }
            selected = new ArrayList<>(selected.stream().filter(c -> keep.contains(c) || c.estSaving <= 0).toList());
        }
        List<Action> finalActions = selected.stream().map(Candidate::toAction).toList();
        Impact fin = SimulationEngine.simulate(m, finalActions).impact();
        String reached = targetFue != null && targetFue > 0
                ? (fin.fueSaved() >= targetFue ? " — target reached" : " — target of " + Fmt.num(targetFue) + " FUE not fully reachable without disruption") : "";
        String summary = profile + " plan: " + finalActions.size() + " zero-disruption actions save " + Fmt.num(fin.fueSaved()) + " FUE ("
                + Fmt.num(round(fin.baselineFue() != 0 ? fin.fueSaved() / fin.baselineFue() * 100 : 0, 1)) + "%) and " + Fmt.num(fin.daSaved()) + " Digital Access units" + reached + ".";
        return new Plan(profile, targetFue, finalActions, fin, summary, candidates.size());
    }
}
