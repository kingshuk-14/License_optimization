package com.riseopt.engine;

import com.riseopt.engine.Model.AuthCheck;
import com.riseopt.engine.Model.AuthRow;
import com.riseopt.engine.Model.ConsolidatedUser;
import com.riseopt.engine.Model.ExecEntry;
import com.riseopt.engine.Model.SnapshotModel;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

/**
 * Engine B — Direct User FUE Engine (Assigned Ceiling vs. 12-Month Active Usage) and the authorization
 * evaluator used by the Zero-Disruption Check and both simulators. 1:1 port of shared/engine.ts.
 */
public final class LicenseModel {

    // ------------------------------------------------------------------ rule index
    public static final class RuleIndex {
        private record R(ValueSet set, Tier tier) {}
        private final Map<String, List<R>> idx = new HashMap<>();

        public RuleIndex(List<Model.Rule> rules) {
            for (Model.Rule r : rules) idx.computeIfAbsent(key(r.authObject(), r.authField()), k -> new ArrayList<>()).add(new R(ValueSet.of(r.valLow(), r.valHigh()), r.tier()));
        }

        /** Highest tier of any rule whose value set intersects the AGR_1251 row (wildcards / ranges). */
        public Tier classify(String obj, String field, String low, String high) {
            List<R> rs = idx.get(key(obj, field));
            if (rs == null) return Tier.NONE;
            ValueSet s = ValueSet.of(low, high);
            Tier t = Tier.NONE;
            for (R r : rs) if (r.tier.priority > t.priority && s.intersects(r.set)) t = r.tier;
            return t;
        }

        /** Highest tier of any rule containing the concrete value. */
        public Tier valueTier(String obj, String field, String v) {
            List<R> rs = idx.get(key(obj, field));
            if (rs == null) return Tier.NONE;
            Tier t = Tier.NONE;
            for (R r : rs) if (r.tier.priority > t.priority && r.set.contains(v)) t = r.tier;
            return t;
        }
    }

    public static String key(String obj, String field) { return obj.toUpperCase(Locale.ROOT) + "|" + field.toUpperCase(Locale.ROOT); }

    public static AuthCheck startAuthCheck(String entryType, String entry) {
        return switch (entryType) {
            case "TCODE" -> new AuthCheck("S_TCODE", "TCD", entry);
            case "FIORI_ODATA" -> new AuthCheck("S_SERVICE", "SRV_NAME", entry);
            case "RFC" -> new AuthCheck("S_RFC", "RFC_NAME", entry);
            // REPORT / WEBDYNPRO (SAM4U BEXDUSE types RE / HT-WDYA): no universal start object - classified via USOBT_C only
            default -> null;
        };
    }

    public record EntryReq(String entry, String entryType, List<AuthCheck> reqs, Tier tier) {}
    public record TrimProposal(String roleName, int rowId, String authObject, String authField, String valLow, String valHigh,
                               Tier tierBefore, Tier tierAfter, String kind, List<String> usedValues, List<String> replaceValues) {}
    public record Trimmed(Tier trimmedTier, double trimmedWeight, List<String> unauthorized) {}
    public record UserEval(Tier tier, Set<String> authorized, List<String> unauthorized, Set<String> display, Tier activeTier) {}
    public record BaselineResult(Map<Integer, Trimmed> perUser, List<TrimProposal> proposals, Map<String, Tier> roleTiers) {}

    // ------------------------------------------------------------------ row index helpers
    public static Map<String, List<AuthRow>> buildRowIdx(List<AuthRow> rows) {
        Map<String, List<AuthRow>> m = new LinkedHashMap<>();
        for (AuthRow r : rows) m.computeIfAbsent(key(r.authObject, r.authField), k -> new ArrayList<>()).add(r);
        return m;
    }

