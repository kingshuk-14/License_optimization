package com.riseopt.engine;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Engine A (part 1) — zero-footprint extract parsers for SE16N / SE16H / RFC_READ_TABLE / SQVI exports:
 * CSV, TSV, semicolon and SE16N pipe ("|") layouts, record XML and ZIP archives. The SAP table is detected from
 * the file name (e.g. {@code PRD_ECC__USR02.csv}) or from the header signature; an SID prefix becomes a SID column.
 */
public final class ExtractParsers {
    private ExtractParsers() {}

    public static final List<String> KNOWN_TABLES = List.of(
            "USR02", "USR06", "USER_ADDR", "AGR_DEFINE", "AGR_AGRS", "AGR_USERS", "AGR_1251", "AGR_1252", "USOBT_C", "TSTCA", "SUSG", "ST03N",
            "STAD", "VBAK", "VBRK", "VBFA", "EKKO", "RBKP", "BKPF", "MKPF", "AUFK", "QALS", "QMEL", "CATSDB", "CDHDR", "EDIDC", "SAP_PASSPORT", "INTERFACE_REGISTRY",
            // SAM4U extractor add-on: SE16N export of /SAM4U/BEXDUSE (active usage, MONI + STAD)
            "BEXDUSE",
            // v1.7: ECC entitlements (purchased named users per licence type and engines)
            "ECC_LICENSES");

    private static final List<Map.Entry<String, List<String>>> SIGNATURES = List.of(
            Map.entry("BEXDUSE", List.of("BNAME", "PROGRAM_NAME", "LASTUSEDDATE")),
            Map.entry("ECC_LICENSES", List.of("KIND", "CODE", "LICENSED_QTY")),
            Map.entry("AGR_1251", List.of("AGR_NAME", "OBJECT", "FIELD", "LOW")), Map.entry("AGR_AGRS", List.of("AGR_NAME", "CHILD_AGR")),
            Map.entry("AGR_USERS", List.of("AGR_NAME", "UNAME")), Map.entry("AGR_DEFINE", List.of("AGR_NAME", "TEXT")),
            Map.entry("USOBT_C", List.of("NAME", "TYPE", "OBJECT", "FIELD")), Map.entry("TSTCA", List.of("TCODE", "OBJCT", "FIELD", "VALUE")),
            Map.entry("SUSG", List.of("ACCOUNT", "ENTRY_ID")), Map.entry("USR02", List.of("BNAME", "USTYP")), Map.entry("USR06", List.of("BNAME", "LIC_TYPE")),
            Map.entry("USER_ADDR", List.of("BNAME", "NAME_TEXTC")), Map.entry("VBFA", List.of("VBELV", "VBELN")), Map.entry("VBRK", List.of("VBELN", "FKART")),
            Map.entry("VBAK", List.of("VBELN", "AUART")), Map.entry("EKKO", List.of("EBELN")), Map.entry("RBKP", List.of("BELNR", "USNAM", "CPUDT")),
            Map.entry("BKPF", List.of("BELNR", "BUKRS")), Map.entry("MKPF", List.of("MBLNR")), Map.entry("AUFK", List.of("AUFNR")),
            Map.entry("QALS", List.of("PRUEFLOS")), Map.entry("QMEL", List.of("QMNUM")), Map.entry("CATSDB", List.of("COUNTER", "ERSDA")),
            Map.entry("CDHDR", List.of("OBJECTCLAS", "OBJECTID")), Map.entry("EDIDC", List.of("DOCNUM", "MESTYP")),
            Map.entry("SAP_PASSPORT", List.of("DOC_NUMBER", "PASSPORT_COMPONENT")), Map.entry("INTERFACE_REGISTRY", List.of("BNAME", "PARTNER_SYSTEM")));

    public record ParsedFile(String fileName, String table, String sid, int rows) {}
    public record Parsed(Map<String, List<Map<String, String>>> tables, List<ParsedFile> report) {}
    public record Upload(String name, byte[] data) {}

    static String baseName(String fileName) {
        String up = fileName.toUpperCase(Locale.ROOT);
        return up.replaceAll("\\.[A-Z0-9]+$", "");
    }

