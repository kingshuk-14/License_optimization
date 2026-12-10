package com.riseopt.engine;

import java.util.List;
import java.util.Locale;

/**
 * Digital Access document identity keys (v1.4). Port of shared/dakeys.ts — keep both in sync.
 * Keys are scoped by SID; numeric parts are ALPHA-normalised (leading zeros removed).
 * FI documents are identified by company code + document number + fiscal year.
 */
public final class DaKeys {
    private DaKeys() {}

    public static String alpha(String s) {
        String t = s == null ? "" : s.trim().toUpperCase(Locale.ROOT);
        if (!t.isEmpty() && t.chars().allMatch(Character::isDigit)) {
            String z = t.replaceFirst("^0+", "");
            return z.isEmpty() ? "0" : z;
        }
        return t;
    }

    private static boolean isYear(String s) { return s != null && s.length() == 4 && s.chars().allMatch(Character::isDigit); }

    private static String year(String y, String isoDate) {
        String t = y == null ? "" : y.trim();
        if (isYear(t)) return t;
        return isoDate == null ? "" : isoDate.substring(0, Math.min(4, isoDate.length()));
    }

    private static String rtrim(String s) { return s == null ? "" : s.toUpperCase(Locale.ROOT).replaceFirst("\\s+$", ""); }
    private static String cut(String s, int from, int to) { return from >= s.length() ? "" : s.substring(from, Math.min(to, s.length())); }

    public static String sdKey(String sid, String vbeln) { return sid + "|SD|" + alpha(vbeln); }
    public static String poKey(String sid, String ebeln) { return sid + "|PO|" + alpha(ebeln); }
    public static String fiKey(String sid, String bukrs, String belnr, String gjahr, String isoDate) {
        return sid + "|FI|" + alpha(bukrs) + "|" + alpha(belnr) + "|" + year(gjahr, isoDate);
    }
    public static String mkpfKey(String sid, String mblnr, String mjahr, String isoDate) { return sid + "|MKPF|" + alpha(mblnr) + "|" + year(mjahr, isoDate); }
    public static String rbkpKey(String sid, String belnr, String gjahr, String isoDate) { return sid + "|RBKP|" + alpha(belnr) + "|" + year(gjahr, isoDate); }
    public static String bareKey(String sid, String num) { return sid + "|#|" + alpha(num); }

    /** BKPF-AWTYP/AWKEY → key(s) of the originating document. See dakeys.ts for the layouts. */
    public static List<String> awkeyRefs(String sid, String awtyp, String awkey) {
        String k = rtrim(awkey);
        if (k.isBlank()) return List.of();
        String t = awtyp == null ? "" : awtyp.trim().toUpperCase(Locale.ROOT);
        String n10 = cut(k, 0, 10);
        switch (t) {
            case "VBRK": return List.of(sdKey(sid, n10));
            case "MKPF": return List.of(mkpfKey(sid, n10, cut(k, 10, 14), null));
            case "RMRP": return List.of(rbkpKey(sid, n10, cut(k, 10, 14), null));
            case "BKPF": case "BKPFF": return k.length() >= 18 ? List.of(fiKey(sid, cut(k, 10, 14), n10, cut(k, 14, 18), null)) : List.of();
            case "": break;
            default: return List.of(bareKey(sid, n10));
        }
        String s = k.trim();
        if (s.length() <= 10) return List.of(bareKey(sid, s));
        if (s.length() == 14 && isYear(s.substring(10))) return List.of(mkpfKey(sid, s.substring(0, 10), s.substring(10), null), rbkpKey(sid, s.substring(0, 10), s.substring(10), null));
        if (s.length() == 18 && isYear(s.substring(14))) return List.of(fiKey(sid, s.substring(10, 14), s.substring(0, 10), s.substring(14), null));
        return List.of(bareKey(sid, cut(s, 0, 10)));
    }

    /** Key of the document a CDHDR change-document header belongs to (VERKBELEG / EINKBELEG / BELEG merge with primary tables). */
    public static String cdhdrKey(String sid, String objectClass, String objectId) {
        String c = objectClass == null ? "" : objectClass.trim().toUpperCase(Locale.ROOT);
        String id = rtrim(objectId);
        if (c.equals("VERKBELEG")) return sdKey(sid, id);
        if (c.equals("EINKBELEG")) return poKey(sid, id);
        if (c.equals("BELEG")) {
            if (id.length() == 21 && isYear(id.substring(17))) return fiKey(sid, id.substring(3, 7), id.substring(7, 17), id.substring(17), null);
            if (id.length() == 18 && isYear(id.substring(14))) return fiKey(sid, id.substring(0, 4), id.substring(4, 14), id.substring(14), null);
        }
        return sid + "|CDHDR:" + c + "|" + alpha(id);
    }
}
