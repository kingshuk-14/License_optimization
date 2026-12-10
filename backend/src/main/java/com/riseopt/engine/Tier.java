package com.riseopt.engine;

import java.util.List;

/** SAP RISE Full Use Equivalent tiers, ordered by priority (a user's tier is the highest across all roles). */
public enum Tier {
    NONE(0, "None"), SELF_SERVICE(1, "Self-Service"), CORE(2, "Core"), ADVANCED(3, "Advanced"), DEVELOPER(4, "Developer");

    public final int priority;
    public final String label;

    Tier(int priority, String label) { this.priority = priority; this.label = label; }

    public static final List<Tier> LICENSE_TIERS = List.of(DEVELOPER, ADVANCED, CORE, SELF_SERVICE);

    public static Tier max(Tier a, Tier b) { return a.priority >= b.priority ? a : b; }

    public static Tier parse(String s) {
        if (s == null || s.isBlank()) return NONE;
        try { return Tier.valueOf(s.trim().toUpperCase()); } catch (IllegalArgumentException e) { return NONE; }
    }
}