    public static List<AuthRow> coveringRows(Map<String, List<AuthRow>> idx, AuthCheck c) {
        List<AuthRow> a = idx.get(key(c.authObject(), c.authField()));
        if (a == null) return List.of();
        List<AuthRow> out = new ArrayList<>();
        for (AuthRow r : a) if (r.set().contains(c.value())) out.add(r);
        return out;
    }

    public static boolean isAuthorized(Map<String, List<AuthRow>> idx, EntryReq req) {
        for (AuthCheck c : req.reqs()) {
            List<AuthRow> a = idx.get(key(c.authObject(), c.authField()));
            if (a == null) return false;
            boolean any = false;
            for (AuthRow r : a) if (r.set().contains(c.value())) { any = true; break; }
            if (!any) return false;
        }
        return true;
    }

    public static Set<String> displayObjects(Map<String, List<AuthRow>> idx) {
        Set<String> out = new LinkedHashSet<>();
        for (Map.Entry<String, List<AuthRow>> e : idx.entrySet()) {
            if (!e.getKey().endsWith("|ACTVT")) continue;
            for (AuthRow r : e.getValue()) if (r.set().contains("03")) { out.add(e.getKey().split("\\|")[0]); break; }
        }
        return out;
    }

    public static Tier rowsTier(List<AuthRow> rows) {
        Tier t = Tier.NONE;
        for (AuthRow r : rows) if (r.tier.priority > t.priority) t = r.tier;
        return t;
    }

    // ------------------------------------------------------------------ model
    public final SnapshotModel snap;
    public final RuleIndex ruleIdx;
    private final Map<String, EntryReq> reqCache = new HashMap<>();
    private int nextSyntheticId = -1;

    public LicenseModel(SnapshotModel snap) {
        this.snap = snap;
        this.ruleIdx = new RuleIndex(snap.rules);
    }

    public synchronized int newRowId() { return nextSyntheticId--; }

    public synchronized EntryReq entryReq(String entry, String entryType) {
        String k = entryType + ":" + entry;
        EntryReq r = reqCache.get(k);
        if (r != null) return r;
        List<AuthCheck> reqs = new ArrayList<>();
        AuthCheck sa = startAuthCheck(entryType, entry);
        if (sa != null) reqs.add(sa);
        for (AuthCheck c : snap.checks.getOrDefault(entry.toUpperCase(Locale.ROOT), List.of())) if (!reqs.contains(c)) reqs.add(c);
        Tier tier = Tier.NONE;
        for (AuthCheck c : reqs) tier = Tier.max(tier, ruleIdx.valueTier(c.authObject(), c.authField(), c.value()));
        r = new EntryReq(entry, entryType, reqs, tier);
        reqCache.put(k, r);
        return r;
    }

    /** Expands top-level roles (composites → single roles) into the ordered set of single roles. */
    public List<String> expandRoles(List<String> roles) {
        Set<String> out = new LinkedHashSet<>();
        for (String r : roles) walk(r, 0, out);
        return new ArrayList<>(out);
    }

    private void walk(String r, int depth, Set<String> out) {
        Model.RoleDef def = snap.roles.get(r);
        if (def != null && def.isComposite && depth < 5) { for (String c : def.children) walk(c, depth + 1, out); }
        else out.add(r);
    }

    public List<AuthRow> effectiveRows(List<String> roles, Map<String, List<AuthRow>> roleRows) {
        List<AuthRow> out = new ArrayList<>();
        for (String s : expandRoles(roles)) {
            List<AuthRow> rr = roleRows.get(s);
            if (rr != null) out.addAll(rr);
        }
        return out;
    }

    public Tier roleTier(String role, Map<String, List<AuthRow>> roleRows) { return rowsTier(effectiveRows(List.of(role), roleRows)); }

