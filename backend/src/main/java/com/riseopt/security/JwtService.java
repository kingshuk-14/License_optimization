package com.riseopt.security;

import io.jsonwebtoken.Claims;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.Date;

/** HS256 JWTs carrying the same claims as the edge API (sub, tid, email, role, name; 12 h lifetime). */
@Service
public class JwtService {
    private final SecretKey key;
    private final long ttlSeconds;

    public JwtService(@Value("${app.jwt.secret}") String secret, @Value("${app.jwt.ttl-hours:12}") long ttlHours) {
        byte[] raw = secret.getBytes(StandardCharsets.UTF_8);
        if (raw.length < 32) { // HS256 needs ≥ 256-bit keys: stretch short development secrets deterministically
            try { raw = MessageDigest.getInstance("SHA-256").digest(raw); } catch (Exception e) { throw new IllegalStateException(e); }
        }
        this.key = Keys.hmacShaKeyFor(raw);
        this.ttlSeconds = ttlHours * 3600;
    }

    public String issue(AppPrincipal p) {
        Instant now = Instant.now();
        return Jwts.builder().subject(String.valueOf(p.sub())).claim("tid", p.tid()).claim("email", p.email()).claim("role", p.role()).claim("name", p.name())
                .issuer("rise-license-suite").issuedAt(Date.from(now)).expiration(Date.from(now.plusSeconds(ttlSeconds))).signWith(key, Jwts.SIG.HS256).compact();
    }

    public AppPrincipal parse(String token) {
        Claims c = Jwts.parser().verifyWith(key).build().parseSignedClaims(token).getPayload();
        return new AppPrincipal(Long.parseLong(c.getSubject()), ((Number) c.get("tid")).longValue(), c.get("email", String.class), c.get("role", String.class), c.get("name", String.class));
    }
}
