package com.riseopt.api;

import java.util.List;
import java.util.Map;

/** page / size / sort / dir / q handling identical to edge/src/lib/sql.ts (pageReq / pageOf). */
public record Paging(int page, int size, String sort, String dir, String q) {
    public static Paging of(Map<String, String> query, List<String> allowedSort, String defSort, String defDir) {
        int page = Math.max(0, parse(query.get("page"), 0));
        int size = Math.min(50000, Math.max(1, parse(query.get("size"), 25)));
        String sort = allowedSort.contains(query.getOrDefault("sort", "")) ? query.get("sort") : defSort;
        String d = query.getOrDefault("dir", "").toUpperCase();
        String dir = d.equals("ASC") ? "ASC" : d.equals("DESC") ? "DESC" : defDir;
        return new Paging(page, size, sort, dir, query.getOrDefault("q", "").trim());
    }

    static int parse(String s, int def) {
        if (s == null) return def;
        try { int v = Integer.parseInt(s.trim()); return v == 0 && def != 0 ? def : v; } catch (NumberFormatException e) { return def; }
    }

    public int offset() { return page * size; }

    public Map<String, Object> pageOf(List<?> content, long total) {
        return Json.obj("content", content, "page", page, "size", size, "totalElements", total, "totalPages", Math.max(1, (long) Math.ceil(total / (double) size)));
    }
}
