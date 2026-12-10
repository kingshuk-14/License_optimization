package com.riseopt.api;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.riseopt.report.ReportNarrativeService;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * v1.5 Client Report API — same contract as edge/src/routes/reports.ts.
 *   GET  /api/reports/config     AI narrative availability (never the key)
 *   POST /api/reports/narrative  { facts } -> { narrative | null, source, provider, model, reason }
 */
@RestController
@RequestMapping("/api/reports")
public class ReportController {
    private static final Logger log = LoggerFactory.getLogger(ReportController.class);
    private static final int MAX_BODY = 512 * 1024;
    private final ReportNarrativeService ai;
    private final ObjectMapper mapper;

    public ReportController(ReportNarrativeService ai, ObjectMapper mapper) { this.ai = ai; this.mapper = mapper; }

    @GetMapping("/config")
    public Map<String, Object> config() { return ai.status(); }

    @PostMapping("/narrative")
    public Map<String, Object> narrative(@RequestBody String raw) {
        if (raw.length() > MAX_BODY) throw new ApiException(413, "facts payload too large");
        JsonNode body;
        try { body = mapper.readTree(raw); } catch (Exception e) { throw ApiException.badRequest("invalid JSON"); }
        try { ReportNarrativeService.assertFacts(body.get("facts")); } catch (IllegalArgumentException e) { throw ApiException.badRequest(e.getMessage()); }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("provider", "anthropic");
        out.put("model", ai.model());
        if (!ai.available()) {
            out.put("narrative", null); out.put("source", "unavailable"); out.put("reason", ai.status().get("reason"));
            return out;
        }
        try {
            ReportNarrativeService.Result r = ai.generate(body.get("facts"));
            out.put("narrative", r.narrative()); out.put("source", "ai"); out.put("model", r.model());
            out.put("usage", Map.of("inputTokens", r.inputTokens(), "outputTokens", r.outputTokens()));
        } catch (Exception e) {
            log.warn("report narrative failed: {}", e.toString());
            String msg = String.valueOf(e.getMessage());
            out.put("narrative", null); out.put("source", "error"); out.put("reason", "AI narrative failed: " + (msg.length() > 300 ? msg.substring(0, 300) : msg));
        }
        return out;
    }
}
