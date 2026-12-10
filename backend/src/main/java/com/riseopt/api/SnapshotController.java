package com.riseopt.api;

import com.riseopt.engine.Catalog;
import com.riseopt.engine.DemoLandscapeGenerator;
import com.riseopt.engine.ExtractParsers;
import com.riseopt.engine.Ingestion;
import com.riseopt.persistence.Db;
import com.riseopt.persistence.IngestionService;
import com.riseopt.persistence.SnapshotRepository;
import com.riseopt.security.AppPrincipal;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.multipart.MultipartHttpServletRequest;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/** /api/ruleset, /api/contracts, /api/snapshots — same contract as edge/src/routes/snapshots.ts. */
@RestController
@RequestMapping("/api")
public class SnapshotController {
    private final Db db;
    private final SnapshotRepository repo;
    private final IngestionService ingestion;

    public SnapshotController(Db db, SnapshotRepository repo, IngestionService ingestion) { this.db = db; this.repo = repo; this.ingestion = ingestion; }

    // ------------------------------------------------------------------ ruleset
    @GetMapping("/ruleset")
    public Map<String, Object> ruleset() {
        ingestion.ensureRuleset();
        return Json.obj("version", Catalog.RULESET_VERSION, "rules", db.all("""
                SELECT rule_id, ruleset_version, auth_object, auth_field, val_low, val_high, fue_tier, tier_priority, fue_weight, description
                FROM fue_classification_ruleset WHERE ruleset_version = ? ORDER BY tier_priority DESC, auth_object, auth_field, val_low""", Catalog.RULESET_VERSION));
    }

    // ------------------------------------------------------------------ contracts
    @GetMapping("/contracts")
    public List<Map<String, Object>> contracts(AppPrincipal p) {
        return db.all("SELECT * FROM landscape_contracts WHERE tenant_id = ? ORDER BY contract_id DESC", p.tid());
    }

    static double num(Map<String, Object> b, String k, double def) {
        Object v = b.get(k);
        if (v == null || String.valueOf(v).isBlank()) return def;
        return v instanceof Number n ? n.doubleValue() : Double.parseDouble(String.valueOf(v));
    }
    static String str(Map<String, Object> b, String k, String def) { Object v = b.get(k); return v == null || String.valueOf(v).isBlank() ? def : String.valueOf(v); }

    @PostMapping("/contracts")
    public ResponseEntity<Map<String, Object>> createContract(AppPrincipal p, @RequestBody Map<String, Object> b) {
        p.require("ADMIN", "ANALYST");
        Map<String, Object> row = db.first("""
                INSERT INTO landscape_contracts (tenant_id, contract_name, contracted_fue, developer_weight, advanced_weight, core_weight, self_service_weight,
                  planned_developer_fue, planned_advanced_fue, planned_core_fue, planned_self_service_fue, contracted_digital_docs, contract_start_date, contract_end_date)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?::date,?::date) RETURNING *""",
                p.tid(), str(b, "contractName", "RISE with SAP Contract"), num(b, "contractedFue", 0), num(b, "developerWeight", 2.0), num(b, "advancedWeight", 1.0),
                num(b, "coreWeight", 0.2), num(b, "selfServiceWeight", 1.0 / 30), num(b, "plannedDeveloperFue", 0), num(b, "plannedAdvancedFue", 0), num(b, "plannedCoreFue", 0),
                num(b, "plannedSelfServiceFue", 0), num(b, "contractedDigitalDocs", 0), str(b, "contractStartDate", "2025-12-01"), str(b, "contractEndDate", "2030-11-30"));
        return ResponseEntity.status(201).body(row);
    }

    @PutMapping("/contracts/{id}")
    public Map<String, Object> updateContract(AppPrincipal p, @PathVariable long id, @RequestBody Map<String, Object> b) {
        p.require("ADMIN", "ANALYST");
        Map<String, Object> cur = db.first("SELECT * FROM landscape_contracts WHERE contract_id = ? AND tenant_id = ?", id, p.tid());
        if (cur == null) throw ApiException.notFound("Contract");
        db.update("""
                UPDATE landscape_contracts SET contract_name=?, contracted_fue=?, contracted_digital_docs=?, planned_developer_fue=?, planned_advanced_fue=?,
                  planned_core_fue=?, planned_self_service_fue=?, contract_start_date=?::date, contract_end_date=?::date WHERE contract_id=?""",
                str(b, "contractName", Db.s(cur.get("contract_name"))), num(b, "contractedFue", Db.d(cur.get("contracted_fue"))),
                num(b, "contractedDigitalDocs", Db.d(cur.get("contracted_digital_docs"))), num(b, "plannedDeveloperFue", Db.d(cur.get("planned_developer_fue"))),
                num(b, "plannedAdvancedFue", Db.d(cur.get("planned_advanced_fue"))), num(b, "plannedCoreFue", Db.d(cur.get("planned_core_fue"))),
                num(b, "plannedSelfServiceFue", Db.d(cur.get("planned_self_service_fue"))), str(b, "contractStartDate", Db.s(cur.get("contract_start_date"))),
                str(b, "contractEndDate", Db.s(cur.get("contract_end_date"))), id);
        repo.evictAll();
        return db.first("SELECT * FROM landscape_contracts WHERE contract_id = ?", id);
    }

