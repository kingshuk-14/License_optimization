package com.riseopt.engine;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * SAP reference catalog (mirrors shared/catalog.ts): T-Codes, Fiori OData services and RFC surfaces with
 * their USOBT_C / TSTCA check values and FUE tier. Used for USOBT_C defaults and by the demo generator.
 */
public final class Catalog {
    private Catalog() {}

    /**
     * Version of the default ruleset (mirrors shared/catalog.ts). A homemade ruleset aligned to the capability lists
     * of the SAP S/4HANA Cloud Private Edition Service Description Guide (v11 2024, section 5). It is NOT SAP's STAR
     * list or the SAP Note 3113382 classification. Snapshots keep the version they were classified with, so rules of
     * earlier versions (e.g. "SAM4U-STAR-2026.2") stay in the database and still load for those snapshots.
     */
    public static final String RULESET_VERSION = "RLS-SDG2024-2026.4";

    public record Check(String obj, String field, String val) {}
    public record Entry(String id, String type, String module, Tier tier, String text, List<Check> checks) {}

    private static Check c(String o, String f, String v) { return new Check(o, f, v); }
    private static Entry T(String id, String m, Tier t, String txt, Check... cs) { return new Entry(id, "TCODE", m, t, txt, List.of(cs)); }
    private static Entry F(String id, String m, Tier t, String txt, Check... cs) { return new Entry(id, "FIORI_ODATA", m, t, txt, List.of(cs)); }
    private static Entry R(String id, String m, Tier t, String txt, Check... cs) { return new Entry(id, "RFC", m, t, txt, List.of(cs)); }

    private static final Tier D = Tier.DEVELOPER, A = Tier.ADVANCED, C = Tier.CORE, S = Tier.SELF_SERVICE;