    public UserEval evalUser(ConsolidatedUser u, List<String> roles, Map<String, List<AuthRow>> roleRows) {
        List<AuthRow> rows = effectiveRows(roles, roleRows);
        Map<String, List<AuthRow>> idx = buildRowIdx(rows);
        Tier tier = rowsTier(rows);
        Set<String> authorized = new LinkedHashSet<>();
        List<String> unauthorized = new ArrayList<>();
        Tier active = Tier.NONE;
        for (ExecEntry e : u.exec) {
            if (e.count <= 0) continue;
            EntryReq req = entryReq(e.entry, e.entryType);
            if (isAuthorized(idx, req)) { authorized.add(e.entry); active = Tier.max(active, req.tier()); }
            else unauthorized.add(e.entry);
        }
        if (active.priority > tier.priority) active = tier;
        return new UserEval(tier, authorized, unauthorized, displayObjects(idx), active);
    }

    /** Per-row concrete values used by role members within the 12-month footprint. */
    public Map<AuthRow, Set<String>> rowUsage(Map<String, List<AuthRow>> roleRows, Map<Integer, List<String>> userRoles) {
        Map<AuthRow, Set<String>> usage = new HashMap<>();
        for (ConsolidatedUser u : snap.users) {
            if (u.executionCount <= 0) continue;
            List<String> roles = userRoles != null && userRoles.containsKey(u.id) ? userRoles.get(u.id) : u.roles;
            Map<String, List<AuthRow>> idx = buildRowIdx(effectiveRows(roles, roleRows));
            for (ExecEntry e : u.exec) {
                if (e.count <= 0) continue;
                EntryReq req = entryReq(e.entry, e.entryType);
                List<List<AuthRow>> covering = new ArrayList<>();
                boolean ok = true;
                for (AuthCheck c : req.reqs()) {
                    List<AuthRow> cr = coveringRows(idx, c);
                    if (cr.isEmpty()) { ok = false; break; }
                    covering.add(cr);
                }
                if (!ok) continue;
                for (int i = 0; i < req.reqs().size(); i++) {
                    String v = req.reqs().get(i).value().toUpperCase(Locale.ROOT);
                    for (AuthRow r : covering.get(i)) usage.computeIfAbsent(r, k -> new LinkedHashSet<>()).add(v);
                }
            }
        }
        return usage;
    }

    /** Dead / over-broad promoting authorizations per single role (usage-proven trim proposals). */
    public List<TrimProposal> trimProposals(Map<String, List<AuthRow>> roleRows, Map<Integer, List<String>> userRoles) {
        Map<AuthRow, Set<String>> usage = rowUsage(roleRows, userRoles);
        List<TrimProposal> out = new ArrayList<>();
        for (Map.Entry<String, List<AuthRow>> e : roleRows.entrySet()) {
            for (AuthRow r : e.getValue()) {
                if (r.tier.priority < Tier.CORE.priority) continue;
                List<String> used = new ArrayList<>(new TreeSet<>(usage.getOrDefault(r, Set.of())));
                boolean isActvt = r.authField.equalsIgnoreCase("ACTVT");
                Set<String> keep = new LinkedHashSet<>(used);
                if (isActvt && r.set().contains("03")) keep.add("03");
                List<String> replace = new ArrayList<>(new TreeSet<>(keep));
                Tier after = Tier.NONE;
                for (String v : replace) after = Tier.max(after, ruleIdx.valueTier(r.authObject, r.authField, v));
                if (after.priority >= r.tier.priority) continue;
                out.add(new TrimProposal(e.getKey(), r.id, r.authObject, r.authField, r.valLow, r.valHigh, r.tier, after,
                        replace.isEmpty() ? "REMOVE" : "NARROW", used, replace));
            }
        }
        return out;
    }

    public List<TrimProposal> trimProposals(Map<String, List<AuthRow>> roleRows) { return trimProposals(roleRows, null); }

