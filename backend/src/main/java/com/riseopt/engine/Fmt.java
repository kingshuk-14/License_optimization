package com.riseopt.engine;

/** JavaScript-compatible number formatting for natural-language explanations (e.g. 91 instead of 91.0). */
public final class Fmt {
    private Fmt() {}

    public static String num(double v) {
        if (Double.isNaN(v) || Double.isInfinite(v)) return String.valueOf(v);
        if (v == Math.rint(v) && Math.abs(v) < 1e15) return Long.toString((long) v);
        String s = Double.toString(v);
        return s.contains("E") ? java.math.BigDecimal.valueOf(v).stripTrailingZeros().toPlainString() : s;
    }
}