    public static String detectTable(String fileName, Set<String> headers) {
        String base = baseName(fileName);
        List<String> sorted = new ArrayList<>(KNOWN_TABLES);
        sorted.sort(Comparator.comparingInt(String::length).reversed());
        for (String t : sorted) {
            if (Pattern.compile("(^|[^A-Z0-9])" + Pattern.quote(t) + "($|[^A-Z0-9])").matcher(base).find())
                return t.equals("ST03N") || t.equals("STAD") ? "SUSG" : t;
        }
        Set<String> h = new HashSet<>();
        for (String x : headers) h.add(x.toUpperCase(Locale.ROOT));
        for (Map.Entry<String, List<String>> s : SIGNATURES) if (h.containsAll(s.getValue())) return s.getKey();
        return null;
    }

    public static String detectSid(String fileName, String table) {
        String base = baseName(fileName);
        int i = base.indexOf(table);
        if (i <= 0) return null;
        // "PRD_ECC__SAM4U_BEXDUSE" -> namespace token is not part of the SID
        String pre = base.substring(0, i).replaceAll("[_\\-. #]+$", "").replaceAll("[_\\-. #]*SAM4U$", "").replaceAll("[_\\-. #]+$", "");
        return pre.length() >= 3 ? pre : null;
    }

    public static List<Map<String, String>> parseDelimited(String text) {
        String clean = text.startsWith("\uFEFF") ? text.substring(1) : text;
        int nl = clean.indexOf('\n');
        String first = nl >= 0 ? clean.substring(0, nl) : clean;
        char delim = ',';
        int best = -1;
        for (char c : new char[]{'\t', ';', ',', '|'}) {
            int n = (int) first.chars().filter(ch -> ch == c).count();
            if (n > best) { best = n; delim = c; }
        }
        List<List<String>> rows = new ArrayList<>();
        List<String> cur = new ArrayList<>();
        StringBuilder field = new StringBuilder();
        boolean q = false;
        for (int i = 0; i < clean.length(); i++) {
            char ch = clean.charAt(i);
            if (q) {
                if (ch == '"') { if (i + 1 < clean.length() && clean.charAt(i + 1) == '"') { field.append('"'); i++; } else q = false; }
                else field.append(ch);
            } else if (ch == '"' && field.isEmpty()) q = true;
            else if (ch == delim) { cur.add(field.toString()); field.setLength(0); }
            else if (ch == '\n' || ch == '\r') {
                if (ch == '\r' && i + 1 < clean.length() && clean.charAt(i + 1) == '\n') i++;
                cur.add(field.toString()); field.setLength(0);
                if (cur.stream().anyMatch(c -> !c.isEmpty())) rows.add(cur);
                cur = new ArrayList<>();
            } else field.append(ch);
        }
        if (!field.isEmpty() || !cur.isEmpty()) { cur.add(field.toString()); if (cur.stream().anyMatch(c -> !c.isEmpty())) rows.add(cur); }
        List<List<String>> data = new ArrayList<>();
        for (List<String> r : rows) if (!r.stream().allMatch(c -> c.trim().matches("-*"))) data.add(r);
        if (data.isEmpty()) return List.of();
        boolean trimEdges = delim == '|' && data.get(0).get(0).trim().isEmpty();
        java.util.function.Function<List<String>, List<String>> norm = r -> {
            List<String> x = r;
            if (trimEdges) {
                int end = r.get(r.size() - 1).trim().isEmpty() ? r.size() - 1 : r.size();
                x = r.subList(1, Math.max(1, end));
            }
            List<String> out = new ArrayList<>();
            for (String c : x) out.add(c.trim());
            return out;
        };
        List<String> headers = new ArrayList<>();
        for (String h : norm.apply(data.get(0))) headers.add(h.toUpperCase(Locale.ROOT).replaceAll("\\s+", "_"));
        List<Map<String, String>> out = new ArrayList<>();
        for (List<String> r : data.subList(1, data.size())) {
            List<String> vals = norm.apply(r);
            Map<String, String> o = new LinkedHashMap<>();
            for (int i = 0; i < headers.size(); i++) o.put(headers.get(i), i < vals.size() ? vals.get(i) : "");
            out.add(o);
        }
        return out;
    }

