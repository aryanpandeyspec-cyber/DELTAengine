-- =========================================================================
-- DELTA ENGINE — MIGRATION 001: CREATE EDGE LOG TABLES
-- =========================================================================
-- Target: Supabase PostgreSQL (Staging / Production)
-- Purpose: Create missing edge telemetry & door logs with RLS defense
-- =========================================================================

-- 1. Create edge_telemetry_logs table
CREATE TABLE IF NOT EXISTS public.edge_telemetry_logs (
    id BIGSERIAL PRIMARY KEY,
    hall_id TEXT NOT NULL,
    camera_id TEXT,
    occupancy INTEGER NOT NULL DEFAULT 0,
    capacity INTEGER NOT NULL DEFAULT 250,
    occupied_percent INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'NOMINAL',
    source TEXT,
    recorded_at TIMESTAMPTZ NOT NULL,
    synced_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW())
);

-- 2. Create edge_door_logs table
CREATE TABLE IF NOT EXISTS public.edge_door_logs (
    id BIGSERIAL PRIMARY KEY,
    gate_id TEXT NOT NULL,
    direction TEXT NOT NULL,
    occupancy INTEGER NOT NULL DEFAULT 0,
    recorded_at TIMESTAMPTZ NOT NULL,
    synced_at TIMESTAMPTZ DEFAULT TIMEZONE('utc'::text, NOW())
);

-- 3. Enable Row Level Security (RLS)
ALTER TABLE public.edge_telemetry_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.edge_door_logs ENABLE ROW LEVEL SECURITY;

-- 4. Restrict table management strictly to backend service_role
DROP POLICY IF EXISTS "Allow service role on edge_telemetry_logs" ON public.edge_telemetry_logs;
CREATE POLICY "Allow service role on edge_telemetry_logs" 
ON public.edge_telemetry_logs FOR ALL TO service_role USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Allow service role on edge_door_logs" ON public.edge_door_logs;
CREATE POLICY "Allow service role on edge_door_logs" 
ON public.edge_door_logs FOR ALL TO service_role USING (true) WITH CHECK (true);

-- 5. Revoke dangerous table grants from anon & authenticated
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.edge_telemetry_logs, public.edge_door_logs FROM anon, authenticated;
GRANT ALL ON public.edge_telemetry_logs, public.edge_door_logs TO service_role;
