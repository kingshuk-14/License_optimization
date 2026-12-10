package com.riseopt.report;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.anthropic.core.JsonValue;
import com.anthropic.models.beta.AnthropicBeta;
import com.anthropic.models.beta.messages.BetaJsonOutputFormat;
import com.anthropic.models.beta.messages.BetaMessage;
import com.anthropic.models.beta.messages.BetaOutputConfig;
import com.anthropic.models.beta.messages.BetaStopReason;
import com.anthropic.models.beta.messages.MessageCreateParams;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.io.IOException;
import java.io.InputStream;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * v1.5 client report: AI-written narrative via the Claude API (Java twin of shared/reportAi.ts).
 * Prompt, user template and JSON schema are read from report/narrative-prompt.json, which
 * scripts/gen-report-prompt.ts exports from shared/report.ts, so both backends send identical requests.
 * Without ANTHROPIC_API_KEY the service reports "unavailable" and the client uses the rule-based writer.
 */
@Service
public class ReportNarrativeService {
    private static final Set<String> EFFORTS = Set.of("low", "medium", "high", "xhigh", "max");

    private final ObjectMapper mapper;
    private final String apiKey, baseUrl, model, effort;
    private final boolean enabled;
    private final JsonNode prompt;
    private volatile AnthropicClient client;

    public ReportNarrativeService(ObjectMapper mapper,
                                  @Value("${app.report.anthropic-api-key:}") String apiKey,
                                  @Value("${app.report.anthropic-base-url:}") String baseUrl,
                                  @Value("${app.report.model:}") String model,
                                  @Value("${app.report.effort:high}") String effort,
                                  @Value("${app.report.ai-enabled:true}") String enabled) throws IOException {
        this.mapper = mapper;
        try (InputStream in = getClass().getResourceAsStream("/report/narrative-prompt.json")) {
            if (in == null) throw new IllegalStateException("report/narrative-prompt.json missing (run scripts/gen-report-prompt.ts)");
            this.prompt = mapper.readTree(in);
        }
        this.apiKey = apiKey == null ? "" : apiKey.trim();
        this.baseUrl = baseUrl == null ? "" : baseUrl.trim();
        this.model = model == null || model.isBlank() ? prompt.path("defaultModel").asText("claude-opus-5-5") : model.trim();
        this.effort = EFFORTS.contains(effort) ? effort : "high";
        this.enabled = !"false".equalsIgnoreCase(enabled);
    }

    public Map<String, Object> status() {
        Map<String, Object> m = new LinkedHashMap<>();
        boolean ok = enabled && !apiKey.isEmpty();
        m.put("aiAvailable", ok);
        m.put("provider", "anthropic");
        m.put("model", model);
        m.put("effort", effort);
        if (!ok) m.put("reason", !enabled ? "AI narrative disabled by REPORT_AI_ENABLED=false" : "ANTHROPIC_API_KEY is not set on the server");
        m.put("fallback", "deterministic");
        return m;
    }

    public boolean available() { return enabled && !apiKey.isEmpty(); }
    public String model() { return model; }

    private AnthropicClient client() {
        if (client == null) synchronized (this) {
            if (client == null) {
                AnthropicOkHttpClient.Builder b = AnthropicOkHttpClient.builder().apiKey(apiKey).timeout(Duration.ofMinutes(3)).maxRetries(2);
                if (!baseUrl.isEmpty()) b.baseUrl(baseUrl);
                client = b.build();
            }
        }
        return client;
    }

    /** Facts sanity check before spending tokens. */
    public static void assertFacts(JsonNode f) {
        if (f == null || !f.isObject() || !f.has("meta") || !f.has("licence") || !f.has("digitalAccess") || !f.path("findings").isArray())
            throw new IllegalArgumentException("facts must be a ReportFacts object (meta, licence, digitalAccess, findings)");
    }

    public record Result(JsonNode narrative, String model, long inputTokens, long outputTokens) {}

    public Result generate(JsonNode facts) throws IOException {
        if (!available()) throw new IllegalStateException(String.valueOf(status().get("reason")));
        BetaJsonOutputFormat.Schema.Builder schema = BetaJsonOutputFormat.Schema.builder();
        prompt.path("schema").fields().forEachRemaining(e -> schema.putAdditionalProperty(e.getKey(), JsonValue.from(mapper.convertValue(e.getValue(), Object.class))));
        String user = prompt.path("userTemplate").asText().replace("{{FACTS}}", mapper.writeValueAsString(facts));
        MessageCreateParams params = MessageCreateParams.builder()
                .model(model)
                .maxTokens(16000L)
                .addBeta(AnthropicBeta.SERVER_SIDE_FALLBACK_2026_07_01)   // server-side refusal fallback
                .fallbacksDefault()
                .outputConfig(BetaOutputConfig.builder().effort(BetaOutputConfig.Effort.of(effort)).format(BetaJsonOutputFormat.builder().schema(schema.build()).build()).build())
                .system(prompt.path("system").asText())
                .addUserMessage(user)
                .build();
        BetaMessage res = client().beta().messages().create(params);
        String stop = res.stopReason().map(BetaStopReason::toString).orElse("");
        if ("refusal".equals(stop)) throw new IOException("The model declined to write the narrative");
        if ("max_tokens".equals(stop)) throw new IOException("The narrative was cut off (max_tokens)");
        StringBuilder text = new StringBuilder();
        res.content().forEach(b -> b.text().ifPresent(t -> text.append(t.text())));
        JsonNode n;
        try { n = mapper.readTree(text.toString()); } catch (IOException e) { throw new IOException("The model did not return valid JSON"); }
        for (String k : List.of("executiveSummary", "keyFindings", "recommendations", "roadmap", "risks", "nextSteps"))
            if (!n.has(k)) throw new IOException("narrative." + k + " missing");
        return new Result(n, res.model().asString(), res.usage().inputTokens(), res.usage().outputTokens());
    }
}
