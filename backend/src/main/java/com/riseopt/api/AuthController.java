package com.riseopt.api;

import com.riseopt.persistence.Db;
import com.riseopt.security.AppPrincipal;
import com.riseopt.security.JwtService;
import org.springframework.http.ResponseEntity;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

/** /api/auth — tenant registration, login (BCrypt), one-click demo login, current principal. Same contract as edge/src/routes/auth.ts. */
@RestController
@RequestMapping("/api/auth")
public class AuthController {
    public static final String DEMO_EMAIL = "admin@demo-enterprise.com";
    public static final String DEMO_PASSWORD = "RiseDemo!2026";
    public static final String DEMO_TENANT = "Demo Enterprise AG";

    private final Db db;
    private final JwtService jwt;
    private final PasswordEncoder encoder;
    private final TransactionTemplate tx;

    public AuthController(Db db, JwtService jwt, PasswordEncoder encoder, TransactionTemplate tx) {
        this.db = db; this.jwt = jwt; this.encoder = encoder; this.tx = tx;
    }

    public record RegisterRequest(String tenantName, String email, String password, String fullName) {}
    public record LoginRequest(String email, String password) {}

    Map<String, Object> respond(Map<String, Object> u) {
        AppPrincipal p = new AppPrincipal(Db.l(u.get("app_user_id")), Db.l(u.get("tenant_id")), Db.s(u.get("email")), Db.s(u.get("app_role")), Db.s(u.get("full_name")));
        return Json.obj("token", jwt.issue(p), "user", Json.obj("sub", p.sub(), "tid", p.tid(), "email", p.email(), "role", p.role(), "name", p.name()), "tenantName", u.get("tenant_name"));
    }

    Map<String, Object> userByEmail(String email) {
        return db.first("SELECT u.*, t.tenant_name FROM app_users u JOIN tenants t ON t.tenant_id = u.tenant_id WHERE u.email = ?", email == null ? "" : email.toLowerCase());
    }

    void createTenantUser(String tenantName, String email, String fullName, String password, String role) {
        tx.executeWithoutResult(s -> {
            long tid = Db.l(db.first("INSERT INTO tenants (tenant_name) VALUES (?) RETURNING tenant_id", tenantName).get("tenant_id"));
            db.update("INSERT INTO app_users (tenant_id, email, full_name, password_hash, app_role) VALUES (?,?,?,?,?)", tid, email.toLowerCase(), fullName, encoder.encode(password), role);
        });
    }

    /** The V3 migration seeds the demo tenant; this re-creates it if it was deleted. */
    void ensureDemoAccount() {
        if (userByEmail(DEMO_EMAIL) != null) return;
        try {
            Map<String, Object> t = db.first("SELECT tenant_id FROM tenants WHERE tenant_name = ?", DEMO_TENANT);
            if (t != null) db.update("INSERT INTO app_users (tenant_id, email, full_name, password_hash, app_role) VALUES (?,?,?,?, 'ADMIN') ON CONFLICT (email) DO NOTHING",
                    Db.l(t.get("tenant_id")), DEMO_EMAIL, "Demo Enterprise Architect", encoder.encode(DEMO_PASSWORD));
            else createTenantUser(DEMO_TENANT, DEMO_EMAIL, "Demo Enterprise Architect", DEMO_PASSWORD, "ADMIN");
        } catch (RuntimeException e) {
            if (userByEmail(DEMO_EMAIL) == null) throw e; // tolerate concurrent creation
        }
    }

    @PostMapping("/register")
    public ResponseEntity<Map<String, Object>> register(@RequestBody RegisterRequest b) {
        if (b.tenantName() == null || b.tenantName().isBlank() || b.email() == null || b.email().isBlank() || b.password() == null || b.password().length() < 8)
            throw ApiException.badRequest("tenantName, email and a password of ≥ 8 characters are required");
        if (userByEmail(b.email()) != null) throw new ApiException(409, "Email already registered");
        if (db.first("SELECT 1 FROM tenants WHERE tenant_name = ?", b.tenantName()) != null) throw new ApiException(409, "Tenant name already taken");
        String name = b.fullName() == null || b.fullName().isBlank() ? b.email() : b.fullName();
        createTenantUser(b.tenantName(), b.email(), name, b.password(), "ADMIN");
        return ResponseEntity.status(201).body(respond(userByEmail(b.email())));
    }

    @PostMapping("/login")
    public Map<String, Object> login(@RequestBody LoginRequest b) {
        if (DEMO_EMAIL.equalsIgnoreCase(b.email())) ensureDemoAccount();
        Map<String, Object> u = userByEmail(b.email());
        if (u == null || b.password() == null || !encoder.matches(b.password(), Db.s(u.get("password_hash")))) throw new ApiException(401, "Invalid email or password");
        return respond(u);
    }

    @PostMapping("/demo")
    public Map<String, Object> demo() {
        ensureDemoAccount();
        return respond(userByEmail(DEMO_EMAIL));
    }

    @GetMapping("/me")
    public Map<String, Object> me(AppPrincipal p) {
        Map<String, Object> t = db.first("SELECT tenant_name FROM tenants WHERE tenant_id = ?", p.tid());
        return Json.obj("user", Json.obj("sub", p.sub(), "tid", p.tid(), "email", p.email(), "role", p.role(), "name", p.name()), "tenantName", t == null ? null : t.get("tenant_name"));
    }
}
