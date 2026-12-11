-- =========================================================================
-- DELTA ENGINE — MIGRATION 001 ROLLBACK: DROP EDGE LOG TABLES
-- =========================================================================
-- Target: Supabase PostgreSQL (Staging / Production)
-- Purpose: Safely rollback migration 001
-- =========================================================================

DROP TABLE IF EXISTS public.edge_telemetry_logs CASCADE;
DROP TABLE IF EXISTS public.edge_door_logs CASCADE;