    public static final List<Entry> ENTRIES = List.of(
            // FI
            T("FB50", "FI", A, "Enter G/L Account Document", c("F_BKPF_BUK", "ACTVT", "01")),
            T("FB60", "FI", A, "Enter Vendor Invoice", c("F_BKPF_BUK", "ACTVT", "01"), c("F_BKPF_KOA", "ACTVT", "01")),
            T("FB70", "FI", A, "Enter Customer Invoice", c("F_BKPF_BUK", "ACTVT", "01"), c("F_BKPF_KOA", "ACTVT", "01")),
            T("FB02", "FI", A, "Change Accounting Document", c("F_BKPF_BUK", "ACTVT", "02")),
            T("F-53", "FI", A, "Post Outgoing Payment", c("F_BKPF_BUK", "ACTVT", "01")),
            T("F110", "FI", A, "Automatic Payment Run", c("F_REGU_BUK", "FBTCH", "21")),
            T("FS00", "FI", A, "G/L Account Master Maintenance", c("F_SKA1_BUK", "ACTVT", "02")),
            T("XK01", "FI", A, "Create Vendor (Central)", c("F_LFA1_BUK", "ACTVT", "01")),
            T("AS01", "FI", A, "Create Asset Master", c("A_S_ANLKL", "ACTVT", "01")),
            T("AJAB", "FI", A, "Asset Year-End Closing", c("A_PERI_BUK", "ACTVT", "01")),
            T("FB03", "FI", S, "Display Accounting Document", c("F_BKPF_BUK", "ACTVT", "03")),
            T("FBL1N", "FI", S, "Vendor Line Items", c("F_BKPF_BUK", "ACTVT", "03")),
            T("FBL3N", "FI", S, "G/L Account Line Items", c("F_BKPF_BUK", "ACTVT", "03")),
            T("FK03", "FI", S, "Display Vendor", c("F_LFA1_BUK", "ACTVT", "03")),
            F("FAP_APPROVEBANKPAYMENTS_SRV", "FI", S, "Fiori: Approve Bank Payments", c("F_PAYRQ", "ACTVT", "43")),
            // CO
            T("KS01", "CO", A, "Create Cost Center", c("K_CSKS", "ACTVT", "01")),
            T("CK11N", "CO", A, "Create Material Cost Estimate", c("K_KEKO", "ACTVT", "01")),
            T("KP06", "CO", A, "Cost Center Planning", c("K_CSKS_PLA", "ACTVT", "02")),
            T("KSB1", "CO", S, "Cost Center Actual Line Items", c("K_CSKS", "ACTVT", "03")),
            T("S_ALR_87013611", "CO", S, "Cost Centers: Actual/Plan/Variance", c("K_CSKS", "ACTVT", "03")),
            // MM
            T("ME21N", "MM", A, "Create Purchase Order", c("M_BEST_BSA", "ACTVT", "01")),
            T("ME22N", "MM", A, "Change Purchase Order", c("M_BEST_BSA", "ACTVT", "02")),
            T("MM01", "MM", C, "Create Material", c("M_MATE_STA", "ACTVT", "01")),
            T("MM02", "MM", C, "Change Material", c("M_MATE_STA", "ACTVT", "02")),
            T("ME29N", "MM", S, "Release Purchase Order", c("M_EINK_FRG", "FRGCO", "01")),
            T("ME54N", "MM", S, "Release Purchase Requisition", c("M_EINK_FRG", "FRGCO", "01")),
            T("MIGO", "MM", S, "Goods Movement", c("M_MSEG_BWA", "ACTVT", "01")),
            T("MI04", "MM", S, "Enter Inventory Count", c("M_ISEG_WIB", "ACTVT", "01")),
            T("ME23N", "MM", S, "Display Purchase Order", c("M_BEST_BSA", "ACTVT", "03")),
            T("ME2N", "MM", S, "Purchase Orders by PO Number", c("M_BEST_BSA", "ACTVT", "03")),
            T("MM03", "MM", S, "Display Material", c("M_MATE_STA", "ACTVT", "03")),
            T("MB52", "MM", S, "Warehouse Stocks of Material", c("M_MSEG_LGO", "ACTVT", "03")),
            F("MM_PUR_PO_MAINT_V2_SRV", "MM", A, "Fiori: Manage Purchase Orders", c("M_BEST_BSA", "ACTVT", "02")),
            // SD
            T("VA01", "SD", C, "Create Sales Order", c("V_VBAK_VKO", "ACTVT", "01")),
            T("VA02", "SD", C, "Change Sales Order", c("V_VBAK_VKO", "ACTVT", "02")),
            T("VF01", "SD", C, "Create Billing Document", c("V_VBRK_VKO", "ACTVT", "01")),
            T("VK11", "SD", C, "Create Condition Record", c("V_KONH_VKO", "ACTVT", "01")),
            T("FD32", "SD", A, "Change Customer Credit Management", c("F_KNKA_MAN", "ACTVT", "02")),
            T("VL01N", "SD", S, "Create Outbound Delivery", c("V_LIKP_VST", "ACTVT", "01")),
            T("VL02N", "SD", S, "Change Outbound Delivery", c("V_LIKP_VST", "ACTVT", "02")),
            T("VA03", "SD", S, "Display Sales Order", c("V_VBAK_VKO", "ACTVT", "03")),
            T("VA05", "SD", S, "List of Sales Orders", c("V_VBAK_VKO", "ACTVT", "03")),
            T("VF03", "SD", S, "Display Billing Document", c("V_VBRK_VKO", "ACTVT", "03")),
            // PP
            T("CO01", "PP", S, "Create Production Order", c("C_AFKO_AWK", "ACTVT", "01")),
            T("CO02", "PP", S, "Change Production Order", c("C_AFKO_AWK", "ACTVT", "02")),
            T("MD01", "PP", S, "MRP Run", c("M_MTDI_ORG", "ACTVT", "01")),
            T("CS01", "PP", C, "Create Bill of Material", c("C_STUE_BER", "ACTVT", "01")),
            T("CO11N", "PP", S, "Enter Time Ticket for Production Order", c("C_AFRU_AWK", "ACTVT", "01")),
            T("CO03", "PP", S, "Display Production Order", c("C_AFKO_AWK", "ACTVT", "03")),
            T("MD04", "PP", S, "Stock/Requirements List", c("M_MTDI_ORG", "ACTVT", "03")),
            T("CS03", "PP", S, "Display Bill of Material", c("C_STUE_BER", "ACTVT", "03")),
            // WM
            T("LT01", "WM", S, "Create Transfer Order", c("L_TCODE", "TCD", "LT01")),
            T("LT10", "WM", S, "Create Transfer Order from List", c("L_TCODE", "TCD", "LT10")),
            T("LT03", "WM", S, "Create TO for Delivery", c("L_TCODE", "TCD", "LT03")),
            T("LT12", "WM", S, "Confirm Transfer Order", c("L_TCODE", "TCD", "LT12")),
            T("LI11N", "WM", S, "Enter Inventory Count (WM)", c("L_TCODE", "TCD", "LI11N")),
            T("LX03", "WM", S, "Bin Status Report", c("L_TCODE", "TCD", "LX03")),
            T("LS24", "WM", S, "Display Quants for Material", c("L_TCODE", "TCD", "LS24")),
            // HR
            T("PA30", "HR", A, "Maintain HR Master Data", c("P_ORGIN", "AUTHC", "W")),
            T("PA40", "HR", A, "Personnel Actions", c("P_ORGIN", "AUTHC", "W")),
            T("PC00_M99_CALC", "HR", A, "Start Payroll", c("P_PCLX", "AUTHC", "U")),
            T("CAT2", "HR", S, "Time Sheet: Maintain Times", c("P_TCODE", "TCD", "CAT2")),
            T("PT60", "HR", C, "Time Evaluation", c("P_TCODE", "TCD", "PT60")),
            T("PA20", "HR", S, "Display HR Master Data", c("P_ORGIN", "AUTHC", "R")),
            F("HCMFAB_APPROVE_LEAVE_SRV", "HR", S, "Fiori: Approve Leave Requests", c("P_ORGIN", "AUTHC", "M")),
            F("HCMFAB_LEAVE_REQUEST_SRV", "HR", S, "Fiori: My Leave Requests", c("P_PERNR", "AUTHC", "W")),
            F("HCMFAB_MYPAYSTUBS_SRV", "HR", S, "Fiori: My Paystubs", c("P_PERNR", "AUTHC", "R")),
            F("HCMFAB_TIMESHEET_SRV", "HR", S, "Fiori: My Timesheet", c("P_PERNR", "AUTHC", "E")),
            // BC
            T("SE38", "BC", D, "ABAP Editor", c("S_DEVELOP", "ACTVT", "02")),
            T("SE80", "BC", D, "Object Navigator", c("S_DEVELOP", "ACTVT", "02")),
            T("SE11", "BC", D, "ABAP Dictionary Maintenance", c("S_DEVELOP", "ACTVT", "02")),
            T("SE37", "BC", A, "Function Builder", c("S_DEVELOP", "ACTVT", "16")),
            T("SU01", "BC", A, "User Maintenance", c("S_USER_GRP", "ACTVT", "02")),
            T("STMS", "BC", A, "Transport Management System", c("S_CTS_ADMI", "CTS_ADMFCT", "TABL")),
            T("SM37", "BC", S, "Job Overview", c("S_BTCH_JOB", "JOBACTION", "LIST")),
            T("ST22", "BC", S, "ABAP Runtime Error Analysis", c("S_ADMI_FCD", "S_ADMI_FCD", "ST0R")),
            // BW
            T("RSRT", "BW", S, "BW Query Monitor", c("S_RS_COMP", "ACTVT", "16")),
            T("RSA1", "BW", A, "Data Warehousing Workbench", c("S_RS_ADMWB", "ACTVT", "23")),
            // RFC
            R("BAPI_SALESORDER_CREATEFROMDAT2", "SD", C, "RFC: Create Sales Order", c("V_VBAK_VKO", "ACTVT", "01")),
            R("BAPI_PO_CREATE1", "MM", A, "RFC: Create Purchase Order", c("M_BEST_BSA", "ACTVT", "01")),
            R("BAPI_GOODSMVT_CREATE", "MM", S, "RFC: Post Goods Movement", c("M_MSEG_BWA", "ACTVT", "01")),
            R("BAPI_ACC_DOCUMENT_POST", "FI", A, "RFC: Post Accounting Document", c("F_BKPF_BUK", "ACTVT", "01"))
    );

    public static final Map<String, Entry> BY_ID;
    static {
        Map<String, Entry> m = new LinkedHashMap<>();
        for (Entry e : ENTRIES) m.put(e.id(), e);
        BY_ID = m;
    }

    public static List<Entry> entries() { return new ArrayList<>(ENTRIES); }
}
