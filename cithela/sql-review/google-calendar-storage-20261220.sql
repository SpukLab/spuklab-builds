-- Staged Google Calendar connection and durable outbox. No external HTTP.
-- Owner initiates the connection through a server-authenticated RPC.
BEGIN;
CREATE TABLE cithela_private.cithela_google_calendar_connections (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.cithela_tenants(id),
 resource_id uuid NOT NULL,
 actor_id uuid NOT NULL REFERENCES auth.users(id),
 state text NOT NULL DEFAULT 'authorizing' CHECK(state IN ('authorizing','provisioning','active','review','disconnected')),
 calendar_id text UNIQUE,
 sealed_refresh_token text,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 last_synced_at timestamptz,
 UNIQUE(tenant_id,resource_id),
 FOREIGN KEY(tenant_id,resource_id) REFERENCES public.cithela_resources(tenant_id,id),
 CHECK(state<>'active' OR (calendar_id IS NOT NULL AND sealed_refresh_token IS NOT NULL)),
 CHECK(sealed_refresh_token IS NULL OR sealed_refresh_token ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'),
 CHECK(calendar_id IS NULL OR (length(calendar_id)<=512 AND calendar_id ~ '^[A-Za-z0-9._%+-]+@group\.calendar\.google\.com$'))
);
CREATE TABLE cithela_private.cithela_google_calendar_oauth_states(
 state_hash text PRIMARY KEY CHECK(state_hash ~ '^[A-Za-z0-9_-]{43}$'),
 connection_id uuid NOT NULL REFERENCES cithela_private.cithela_google_calendar_connections(id),
 sealed_verifier text NOT NULL CHECK(sealed_verifier ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'),
 expires_at timestamptz NOT NULL,
 consumed_at timestamptz
);
CREATE TABLE cithela_private.cithela_google_calendar_jobs(
 connection_id uuid NOT NULL REFERENCES cithela_private.cithela_google_calendar_connections(id),
 appointment_id uuid NOT NULL,
 tenant_id uuid NOT NULL,
 resource_id uuid NOT NULL,
 desired_operation text NOT NULL CHECK(desired_operation IN ('upsert','delete')),
 starts_at timestamptz,
 ends_at timestamptz,
 appointment_status text,
 generation bigint NOT NULL DEFAULT 1,
 next_attempt_at timestamptz NOT NULL DEFAULT now(),
 attempts integer NOT NULL DEFAULT 0,
 lease_id uuid,
 leased_until timestamptz,
 last_error text,
 PRIMARY KEY(connection_id,appointment_id),
 CHECK(desired_operation='delete' OR (starts_at IS NOT NULL AND ends_at>starts_at AND appointment_status IN ('pending','confirmed','attended','no_show')))
);
ALTER TABLE cithela_private.cithela_google_calendar_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE cithela_private.cithela_google_calendar_oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE cithela_private.cithela_google_calendar_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cithela_private.cithela_google_calendar_connections,cithela_private.cithela_google_calendar_oauth_states,cithela_private.cithela_google_calendar_jobs FROM PUBLIC,anon,authenticated,service_role;
-- Private storage only. No direct browser access, no tokens in public tables.
-- Service-only RPCs, OAuth callback, worker lease protocol and activation are
-- intentionally separate gates. Do not attach triggers before those are ready.
CREATE FUNCTION cithela_private.calendar_enqueue(p_connection uuid,p_appointment uuid,p_tenant uuid,p_resource uuid,p_operation text,p_start timestamptz,p_end timestamptz,p_status text)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM cithela_private.cithela_google_calendar_connections c WHERE c.id=p_connection AND c.tenant_id=p_tenant AND c.resource_id=p_resource AND c.state='active') THEN RETURN; END IF;
 INSERT INTO cithela_private.cithela_google_calendar_jobs(connection_id,appointment_id,tenant_id,resource_id,desired_operation,starts_at,ends_at,appointment_status)
 VALUES(p_connection,p_appointment,p_tenant,p_resource,p_operation,p_start,p_end,p_status)
 ON CONFLICT(connection_id,appointment_id) DO UPDATE SET
 desired_operation=EXCLUDED.desired_operation,starts_at=EXCLUDED.starts_at,ends_at=EXCLUDED.ends_at,
 appointment_status=EXCLUDED.appointment_status,generation=cithela_google_calendar_jobs.generation+1,
 next_attempt_at=now(),attempts=0,last_error=NULL;
END $$;
REVOKE ALL ON FUNCTION cithela_private.calendar_enqueue(uuid,uuid,uuid,uuid,text,timestamptz,timestamptz,text) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
