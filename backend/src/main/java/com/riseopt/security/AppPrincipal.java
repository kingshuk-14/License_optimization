package com.riseopt.security;

import com.riseopt.api.ApiException;

import java.util.Arrays;

/** Authenticated application user (JWT claims): sub = app_user_id, tid = tenant_id. */
public record AppPrincipal(long sub, long tid, String email, String role, String name) {
    /** Throws 403 unless the principal holds one of the given application roles. */
    public void require(String... roles) {
        if (Arrays.stream(roles).noneMatch(r -> r.equals(role))) throw new ApiException(403, "Requires role " + String.join("/", roles));
    }
}
