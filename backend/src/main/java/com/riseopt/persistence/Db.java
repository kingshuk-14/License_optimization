package com.riseopt.persistence;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.ParameterizedPreparedStatementSetter;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.sql.Array;
import java.sql.ResultSetMetaData;
import java.sql.Timestamp;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Thin JDBC facade returning rows as ordered maps with JSON-friendly values (the same row shapes the edge API returns):
 * NUMERIC → double, DATE → "YYYY-MM-DD", TIMESTAMPTZ → ISO-8601, TEXT[] → List&lt;String&gt;, JSON/JSONB → parsed JSON.
 */
@Component
public class Db {
    public static final ObjectMapper JSON = new ObjectMapper();
    private final JdbcTemplate jdbc;

    public Db(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    public JdbcTemplate jdbc() { return jdbc; }

    static final RowMapper<Map<String, Object>> ROW = (rs, n) -> {
        ResultSetMetaData md = rs.getMetaData();
        Map<String, Object> m = new LinkedHashMap<>();
        for (int i = 1; i <= md.getColumnCount(); i++) {
            String type = md.getColumnTypeName(i);
            Object v;
            if ("jsonb".equalsIgnoreCase(type) || "json".equalsIgnoreCase(type)) {
                String s = rs.getString(i);
                try { v = s == null ? null : JSON.readValue(s, Object.class); } catch (Exception e) { v = s; }
            } else v = norm(rs.getObject(i));
            m.put(md.getColumnLabel(i), v);
        }
        return m;
    };

    static Object norm(Object v) {
        if (v == null) return null;
        if (v instanceof BigDecimal b) return b.doubleValue();
        if (v instanceof java.sql.Date d) return d.toLocalDate().toString();
        if (v instanceof Timestamp t) return t.toInstant().toString();
        if (v instanceof OffsetDateTime o) return o.toInstant().toString();
        if (v instanceof Short s) return s.intValue();
        if (v instanceof Array a) {
            try {
                List<Object> out = new ArrayList<>();
                for (Object x : (Object[]) a.getArray()) out.add(norm(x));
                return out;
            } catch (Exception e) { return List.of(); }
        }
        return v;
    }

    public List<Map<String, Object>> all(String sql, Object... args) { return jdbc.query(sql, ROW, args); }

    public Map<String, Object> first(String sql, Object... args) {
        List<Map<String, Object>> l = all(sql, args);
        return l.isEmpty() ? null : l.get(0);
    }

    public int update(String sql, Object... args) { return jdbc.update(sql, args); }

    public <T> void batch(String sql, Collection<T> items, ParameterizedPreparedStatementSetter<T> setter) {
        if (!items.isEmpty()) jdbc.batchUpdate(sql, items, 2000, setter);
    }

    // ------------------------------------------------------------------ value helpers
    public static double d(Object o) { return o == null ? 0 : o instanceof Number n ? n.doubleValue() : Double.parseDouble(String.valueOf(o)); }
    public static long l(Object o) { return o == null ? 0 : o instanceof Number n ? n.longValue() : Long.parseLong(String.valueOf(o)); }
    public static int i(Object o) { return (int) l(o); }
    public static String s(Object o) { return o == null ? null : String.valueOf(o); }
    public static boolean b(Object o) { return o instanceof Boolean x ? x : o instanceof Number n ? n.intValue() == 1 : "true".equalsIgnoreCase(String.valueOf(o)) || "1".equals(String.valueOf(o)); }
    @SuppressWarnings("unchecked")
    public static List<String> strs(Object o) {
        List<String> out = new ArrayList<>();
        if (o instanceof List<?> l) for (Object x : l) out.add(String.valueOf(x));
        return out;
    }
    public static String json(Object o) {
        try { return JSON.writeValueAsString(o); } catch (Exception e) { throw new IllegalStateException(e); }
    }
}
