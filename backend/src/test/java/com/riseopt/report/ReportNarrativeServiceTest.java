package com.riseopt.report;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import java.io.InputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Verifies the Java Claude request has the same contract as shared/reportAi.ts, against a local stand-in of the Messages API. */
class ReportNarrativeServiceTest {
    final ObjectMapper om = new ObjectMapper();
    HttpServer server;
    final List<JsonNode> bodies = new ArrayList<>();
    final List<Map<String, List<String>>> headers = new ArrayList<>();
    final AtomicReference<String> reply = new AtomicReference<>();

    static String message(String text, String stop) throws Exception {
        return new ObjectMapper().writeValueAsString(Map.of("id", "msg_mock", "type", "message", "role", "assistant", "model", "claude-opus-5-5", "stop_reason", stop,
                "content", List.of(Map.of("type", "text", "text", text)), "usage", Map.of("input_tokens", 10, "output_tokens", 20)));
    }
    static final String NARRATIVE = "{\"executiveSummary\":\"x\",\"keyFindings\":[{\"title\":\"a\",\"detail\":\"b\"}],\"recommendations\":[{\"title\":\"r\",\"detail\":\"d\",\"priority\":\"HIGH\",\"estimatedFueSaving\":1,\"estimatedDaSaving\":0}],\"roadmap\":[],\"risks\":[\"r\"],\"nextSteps\":[\"n\"]}";

    @BeforeEach
    void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext("/", ex -> {
            try (InputStream in = ex.getRequestBody()) { bodies.add(om.readTree(in.readAllBytes())); }
            headers.add(ex.getRequestHeaders());
            byte[] out = reply.get().getBytes(StandardCharsets.UTF_8);
            ex.getResponseHeaders().add("content-type", "application/json");
            ex.sendResponseHeaders(200, out.length);
            ex.getResponseBody().write(out);
            ex.close();
        });
        server.start();
    }
    @AfterEach void stop() { server.stop(0); }

    ReportNarrativeService svc(String key, String model, String effort) throws Exception {
        return new ReportNarrativeService(om, key, "http://127.0.0.1:" + server.getAddress().getPort(), model, effort, "true");
    }
    JsonNode facts() throws Exception { return om.readTree("{\"meta\":{\"clientName\":\"ACME\"},\"licence\":{\"assignedFue\":1080.36},\"digitalAccess\":{},\"findings\":[]}"); }

    @Test
    void sendsTheSharedPromptSchemaModelAndFallback() throws Exception {
        reply.set(message(NARRATIVE, "end_turn"));
        ReportNarrativeService s = svc("sk-test", "", "high");
        assertThat(s.available()).isTrue();
        ReportNarrativeService.Result r = s.generate(facts());
        assertThat(r.narrative().get("keyFindings").size()).isEqualTo(1);
        assertThat(r.model()).isEqualTo("claude-opus-5-5");
        JsonNode body = bodies.get(0);
        JsonNode prompt = om.readTree(getClass().getResourceAsStream("/report/narrative-prompt.json"));
        assertThat(body.get("model").asText()).isEqualTo("claude-opus-5-5");
        assertThat(body.get("fallbacks").asText()).isEqualTo("default");
        assertThat(String.join(",", headers.get(0).getOrDefault("Anthropic-beta", List.of()))).contains("server-side-fallback-2026-07-01");
        assertThat(body.at("/output_config/effort").asText()).isEqualTo("high");
        assertThat(body.at("/output_config/format/type").asText()).isEqualTo("json_schema");
        assertThat(body.at("/output_config/format/schema")).isEqualTo(prompt.get("schema"));
        assertThat(body.get("system").asText()).isEqualTo(prompt.get("system").asText());
        assertThat(body.at("/messages/0/content").toString()).contains("<facts>").contains("ACME");
        assertThat(body.has("thinking")).isFalse();
        assertThat(body.has("temperature")).isFalse();
    }

    @Test
    void configurableModelAndErrors() throws Exception {
        reply.set(message(NARRATIVE, "end_turn"));
        svc("sk-test", "claude-sonnet-5-5", "medium").generate(facts());
        assertThat(bodies.get(0).get("model").asText()).isEqualTo("claude-sonnet-5-5");
        assertThat(bodies.get(0).at("/output_config/effort").asText()).isEqualTo("medium");
        reply.set(message("", "refusal"));
        assertThatThrownBy(() -> svc("sk-test", "", "high").generate(facts())).hasMessageContaining("declined");
        reply.set(message("not json", "end_turn"));
        assertThatThrownBy(() -> svc("sk-test", "", "high").generate(facts())).hasMessageContaining("valid JSON");
        assertThat(svc("", "", "high").available()).isFalse();
        assertThat(svc("", "", "high").status().get("reason").toString()).contains("ANTHROPIC_API_KEY");
        assertThatThrownBy(() -> ReportNarrativeService.assertFacts(om.readTree("{}"))).isInstanceOf(IllegalArgumentException.class);
    }
}
