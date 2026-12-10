package com.riseopt.api;

import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;
import java.util.Map;

@RestController
public class HealthController {
    @GetMapping("/api/health")
    public Map<String, Object> health() { return Json.obj("status", "UP", "service", "rise-license-suite-backend", "time", Instant.now().toString()); }
}
