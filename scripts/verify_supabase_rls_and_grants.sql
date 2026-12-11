-- ==============================================================================
-- DELTA ENGINE — SUPABASE POSTGRESQL RLS & PERMISSION VERIFICATION AUDIT
-- ==============================================================================
-- File: scripts/verify_supabase_rls_and_grants.sql
-- Description:
--   Independent security audit script to verify effective table grants,
--   Row Level Security (RLS) enforcement status, and active access policies
--   across all public DELTA Engine tables.
--
-- Intended Execution:
--   Run in Supabase SQL Editor or via psql / pgAdmin with postgres/service role.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. INSPECT EFFECTIVE TABLE PERMISSIONS BY ROLE
-- ------------------------------------------------------------------------------
-- Checks table privileges granted to 'anon', 'authenticated', and 'service_role'.
-- Expected baseline:
--   - 'anon' and 'authenticated' must ONLY possess SELECT privileges (or no privileges).
--   - 'anon' and 'authenticated' must NEVER possess INSERT, UPDATE, DELETE, or TRUNCATE.
--   - 'service_role' may possess ALL privileges.
-- ------------------------------------------------------------------------------

SELECT 
    grantee,
    table_schema,
    table_name,
    privilege_type,
    is_grantable
FROM 
    information_schema.role_table_grants
WHERE 
    table_schema = 'public' 
    AND grantee IN ('anon', 'authenticated', 'service_role', 'public')
ORDER BY 
    table_name, 
    grantee, 
    privilege_type;

-- ------------------------------------------------------------------------------
-- 2. VERIFY ROW LEVEL SECURITY (RLS) ENFORCEMENT ON ALL PUBLIC TABLES
-- ------------------------------------------------------------------------------
-- Every operational and telemetry table must have rowsecurity = true.
-- Tables with rowsecurity = false are flagged as CRITICAL security risks.
-- ------------------------------------------------------------------------------

SELECT 
    c.relname AS table_name,
    c.relrowsecurity AS rls_enabled,
    c.relforcerowsecurity AS rls_enforced_for_table_owners,
    CASE 
        WHEN c.relrowsecurity = true THEN 'PASS: RLS Enabled'
        ELSE 'FAIL: RLS DISABLED (CRITICAL)'
    END AS compliance_status
FROM 
    pg_class c
JOIN 
    pg_namespace n ON n.oid = c.relnamespace
WHERE 
    n.nspname = 'public' 
    AND c.relkind = 'r'
ORDER BY 
    c.relname;

-- ------------------------------------------------------------------------------
-- 3. INSPECT ACTIVE ROW LEVEL SECURITY POLICIES (pg_policies)
-- ------------------------------------------------------------------------------
-- Audits all defined policies for command coverage (SELECT, INSERT, ALL),
-- target roles (anon, authenticated, service_role), and policy qualifiers (USING / WITH CHECK).
-- ------------------------------------------------------------------------------

SELECT 
    schemaname,
    tablename,
    policyname,
    permissive,
    roles,
    cmd,
    qual AS using_expression,
    with_check AS with_check_expression
FROM 
    pg_policies
WHERE 
    schemaname = 'public'
ORDER BY 
    tablename, 
    policyname;

-- ------------------------------------------------------------------------------
-- 4. AUTOMATED VULNERABILITY AUDIT (Flag Dangerous Grants)
-- ------------------------------------------------------------------------------
-- Returns rows ONLY if an untrusted role possesses mutation privileges.
-- If this query returns 0 rows, the role-grant boundary is secure.
-- ------------------------------------------------------------------------------

SELECT 
    grantee,
    table_name,
    privilege_type,
    'VIOLATION: Untrusted role has mutating table grant' AS security_alert
FROM 
    information_schema.role_table_grants
WHERE 
    table_schema = 'public'
    AND grantee IN ('anon', 'authenticated', 'public')
    AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
ORDER BY 
    table_name, grantee;

-- ------------------------------------------------------------------------------
-- 5. SPECIFIC TABLE AUDIT: TELEMETRY, PASSAGES, AUDITS, STATE
-- ------------------------------------------------------------------------------
-- Validates policies specifically on edge logs and operational state tables.
-- ------------------------------------------------------------------------------

SELECT 
    tablename,
    policyname,
    roles,
    cmd,
    CASE 
        WHEN 'service_role' = ANY(roles) AND NOT ('anon' = ANY(roles) OR 'authenticated' = ANY(roles)) 
             AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL') 
             THEN 'PASS: Mutating access strictly isolated to backend service_role'
        WHEN cmd = 'SELECT' 
             THEN 'PASS: Read-only access permitted for hydration'
        ELSE 'WARNING: Review policy scope for potential data tampering'
    END AS policy_evaluation
FROM 
    pg_policies
WHERE 
    schemaname = 'public'
    AND tablename IN ('speakers', 'halls', 'topics', 'schedule_mappings', 'edge_telemetry_logs', 'edge_door_logs');

-- ------------------------------------------------------------------------------
-- 6. AUDIT SUMMARY REPORT (DO BLOCK WITH NOTICE OUTPUT)
-- ------------------------------------------------------------------------------

DO $$
DECLARE
    v_open_tables INTEGER;
    v_unprotected_grants INTEGER;
    v_total_tables INTEGER;
BEGIN
    -- Check for tables missing RLS
    SELECT COUNT(*) INTO v_open_tables
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relrowsecurity = false;

    -- Check for dangerous mutation grants
    SELECT COUNT(*) INTO v_unprotected_grants
    FROM information_schema.role_table_grants
    WHERE table_schema = 'public'
      AND grantee IN ('anon', 'authenticated', 'public')
      AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE');

    SELECT COUNT(*) INTO v_total_tables
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r';

    RAISE NOTICE '=======================================================';
    RAISE NOTICE 'DELTA ENGINE SUPABASE RLS VERIFICATION AUDIT COMPLETE';
    RAISE NOTICE 'Total public tables: %', v_total_tables;
    RAISE NOTICE 'Tables missing RLS: % (Target: 0)', v_open_tables;
    RAISE NOTICE 'Dangerous mutation grants on anon/authenticated: % (Target: 0)', v_unprotected_grants;
    
    IF v_open_tables = 0 AND v_unprotected_grants = 0 THEN
        RAISE NOTICE 'VERDICT: PASS - Supabase role permissions and RLS are fully hardened.';
    ELSE
        RAISE WARNING 'VERDICT: FAIL - Security violations detected. Execute supabase_schema.sql to apply hardening.';
    END IF;
    RAISE NOTICE '=======================================================';
END $$;
