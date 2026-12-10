*&---------------------------------------------------------------------*
*& Report Z_LICOPT_USAGE_EXTRACT
*&---------------------------------------------------------------------*
*& Exports the per-user 12-month usage footprint from the ST03N
*& workload statistics (monthly aggregates, table USERTCODE of
*& function module SWNC_COLLECTOR_GET_AGGREGATES) in the flat layout
*& expected by the RISE & S/4HANA License Optimization Suite:
*&
*&   SID,ACCOUNT,ENTRY_ID,ENTRY_TYPE,COUNTER,LAST_USED
*&
*& One row per user x transaction / OData service / RFC, summed over
*& the selected months. LAST_USED = last day of the latest month in
*& which the entry was used (ST03N monthly granularity).
*&
*& STATUS: TEMPLATE - NOT TESTED IN AN SAP SYSTEM.
*& Have an ABAP developer review it, especially:
*&   - the TASKTYPE codes for RFC / HTTP in your release (see ST03N
*&     expert mode, "Task type" list) -> constants lc_tt_*
*&   - the ENTRY_ID layout (name in the first 40 characters)
*& Run in the productive client of each system in scope. Read-only.
*& Requires S_TOOLS_EX (S_TOOLS_EX_A) to read other users' statistics.
*&---------------------------------------------------------------------*
REPORT z_licopt_usage_extract.

PARAMETERS: p_sid    TYPE char10 OBLIGATORY,             " label used in the tool, e.g. PRD_ECC
            p_months TYPE i DEFAULT 12 OBLIGATORY,       " number of full months back
            p_bgjob  AS CHECKBOX DEFAULT ' ',            " include background steps (normally off)
            p_file   TYPE string LOWER CASE OBLIGATORY
                     DEFAULT 'C:\temp\PRD_ECC__SUSG.csv'.

CONSTANTS: lc_tt_dialog TYPE c LENGTH 2 VALUE '01',  " dialog
           lc_tt_bg     TYPE c LENGTH 2 VALUE '04',  " background - verify
           lc_tt_rfc    TYPE c LENGTH 2 VALUE 'FE',  " RFC        - verify in your release
           lc_tt_http   TYPE c LENGTH 2 VALUE 'FC'.  " HTTP(S)    - verify in your release

TYPES: BEGIN OF ty_out,
         account    TYPE c LENGTH 40,
         entry_id   TYPE c LENGTH 60,
         entry_type TYPE c LENGTH 12,
         counter    TYPE p LENGTH 16 DECIMALS 0,
         last_used  TYPE d,
       END OF ty_out.

DATA: gt_out       TYPE HASHED TABLE OF ty_out WITH UNIQUE KEY account entry_id entry_type,
      gs_out       TYPE ty_out,
      gt_usertcode TYPE STANDARD TABLE OF swncaggusertcode,
      gs_usertcode TYPE swncaggusertcode,
      gv_start     TYPE d,
      gv_end       TYPE d,
      gv_name      TYPE string,
      gv_upper     TYPE string,
      gv_type      TYPE c LENGTH 12,
      gt_lines     TYPE STANDARD TABLE OF string,
      gv_line      TYPE string,
      gv_cnt       TYPE string.