    // ------------------------------------------------------------------ snapshots
    @GetMapping("/snapshots")
    public List<Map<String, Object>> snapshots(AppPrincipal p) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> x : db.all("""
                SELECT s.snapshot_id, s.snapshot_name, s.extraction_date, s.usage_window_months, s.status, s.source_type, s.ruleset_version, s.stats_json, s.error_message,
                  s.created_at, c.contract_id, c.contract_name, c.contracted_fue, c.contracted_digital_docs
                FROM sap_snapshots s JOIN landscape_contracts c ON c.contract_id = s.contract_id WHERE s.tenant_id = ? ORDER BY s.snapshot_id DESC""", p.tid())) {
            Map<String, Object> m = new LinkedHashMap<>(x);
            m.put("stats", m.remove("stats_json"));
            out.add(m);
        }
        return out;
    }

    @DeleteMapping("/snapshots/{id}")
    public Map<String, Object> deleteSnapshot(AppPrincipal p, @PathVariable long id) {
        p.require("ADMIN", "ANALYST");
        if (db.first("SELECT 1 FROM sap_snapshots WHERE snapshot_id = ? AND tenant_id = ?", id, p.tid()) == null) throw ApiException.notFound("Snapshot");
        db.update("DELETE FROM sap_snapshots WHERE snapshot_id = ?", id); // ON DELETE CASCADE removes all snapshot data + scenarios
        repo.evict(id);
        return Json.obj("deleted", id);
    }

    Map<String, Object> getOrCreateContract(long tenantId, Long contractId, boolean demo) {
        if (contractId != null) {
            Map<String, Object> ct = db.first("SELECT * FROM landscape_contracts WHERE contract_id = ? AND tenant_id = ?", contractId, tenantId);
            if (ct == null) throw ApiException.notFound("Contract");
            return ct;
        }
        String name = demo ? "RISE with SAP – Demo Enterprise (5-year)" : "RISE with SAP Contract";
        Map<String, Object> existing = db.first("SELECT * FROM landscape_contracts WHERE tenant_id = ? AND contract_name = ? ORDER BY contract_id DESC LIMIT 1", tenantId, name);
        if (existing != null) return existing;
        return db.first("""
                INSERT INTO landscape_contracts (tenant_id, contract_name, contracted_fue, planned_developer_fue, planned_advanced_fue, planned_core_fue, planned_self_service_fue,
                  contracted_digital_docs, contract_start_date, contract_end_date) VALUES (?,?,?,?,?,?,?,?, DATE '2025-12-01', DATE '2030-11-30') RETURNING *""",
                tenantId, name, demo ? DemoLandscapeGenerator.CONTRACTED_FUE : 0, demo ? 80 : 0, demo ? 860 : 0, demo ? 40 : 0, demo ? 20 : 0, demo ? DemoLandscapeGenerator.CONTRACTED_DOCS : 0);
    }

    /** One-click "Seed Enterprise Demo Landscape" (1,200 users, 3 SIDs, 45 roles, 14 interfaces, ~34k DA documents). */
    @PostMapping("/snapshots/demo")
    public ResponseEntity<Map<String, Object>> seedDemo(AppPrincipal p) {
        p.require("ADMIN", "ANALYST");
        DemoLandscapeGenerator.Result demo = DemoLandscapeGenerator.generate();
        Map<String, Object> contract = getOrCreateContract(p.tid(), null, true);
        return ResponseEntity.status(201).body(ingestion.run(p.tid(), contract, "Enterprise Demo Landscape (" + DemoLandscapeGenerator.EXTRACTION_DATE + ")",
                DemoLandscapeGenerator.EXTRACTION_DATE, 12, demo.tables(), "DEMO", Map.of()));
    }

    /** Demo extract pack — the same SAP tables as CSV files in a ZIP (to exercise the uploader). */
    @GetMapping("/snapshots/demo/extract-pack")
    public ResponseEntity<byte[]> extractPack() throws IOException {
        Map<String, List<Map<String, String>>> tables = DemoLandscapeGenerator.generate().tables();
        Set<String> bySid = Set.of("USR02", "USR06", "AGR_USERS", "SUSG");
        ByteArrayOutputStream bos = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(bos)) {
            for (Map.Entry<String, List<Map<String, String>>> t : tables.entrySet()) {
                if (t.getValue().isEmpty()) continue;
                Map<String, List<Map<String, String>>> files = new LinkedHashMap<>();
                if (bySid.contains(t.getKey())) {
                    for (Map<String, String> row : t.getValue()) {
                        Map<String, String> rest = new LinkedHashMap<>(row);
                        String sid = rest.remove("SID");
                        files.computeIfAbsent(sid + "__" + t.getKey() + ".csv", k -> new ArrayList<>()).add(rest);
                    }
                } else files.put(t.getKey() + ".csv", t.getValue());
                for (Map.Entry<String, List<Map<String, String>>> f : files.entrySet()) {
                    zip.putNextEntry(new ZipEntry(f.getKey()));
                    zip.write(DemoLandscapeGenerator.tableToCsv(f.getValue()).getBytes(StandardCharsets.UTF_8));
                    zip.closeEntry();
                }
            }
        }
        return ResponseEntity.ok().contentType(MediaType.parseMediaType("application/zip"))
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"demo_enterprise_sap_extracts.zip\"").body(bos.toByteArray());
    }

    /** Zero-footprint upload of SAP table extracts (multipart: files[], snapshotName, contractId?, extractionDate, windowMonths). */
    @PostMapping("/snapshots/upload")
    public ResponseEntity<Map<String, Object>> upload(AppPrincipal p, HttpServletRequest request) throws IOException {
        p.require("ADMIN", "ANALYST");
        // Spring Security wraps the servlet request: unwrap to the multipart request created by the DispatcherServlet
        MultipartHttpServletRequest mr = org.springframework.web.util.WebUtils.getNativeRequest(request, MultipartHttpServletRequest.class);
        if (mr == null) throw ApiException.badRequest("multipart/form-data expected");
        List<ExtractParsers.Upload> files = new ArrayList<>();
        for (Map.Entry<String, List<MultipartFile>> e : mr.getMultiFileMap().entrySet()) {
            String k = e.getKey();
            if (!(k.equals("files") || k.equals("file") || k.startsWith("files"))) continue;
            for (MultipartFile f : e.getValue()) files.add(new ExtractParsers.Upload(f.getOriginalFilename() == null ? "upload" : f.getOriginalFilename(), f.getBytes()));
        }
        if (files.isEmpty()) throw ApiException.badRequest("No files uploaded");
        ExtractParsers.Parsed parsed = ExtractParsers.parseUploads(files);
        if (parsed.tables().getOrDefault("USR02", List.of()).isEmpty()) {
            List<String> rec = new ArrayList<>();
            for (ExtractParsers.ParsedFile f : parsed.report()) rec.add(f.fileName() + "→" + (f.table() == null ? "?" : f.table()));
            throw new ApiException(422, "USR02 extract missing. Recognised: " + String.join(", ", rec));
        }
        String extractionDate = blank(mr.getParameter("extractionDate")) ? LocalDate.now().toString() : mr.getParameter("extractionDate");
        LocalDate.parse(extractionDate); // validates
        int windowMonths = 12;
        try { windowMonths = Math.max(1, Math.min(24, Integer.parseInt(mr.getParameter("windowMonths")))); } catch (Exception ignored) { /* default 12 */ }
        Long contractId = blank(mr.getParameter("contractId")) ? null : Long.parseLong(mr.getParameter("contractId"));
        Map<String, Object> contract = getOrCreateContract(p.tid(), contractId, false);
        String name = blank(mr.getParameter("snapshotName")) ? "Upload " + extractionDate : mr.getParameter("snapshotName");
        List<Map<String, Object>> report = new ArrayList<>();
        for (ExtractParsers.ParsedFile f : parsed.report()) report.add(Json.obj("fileName", f.fileName(), "table", f.table(), "sid", f.sid(), "rows", f.rows()));
        return ResponseEntity.status(201).body(ingestion.run(p.tid(), contract, name, extractionDate, windowMonths, parsed.tables(), "UPLOAD",
                Json.obj("files", report, "windowStart", Ingestion.minusMonths(extractionDate, windowMonths))));
    }

    static boolean blank(String s) { return s == null || s.isBlank(); }
}
