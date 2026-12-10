package com.riseopt.engine;

import com.riseopt.engine.Model.DaDocument;
import com.riseopt.engine.Model.InterfaceUser;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/**
 * Engine C — SAP Digital Access (indirect document licensing) & deduplication. Port of shared/da.ts.
 * <ol>
 *   <li>Count initial CREATE operations only</li>
 *   <li>Suppress downstream follow-on documents (VBFA preceding document / BKPF-AWKEY chains)</li>
 *   <li>Exempt licensed SAP applications carrying an SAP Passport header</li>
 *   <li>Flag MIXED shared technical users (not attributable → billable until isolated)</li>
 * </ol>
 * v1.4: the same document extracted from two tables (VBAK + CDHDR insert, duplicate BKPF rows) is counted once;
 * identity is {@link RawDaDoc#docKey()} (see {@link DaKeys}), FI documents keyed by company code + number + year.
 */
public final class DigitalAccessEngine {
    private DigitalAccessEngine() {}

    public record RawDaDoc(String docType, String sapDocNumber, String sid, String createdDate, String createdBy, String operation,
                           String sourceTable, String precedingDoc, int rawUnitCount, boolean passport, String partner,
                           String docKey, List<String> precedingKeys) {
        public RawDaDoc(String docType, String sapDocNumber, String sid, String createdDate, String createdBy, String operation,
                        String sourceTable, String precedingDoc, int rawUnitCount, boolean passport, String partner) {
            this(docType, sapDocNumber, sid, createdDate, createdBy, operation, sourceTable, precedingDoc, rawUnitCount, passport, partner, null, null);
        }
        /** Canonical identity; default SID|sourceTable|number (no cross-table dedup). */
        public String key() { return docKey != null ? docKey : sid + "|" + sourceTable + "|" + DaKeys.alpha(sapDocNumber); }
        public List<String> prevKeys() {
            if (precedingKeys != null) return precedingKeys;
            return precedingDoc == null || precedingDoc.isEmpty() ? List.of() : List.of(DaKeys.bareKey(sid, precedingDoc));
        }
        boolean isCreate() { return operation.equalsIgnoreCase("CREATE"); }
    }

    public static final class Stats {
        public long total, creates, followOn, passportExempt, batchExempt, billable, mixedFlagged, duplicates;
        public Map<String, Object> toMap() {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("total", total); m.put("creates", creates); m.put("followOn", followOn); m.put("passportExempt", passportExempt);
            m.put("batchExempt", batchExempt); m.put("billable", billable); m.put("mixedFlagged", mixedFlagged);
            m.put("duplicates", duplicates);
            return m;
        }
    }

    public record Result(List<DaDocument> docs, Stats stats) {}

    /** Origin-level exclusion (rules 3 & 4) for a document that survived the structural rules. */
    public static String originExclusion(String origin, boolean passport) {
        return switch (origin) {
            case "LICENSED_SAP_APP" -> "SAP_APP_PASSPORT";
            case "INTERNAL_BATCH" -> "INTERNAL_BATCH";
            case "MIXED" -> null;
            default -> passport ? "SAP_APP_PASSPORT" : null;
        };
    }