    /** Applies trim proposals to a copy of the role rows. */
    public Map<String, List<AuthRow>> applyTrims(Map<String, List<AuthRow>> roleRows, List<TrimProposal> proposals) {
        Map<String, Map<Integer, TrimProposal>> byRole = new LinkedHashMap<>();
        for (TrimProposal p : proposals) byRole.computeIfAbsent(p.roleName(), k -> new HashMap<>()).put(p.rowId(), p);
        Map<String, List<AuthRow>> out = new LinkedHashMap<>(roleRows);
        for (Map.Entry<String, Map<Integer, TrimProposal>> e : byRole.entrySet()) {
            List<AuthRow> next = new ArrayList<>();
            for (AuthRow r : roleRows.getOrDefault(e.getKey(), List.of())) {
                TrimProposal p = e.getValue().get(r.id);
                if (p == null) { next.add(r); continue; }
                for (String v : p.replaceValues()) next.add(makeRow(r, v, ""));
            }
            out.put(e.getKey(), next);
        }
        return out;
    }

    public AuthRow makeRow(AuthRow base, String low, String high) {
        Tier tier = ruleIdx.classify(base.authObject, base.authField, low, high);
        return new AuthRow(newRowId(), base.roleName, base.sourceSingleRole, base.isComposite, base.authObject, base.authField, low, high, tier, tier.priority >= Tier.CORE.priority);
    }

    /** Full baseline: assigned ceiling, active footprint, usage-trimmed ceiling and behavioral cohorts. */
    public BaselineResult computeAll() {
        Map<String, List<AuthRow>> roleRows = snap.roleRows;
        Model.TierWeights w = snap.weights;
        List<TrimProposal> proposals = trimProposals(roleRows);
        Map<String, List<AuthRow>> trimmedRows = applyTrims(roleRows, proposals);
        Map<Integer, Trimmed> perUser = new LinkedHashMap<>();
        for (ConsolidatedUser u : snap.users) {
            UserEval ev = evalUser(u, u.roles, roleRows);
            u.assignedTier = ev.tier();
            u.assignedWeight = w.of(ev.tier());
            u.dormant = u.executionCount <= 0;
            u.activeTier = u.dormant ? Tier.NONE : ev.activeTier();
            u.activeWeight = w.of(u.activeTier);
            Tier trimmedTier = u.dormant ? u.assignedTier : rowsTier(effectiveRows(u.roles, trimmedRows));
            Tier tt = trimmedTier.priority < u.activeTier.priority ? u.activeTier : trimmedTier;
            perUser.put(u.id, new Trimmed(tt, w.of(tt), ev.unauthorized()));
            u.cohort = cohortOf(u.dormant, u.assignedTier, u.activeTier);
        }
        Map<String, Tier> roleTiers = new LinkedHashMap<>();
        for (String r : snap.roles.keySet()) roleTiers.put(r, roleTier(r, roleRows));
        return new BaselineResult(perUser, proposals, roleTiers);
    }

    public static String cohortOf(boolean dormant, Tier assigned, Tier active) {
        if (dormant) return "DORMANT";
        if (active == assigned || active.priority >= assigned.priority) return "RIGHT_SIZED";
        return switch (active) {
            case ADVANCED -> "ADVANCED_ONLY";
            case CORE -> "CORE_ONLY";
            default -> "SELF_SERVICE_ONLY";
        };
    }

    public static List<ExecEntry> mergeExec(List<ExecEntry> entries) {
        Map<String, ExecEntry> m = new LinkedHashMap<>();
        for (ExecEntry e : entries) {
            String up = e.entry.toUpperCase(Locale.ROOT);
            String k = e.entryType + ":" + up;
            ExecEntry p = m.get(k);
            if (p == null) m.put(k, new ExecEntry(up, e.entryType, e.count, e.lastUsed, e.sids));
            else {
                p.count += e.count;
                if (e.lastUsed.compareTo(p.lastUsed) > 0) p.lastUsed = e.lastUsed;
                for (String s : e.sids) if (!p.sids.contains(s)) p.sids.add(s);
            }
        }
        return new ArrayList<>(m.values());
    }
}
