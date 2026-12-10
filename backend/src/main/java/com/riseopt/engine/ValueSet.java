package com.riseopt.engine;

import java.util.Locale;

/**
 * AGR_1251 value-set algebra: exact values, wildcards ({@code *}, {@code VA*}) and LOW–HIGH ranges.
 * Every set is represented as an inclusive lexicographic interval so intersection/containment are O(1).
 */
public final class ValueSet {
    static final String MAXCHAR = "\uffff";
    public enum Kind { NONE, ALL, PREFIX, RANGE }

    public final Kind kind;
    public final String lo;
    public final String hi;

    private ValueSet(Kind kind, String lo, String hi) { this.kind = kind; this.lo = lo; this.hi = hi; }

    private static String norm(String s) { return s == null ? "" : s.trim().toUpperCase(Locale.ROOT); }

    public static ValueSet of(String lowRaw, String highRaw) {
        String low = norm(lowRaw), high = norm(highRaw);
        if (low.isEmpty() && high.isEmpty()) return new ValueSet(Kind.NONE, null, null);
        if (low.equals("*") || (low.isEmpty() && high.equals("*"))) return new ValueSet(Kind.ALL, "", MAXCHAR);
        if (!high.isEmpty() && !high.equals(low)) {
            String l = low.endsWith("*") ? low.substring(0, low.length() - 1) : low;
            String h = high.endsWith("*") ? high.substring(0, high.length() - 1) + MAXCHAR : high;
            return new ValueSet(Kind.RANGE, l, h);
        }
        if (low.endsWith("*")) {
            String p = low.substring(0, low.length() - 1);
            return p.isEmpty() ? new ValueSet(Kind.ALL, "", MAXCHAR) : new ValueSet(Kind.PREFIX, p, p + MAXCHAR);
        }
        return new ValueSet(Kind.RANGE, low, low);
    }

    /** True when both sets share at least one concrete value. */
    public boolean intersects(ValueSet o) {
        if (kind == Kind.NONE || o.kind == Kind.NONE) return false;
        return lo.compareTo(o.hi) <= 0 && o.lo.compareTo(hi) <= 0;
    }

    /** True when the concrete value is inside the set. */
    public boolean contains(String raw) {
        String v = norm(raw);
        return switch (kind) {
            case NONE -> false;
            case ALL -> true;
            case PREFIX -> v.startsWith(lo);
            case RANGE -> lo.compareTo(v) <= 0 && v.compareTo(hi) <= 0;
        };
    }

    @Override public String toString() {
        return switch (kind) {
            case NONE -> "(none)";
            case ALL -> "*";
            case PREFIX -> lo + "*";
            case RANGE -> lo.equals(hi) ? lo : lo + "–" + hi.replace(MAXCHAR, "*");
        };
    }
}