    private static final Pattern REC = Pattern.compile("<(item|row|record|ROW|ITEM|RECORD)(\\s[^>]*)?>([\\s\\S]*?)</\\1>");
    private static final Pattern ATTR = Pattern.compile("([A-Za-z0-9_]+)=\"([^\"]*)\"");
    private static final Pattern FIELD = Pattern.compile("<([A-Za-z0-9_]+)>([\\s\\S]*?)</\\1>");

    public record XmlParsed(String table, List<Map<String, String>> rows) {}

    public static XmlParsed parseXml(String text) {
        String body = text.replaceFirst("<\\?xml[^>]*\\?>", "");
        Matcher root = Pattern.compile("<([A-Za-z0-9_:\\-]+)[^>]*>").matcher(body);
        String table = root.find() ? root.group(1).toUpperCase(Locale.ROOT).replaceAll("^.*:", "") : null;
        Matcher ta = Pattern.compile("<[^>]+\\btable=\"([^\"]+)\"", Pattern.CASE_INSENSITIVE).matcher(text);
        if (ta.find()) table = ta.group(1).toUpperCase(Locale.ROOT);
        List<Map<String, String>> rows = new ArrayList<>();
        Matcher m = REC.matcher(text);
        while (m.find()) {
            Map<String, String> o = new LinkedHashMap<>();
            if (m.group(2) != null) { Matcher a = ATTR.matcher(m.group(2)); while (a.find()) o.put(a.group(1).toUpperCase(Locale.ROOT), decode(a.group(2))); }
            Matcher f = FIELD.matcher(m.group(3));
            while (f.find()) o.put(f.group(1).toUpperCase(Locale.ROOT), decode(f.group(2).trim()));
            rows.add(o);
        }
        return new XmlParsed(table, rows);
    }

    private static String decode(String s) {
        return s.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&");
    }

    public static Parsed parseUploads(List<Upload> files) {
        Map<String, List<Map<String, String>>> tables = new LinkedHashMap<>();
        List<ParsedFile> report = new ArrayList<>();
        for (Upload f : files) handle(f.name(), f.data(), tables, report);
        return new Parsed(tables, report);
    }

    private static void handle(String name, byte[] data, Map<String, List<Map<String, String>>> tables, List<ParsedFile> report) {
        String lower = name.toLowerCase(Locale.ROOT);
        if (lower.endsWith(".zip")) {
            try (ZipInputStream zin = new ZipInputStream(new ByteArrayInputStream(data))) {
                ZipEntry e;
                while ((e = zin.getNextEntry()) != null) {
                    if (e.isDirectory() || e.getName().startsWith("__MACOSX")) continue;
                    ByteArrayOutputStream bos = new ByteArrayOutputStream();
                    zin.transferTo(bos);
                    String inner = e.getName().substring(e.getName().lastIndexOf('/') + 1);
                    handle(inner, bos.toByteArray(), tables, report);
                }
            } catch (IOException ex) { throw new UncheckedIOException(ex); }
            return;
        }
        String text = new String(data, StandardCharsets.UTF_8);
        List<Map<String, String>> rows;
        String table;
        if (lower.endsWith(".xml") || text.stripLeading().startsWith("<")) {
            XmlParsed x = parseXml(text);
            rows = x.rows();
            table = detectTable(name, rows.isEmpty() ? Set.of() : rows.get(0).keySet());
            if (table == null && x.table() != null && KNOWN_TABLES.contains(x.table())) table = x.table();
        } else {
            rows = parseDelimited(text);
            table = detectTable(name, rows.isEmpty() ? Set.of() : rows.get(0).keySet());
        }
        if ("AGR_1252".equals(table)) table = "AGR_1251";
        String sid = table != null ? detectSid(name, table) : null;
        if (table != null) {
            if (sid != null) for (Map<String, String> r : rows) if (r.get("SID") == null || r.get("SID").isEmpty()) r.put("SID", sid);
            tables.computeIfAbsent(table, k -> new ArrayList<>()).addAll(rows);
        }
        report.add(new ParsedFile(name, table, sid, rows.size()));
    }
}
