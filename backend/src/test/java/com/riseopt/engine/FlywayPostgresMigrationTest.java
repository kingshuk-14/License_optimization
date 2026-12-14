package com.riseopt.engine;

import io.zonky.test.db.postgres.embedded.EmbeddedPostgres;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;

import java.sql.Connection;
import java.sql.ResultSet;

import static org.assertj.core.api.Assertions.assertThat;

/** Applies /database/migration (V1 schema, V2 ruleset, V3 demo tenant, V4 SAM4U entry types, V5 exact 1/30, V6 ruleset RLS-SDG2024-2026.3, V7 ruleset RLS-SDG2024-2026.4, V8 ECC user accounts) to a real embedded PostgreSQL 16. */
class FlywayPostgresMigrationTest {
    @Test
    void migrationsApplyOnPostgres16() throws Exception {
        try (EmbeddedPostgres pg = EmbeddedPostgres.builder().start()) {
            var res = Flyway.configure().dataSource(pg.getPostgresDatabase()).locations("classpath:db/migration").load().migrate();
            assertThat(res.migrationsExecuted).isEqualTo(8);
            try (Connection c = pg.getPostgresDatabase().getConnection()) {
                ResultSet v = c.createStatement().executeQuery("SHOW server_version");
                v.next();
                assertThat(v.getString(1)).startsWith("16");
                // V7 seeds the current ruleset version next to the V2 / V6 rows of earlier versions (kept for old snapshots)
                var ps = c.prepareStatement("SELECT COUNT(*) FROM fue_classification_ruleset WHERE ruleset_version = ?");
                ps.setString(1, Catalog.RULESET_VERSION);
                ResultSet r = ps.executeQuery();
                r.next();
                assertThat(r.getInt(1)).isEqualTo(Rulesets.defaultRuleset().size());
                ResultSet old = c.createStatement().executeQuery("SELECT COUNT(*) FROM fue_classification_ruleset WHERE ruleset_version = 'SAM4U-STAR-2026.2'");
                old.next();
                assertThat(old.getInt(1)).isEqualTo(189);
                ResultSet prev = c.createStatement().executeQuery("SELECT COUNT(*) FROM fue_classification_ruleset WHERE ruleset_version = 'RLS-SDG2024-2026.3'");
                prev.next();
                assertThat(prev.getInt(1)).isEqualTo(191);
                // every seeded V7 rule carries the tier of the Java ruleset
                for (Rulesets.RuleDef d : Rulesets.defaultRuleset()) {
                    var q = c.prepareStatement("SELECT fue_tier FROM fue_classification_ruleset WHERE ruleset_version = ? AND auth_object = ? AND auth_field = ? AND val_low = ? AND val_high = ?");
                    q.setString(1, Catalog.RULESET_VERSION); q.setString(2, d.authObject()); q.setString(3, d.authField()); q.setString(4, d.valLow()); q.setString(5, d.valHigh());
                    ResultSet t = q.executeQuery();
                    assertThat(t.next()).as(d.toString()).isTrue();
                    assertThat(t.getString(1)).as(d.toString()).isEqualTo(d.tier().name());
                }
                // V8 (v1.7): ECC accounts table for the ECC → S/4HANA / RISE assessment
                ResultSet ecc = c.createStatement().executeQuery("SELECT COUNT(*) FROM information_schema.columns WHERE table_name = 'ecc_user_accounts' AND column_name IN ('lic_type', 'account_status', 'consolidated_user_id')");
                ecc.next();
                assertThat(ecc.getInt(1)).isEqualTo(3);
                // generated weighted_da_units column
                c.createStatement().execute("INSERT INTO sap_snapshots (tenant_id, contract_id, snapshot_name, extraction_date, ruleset_version) SELECT 1, contract_id, 't', DATE '2026-11-30', 'x' FROM landscape_contracts LIMIT 1");
                c.createStatement().execute("INSERT INTO sap_interface_registry (snapshot_id, tenant_id, interface_id, tech_user_name, user_type, sap_sid, partner_system_name, origin_category) VALUES (1,1,1,'X','B','PRD','P','NON_SAP_3RD_PARTY')");
                c.createStatement().execute("INSERT INTO digital_access_consumption (snapshot_id, tenant_id, interface_id, doc_type, sap_doc_number, sap_sid, created_date, created_by, source_table, raw_unit_count, weight_multiplier) VALUES (1,1,1,'FINANCIAL','D1','PRD',DATE '2026-01-01','X','BKPF',5,0.2)");
                ResultSet w = c.createStatement().executeQuery("SELECT weighted_da_units FROM digital_access_consumption");
                w.next();
                assertThat(w.getDouble(1)).isEqualTo(1.0);
            }
        }
    }
}