START-OF-SELECTION.

  DO p_months TIMES.
    " first day of the month sy-index months before the current month
    gv_start = sy-datum.
    gv_start+6(2) = '01'.
    DO sy-index TIMES.
      gv_start = gv_start - 1.        " last day of previous month
      gv_start+6(2) = '01'.           " first day of that month
    ENDDO.
    " last day of that month
    gv_end = gv_start + 31.
    gv_end+6(2) = '01'.
    gv_end = gv_end - 1.

    CLEAR gt_usertcode.
    CALL FUNCTION 'SWNC_COLLECTOR_GET_AGGREGATES'
      EXPORTING
        component     = 'TOTAL'
        assigndsys    = sy-sysid
        periodtype    = 'M'
        periodstrt    = gv_start
      TABLES
        usertcode     = gt_usertcode
      EXCEPTIONS
        OTHERS        = 1.
    IF sy-subrc <> 0.
      WRITE: / 'No workload data for month starting', gv_start.
      CONTINUE.
    ENDIF.

    LOOP AT gt_usertcode INTO gs_usertcode.
      CHECK gs_usertcode-count > 0.
      CHECK gs_usertcode-account IS NOT INITIAL.

      gv_name  = gs_usertcode-entry_id(40).
      CONDENSE gv_name.
      CHECK gv_name IS NOT INITIAL.
      gv_upper = to_upper( gv_name ).

      " ---- classify the entry -------------------------------------
      CASE gs_usertcode-tasktype.
        WHEN lc_tt_dialog.
          gv_type = 'TCODE'.
        WHEN lc_tt_rfc.
          gv_type = 'RFC'.
        WHEN lc_tt_http.
          gv_type = 'ODATA'.
        WHEN lc_tt_bg.
          CHECK p_bgjob = abap_true.
          gv_type = 'TCODE'.
        WHEN OTHERS.
          CONTINUE.                    " update, spool, etc. are not user actions
      ENDCASE.

      " OData: reduce the URL to the service name (/sap/opu/odata/sap/<SERVICE>/...)
      IF gv_upper CS '/SAP/OPU/ODATA'.
        gv_type = 'ODATA'.
        DATA(lv_rest) = substring_after( val = gv_upper sub = '/SAP/OPU/ODATA/' ).
        IF lv_rest CS '/'.
          DATA(lv_ns) = substring_before( val = lv_rest sub = '/' ).        " namespace, e.g. SAP
          lv_rest = substring_after( val = lv_rest sub = '/' ).
          IF lv_rest CS '/'.
            lv_rest = substring_before( val = lv_rest sub = '/' ).
          ENDIF.
        ENDIF.
        gv_upper = lv_rest.
      ELSEIF gv_type = 'ODATA'.
        CONTINUE.                      " other HTTP traffic is not relevant
      ENDIF.

      CLEAR gs_out.
      gs_out-account    = to_upper( gs_usertcode-account ).
      gs_out-entry_id   = gv_upper.
      gs_out-entry_type = gv_type.
      READ TABLE gt_out INTO DATA(ls_old)
           WITH TABLE KEY account = gs_out-account entry_id = gs_out-entry_id entry_type = gs_out-entry_type.
      IF sy-subrc = 0.
        ls_old-counter = ls_old-counter + gs_usertcode-count.
        IF gv_end > ls_old-last_used.
          ls_old-last_used = gv_end.
        ENDIF.
        MODIFY TABLE gt_out FROM ls_old.
      ELSE.
        gs_out-counter   = gs_usertcode-count.
        gs_out-last_used = gv_end.
        INSERT gs_out INTO TABLE gt_out.
      ENDIF.
    ENDLOOP.
  ENDDO.

  " ---- write CSV ---------------------------------------------------
  APPEND 'SID,ACCOUNT,ENTRY_ID,ENTRY_TYPE,COUNTER,LAST_USED' TO gt_lines.
  LOOP AT gt_out INTO gs_out.
    gv_cnt = gs_out-counter.
    CONDENSE gv_cnt.
    gv_line = |{ p_sid },{ condense( gs_out-account ) },{ condense( gs_out-entry_id ) },| &&
              |{ condense( gs_out-entry_type ) },{ gv_cnt },{ gs_out-last_used }|.
    APPEND gv_line TO gt_lines.
  ENDLOOP.

  cl_gui_frontend_services=>gui_download(
    EXPORTING filename = p_file
              filetype = 'ASC'
              codepage = '4110'          " UTF-8
    CHANGING  data_tab = gt_lines
    EXCEPTIONS OTHERS  = 1 ).
  IF sy-subrc = 0.
    WRITE: / lines( gt_out ), 'user x entry rows written to', p_file.
  ELSE.
    WRITE: / 'Download failed - run in foreground with SAP GUI'.
  ENDIF.