    /** Scores document creations of interface users (dialog-user documents are covered by Named-User FUE). */
    public static Result score(List<RawDaDoc> raw, List<InterfaceUser> interfaces, String windowStart, String windowEnd) {
        Map<String, InterfaceUser> byUser = new LinkedHashMap<>();
        for (InterfaceUser i : interfaces) byUser.put(i.userName.toUpperCase(Locale.ROOT), i);
        Map<String, InterfaceUser> byPartner = new LinkedHashMap<>();
        for (InterfaceUser i : interfaces) byPartner.put(i.partnerSystem.toUpperCase(Locale.ROOT), i);
        Set<String> created = new HashSet<>();
        Map<String, Integer> winner = new HashMap<>();
        Map<String, List<String>> dupSources = new HashMap<>();
        for (int i = 0; i < raw.size(); i++) {
            RawDaDoc d = raw.get(i);
            if (!d.isCreate()) continue;
            String k = d.key();
            created.add(k);
            created.add(DaKeys.bareKey(d.sid(), d.sapDocNumber()));
            Integer w = winner.get(k);
            if (w == null) { winner.put(k, i); continue; }
            RawDaDoc loser = d;
            if (raw.get(w).sourceTable().equals("CDHDR") && !d.sourceTable().equals("CDHDR")) { loser = raw.get(w); winner.put(k, i); }
            dupSources.computeIfAbsent(k, x -> new ArrayList<>()).add(loser.sourceTable());
        }

        Stats stats = new Stats();
        List<DaDocument> docs = new ArrayList<>();
        int id = 1;
        for (int i = 0; i < raw.size(); i++) {
            RawDaDoc d = raw.get(i);
            if (d.createdDate().compareTo(windowStart) < 0 || d.createdDate().compareTo(windowEnd) > 0) continue;
            InterfaceUser iface = byUser.get(d.createdBy().toUpperCase(Locale.ROOT));
            if (iface == null && d.partner() != null) iface = byPartner.get(d.partner().toUpperCase(Locale.ROOT));
            if (iface == null) continue;
            String key = d.key();
            if (d.isCreate() && winner.get(key) != i) { stats.duplicates++; continue; }
            stats.total++;
            double mult = Model.daMultiplier(d.docType());
            List<String> trail = new ArrayList<>();
            trail.add(d.sourceTable() + " " + d.sapDocNumber() + " created " + d.createdDate() + " by " + d.createdBy() + " (" + iface.partnerSystem + ", " + iface.origin + ")");
            List<String> dups = dupSources.get(key);
            if (d.isCreate() && dups != null) trail.add("Dedup: same document also extracted from " + String.join(", ", dups) + " → counted once");
            String structural = null;
            if (!d.isCreate()) {
                structural = "NON_CREATE_OPERATION";
                trail.add("Rule 1: operation " + d.operation() + " is not an initial CREATE → not counted");
            } else {
                stats.creates++;
                String self = DaKeys.bareKey(d.sid(), d.sapDocNumber());
                if (d.prevKeys().stream().anyMatch(p -> !p.equals(key) && !p.equals(self) && created.contains(p))) {
                    structural = "DOWNSTREAM_FOLLOW_ON";
                    trail.add("Rule 2: follow-on of " + d.precedingDoc() + " (VBFA/AWKEY chain) → suppressed");
                }
            }
            String reason = structural;
            if (reason == null) {
                reason = originExclusion(iface.origin, d.passport());
                if ("SAP_APP_PASSPORT".equals(reason)) trail.add("Rule 3: licensed SAP application" + (d.passport() ? " with SAP Passport header" : "") + " → exempt");
                else if ("INTERNAL_BATCH".equals(reason)) trail.add("Internal batch job scheduled by licensed named user → not Digital Access");
                else if ("MIXED".equals(iface.origin)) {
                    trail.add("Rule 4: MIXED shared technical user" + (d.passport() ? " (passport present but not attributable)" : "") + " → billable, isolate user");
                    stats.mixedFlagged++;
                } else trail.add("Billable: " + d.rawUnitCount() + " unit(s) × " + Fmt.num(mult));
            }
            if ("DOWNSTREAM_FOLLOW_ON".equals(reason)) stats.followOn++;
            if ("SAP_APP_PASSPORT".equals(reason)) stats.passportExempt++;
            if ("INTERNAL_BATCH".equals(reason)) stats.batchExempt++;
            if (reason == null) stats.billable++;
            int units = ("FINANCIAL".equals(d.docType()) || "MATERIAL".equals(d.docType())) ? Math.max(1, d.rawUnitCount()) : 1;
            DaDocument doc = new DaDocument();
            doc.id = id++;
            doc.docType = d.docType();
            doc.sapDocNumber = d.sapDocNumber();
            doc.sid = d.sid();
            doc.createdDate = d.createdDate();
            doc.createdBy = d.createdBy().toUpperCase(Locale.ROOT);
            doc.interfaceId = iface.id;
            doc.operation = d.operation().toUpperCase(Locale.ROOT);
            doc.sourceTable = d.sourceTable();
            doc.precedingDoc = d.precedingDoc();
            doc.rawUnitCount = units;
            doc.weightMultiplier = mult;
            doc.isDownstreamAuto = "DOWNSTREAM_FOLLOW_ON".equals(structural);
            doc.hasPassport = d.passport();
            doc.excludedReason = reason;
            doc.weightedUnits = reason != null ? 0 : units * mult;
            doc.auditTrail = String.join(" | ", trail);
            docs.add(doc);
        }
        return new Result(docs, stats);
    }
}
