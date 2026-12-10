package com.riseopt.engine;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * In-memory snapshot model shared by Engines B–E (mirrors shared/types.ts of the edge stack).
 * Collections are insertion-ordered so results are deterministic and identical to the TypeScript engines.
 */
public final class Model {
    private Model() {}

    public static final List<String> DA_DOC_TYPES = List.of("SALES", "INVOICE", "PURCHASE", "SERVICE_MAINT", "MANUFACTURING", "QM", "TIME", "FINANCIAL", "MATERIAL");
    public static final Map<String, String> DA_DOC_LABEL = Map.of(
            "SALES", "Sales Documents", "INVOICE", "Invoice Documents", "PURCHASE", "Purchase Documents",
            "SERVICE_MAINT", "Service & Maintenance", "MANUFACTURING", "Manufacturing Documents", "QM", "Quality Management",
            "TIME", "Time Management", "FINANCIAL", "Financial Documents (line items)", "MATERIAL", "Material Documents (line items)");
    public static final Map<String, String> COHORT_LABEL = Map.of(
            "DORMANT", "Dormant (0 executions)", "RIGHT_SIZED", "Right-Sized", "ADVANCED_ONLY", "Advanced-Only Usage",
            "CORE_ONLY", "Core-Only Usage", "SELF_SERVICE_ONLY", "Self-Service-Only Usage");

    /** SAP Digital Access multiplier: 1.0 per document for types 1–7, 0.2 per line item for Financial & Material. */
    public static double daMultiplier(String docType) { return "FINANCIAL".equals(docType) || "MATERIAL".equals(docType) ? 0.2 : 1.0; }

    public record TierWeights(double developer, double advanced, double core, double selfService) {
        public static final TierWeights DEFAULT = new TierWeights(2.0, 1.0, 0.2, 1.0 / 30);
        public double of(Tier t) {
            return switch (t) { case DEVELOPER -> developer; case ADVANCED -> advanced; case CORE -> core; case SELF_SERVICE -> selfService; case NONE -> 0; };
        }
    }

    public record Rule(long id, String authObject, String authField, String valLow, String valHigh, Tier tier, int priority, String description) {}

    /** One AGR_1251 authorization value row (identity semantics — used as map key by the usage analysis). */
    public static final class AuthRow {
        public final int id;
        public final String roleName;
        public final String sourceSingleRole;
        public final boolean isComposite;
        public final String authObject;
        public final String authField;
        public final String valLow;
        public final String valHigh;
        public final Tier tier;
        public final boolean promoting;
        ValueSet cachedSet;

        public AuthRow(int id, String roleName, String sourceSingleRole, boolean isComposite, String authObject, String authField, String valLow, String valHigh, Tier tier, boolean promoting) {
            this.id = id; this.roleName = roleName; this.sourceSingleRole = sourceSingleRole; this.isComposite = isComposite;
            this.authObject = authObject; this.authField = authField; this.valLow = valLow; this.valHigh = valHigh; this.tier = tier; this.promoting = promoting;
        }

        public ValueSet set() {
            if (cachedSet == null) cachedSet = ValueSet.of(valLow, valHigh);
            return cachedSet;
        }
    }

    public static final class RoleDef {
        public final String roleName;
        public final String description;
        public final String module;
        public final boolean isComposite;
        public final List<String> children;
        public Tier tier = Tier.NONE;

        public RoleDef(String roleName, String description, String module, boolean isComposite, List<String> children) {
            this.roleName = roleName; this.description = description; this.module = module; this.isComposite = isComposite; this.children = children;
        }
    }

    public record AuthCheck(String authObject, String authField, String value) {}

    public static final class ExecEntry {
        public final String entry;
        public final String entryType;
        public long count;
        public String lastUsed;
        public final List<String> sids;

        public ExecEntry(String entry, String entryType, long count, String lastUsed, List<String> sids) {
            this.entry = entry; this.entryType = entryType; this.count = count; this.lastUsed = lastUsed; this.sids = new ArrayList<>(sids);
        }
    }

    public static final class ConsolidatedUser {
        public int id;
        public String userName;
        public String fullName;
        public String email;
        public String department;
        public String modulePrimary = "";
        public List<String> sids = new ArrayList<>();
        public String lastLogon;
        public List<String> roles = new ArrayList<>();
        public List<ExecEntry> exec = new ArrayList<>();
        public long executionCount;
        public Tier assignedTier = Tier.NONE;
        public Tier activeTier = Tier.NONE;
        public double assignedWeight;
        public double activeWeight;
        public boolean dormant = true;
        public String cohort = "DORMANT";
    }

    public static final class InterfaceUser {
        public int id;
        public String userName;
        public String userType;
        public String sid;
        public String partnerSystem;
        public String origin;
        public boolean hasSapPassport;
        public double passportTrafficPct;
        public boolean isBillable;
    }

    public static final class DaDocument {
        public int id;
        public String docType;
        public String sapDocNumber;
        public String sid;
        public String createdDate;
        public String createdBy;
        public Integer interfaceId;
        public String operation;
        public String sourceTable;
        public String precedingDoc;
        public int rawUnitCount;
        public double weightMultiplier;
        public boolean isDownstreamAuto;
        public boolean hasPassport;
        public String excludedReason;
        public double weightedUnits;
        public String auditTrail;
    }

    public record DaAggRow(Integer interfaceId, String docType, String excludedReason, boolean passport, long docs, double weightedUnits, double grossUnits, long days) {}

    public static final class SnapshotModel {
        public long snapshotId;
        public TierWeights weights;
        public List<Rule> rules;
        public Map<String, RoleDef> roles = new LinkedHashMap<>();
        public Map<String, List<AuthRow>> roleRows = new LinkedHashMap<>();
        public Map<String, List<AuthCheck>> checks = new LinkedHashMap<>();
        public List<ConsolidatedUser> users = new ArrayList<>();
        public List<InterfaceUser> interfaces = new ArrayList<>();
        public List<DaAggRow> daAgg = new ArrayList<>();
        /** Per-user trimmed ceiling (usage-proven) computed at ingestion. */
        public Map<Integer, LicenseModel.Trimmed> trimmed = new LinkedHashMap<>();
    }

    public static double round(double n, int d) {
        double f = Math.pow(10, d);
        return Math.round(n * f) / f;
    }
}
