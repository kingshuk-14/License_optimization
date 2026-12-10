package com.riseopt.engine;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** Builds the default, versioned FUE classification ruleset (port of buildDefaultRuleset in shared/catalog.ts; see Catalog.RULESET_VERSION). */
public final class Rulesets {
    private Rulesets() {}

    public record RuleDef(String authObject, String authField, String valLow, String valHigh, Tier tier, String description) {}

    public static List<RuleDef> defaultRuleset() {
        Map<String, RuleDef> map = new LinkedHashMap<>();
        java.util.function.Consumer<RuleDef> put = r -> {
            String k = r.authObject() + "|" + r.authField() + "|" + r.valLow() + "|" + r.valHigh();
            RuleDef prev = map.get(k);
            if (prev == null || r.tier().priority > prev.tier().priority) map.put(k, r);
        };
        for (Catalog.Entry e : Catalog.ENTRIES) {
            if (e.type().equals("TCODE")) put.accept(new RuleDef("S_TCODE", "TCD", e.id(), "", e.tier(), "Start authorization " + e.id() + " – " + e.text()));
            if (e.type().equals("FIORI_ODATA")) put.accept(new RuleDef("S_SERVICE", "SRV_NAME", e.id(), "", e.tier(), "OData service " + e.text()));
            for (Catalog.Check ch : e.checks()) put.accept(new RuleDef(ch.obj(), ch.field(), ch.val(), "", e.tier(), e.id() + ": " + ch.obj() + "-" + ch.field() + "=" + ch.val()));
        }
        Set<String> actvtObjects = new LinkedHashSet<>();
        for (Catalog.Entry e : Catalog.ENTRIES) for (Catalog.Check ch : e.checks()) if (ch.field().equals("ACTVT")) actvtObjects.add(ch.obj());
        // delete (06) = max(CORE, highest tier of any non-display ACTVT check on the same object); display (03) = self-service
        for (String obj : actvtObjects) {
            Tier deleteTier = Tier.CORE;
            for (Catalog.Entry e : Catalog.ENTRIES)
                for (Catalog.Check ch : e.checks())
                    if (ch.obj().equals(obj) && ch.field().equals("ACTVT") && !ch.val().equals("03") && !ch.val().equals("06")
                            && e.tier().priority > deleteTier.priority) deleteTier = e.tier();
            put.accept(new RuleDef(obj, "ACTVT", "06", "", deleteTier, obj + " delete activity"));
            put.accept(new RuleDef(obj, "ACTVT", "03", "", Tier.SELF_SERVICE, obj + " display activity"));
        }
        put.accept(new RuleDef("S_DEVELOP", "ACTVT", "01", "", Tier.DEVELOPER, "Create repository objects"));
        put.accept(new RuleDef("S_RFC", "RFC_NAME", "BAPI_SALESORDER_CREATEFROMDAT2", "", Tier.CORE, "RFC sales order create"));
        List<RuleDef> out = new ArrayList<>(map.values());
        out.sort(Comparator.comparing(r -> r.authObject() + r.authField() + r.valLow()));
        return out;
    }

    public static List<Model.Rule> defaultRules() {
        List<Model.Rule> out = new ArrayList<>();
        long id = 1;
        for (RuleDef r : defaultRuleset()) out.add(new Model.Rule(id++, r.authObject(), r.authField(), r.valLow(), r.valHigh(), r.tier(), r.tier().priority, r.description()));
        return out;
    }
}
