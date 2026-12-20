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

-- The Edge endpoint must verify the Supabase JWT with auth.getUser() before
-- supplying p_actor. Only server_role can call these wrappers.
CREATE FUNCTION cithela_private.calendar_begin(p_actor uuid,p_tenant uuid,p_resource uuid,p_connection uuid,p_hash text,p_verifier text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_connection IS NULL OR p_hash IS NULL OR p_hash !~ '^[A-Za-z0-9_-]{43}$'
 OR p_verifier IS NULL OR length(p_verifier)>1024 OR p_verifier !~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'
 THEN RETURN jsonb_build_object('ok',false,'code','invalid_authorization'); END IF;
 IF NOT EXISTS(SELECT 1 FROM public.cithela_tenant_memberships m
 JOIN auth.users u ON u.id=m.user_id JOIN public.cithela_tenants t ON t.id=m.tenant_id
 JOIN public.cithela_resources r ON r.tenant_id=t.id
 WHERE m.tenant_id=p_tenant AND m.user_id=p_actor AND m.role='owner' AND u.email_confirmed_at IS NOT NULL
 AND t.status='active' AND r.id=p_resource AND r.active)
 THEN RETURN jsonb_build_object('ok',false,'code','owner_required'); END IF;
 -- An expired, unused authorization can be discarded safely; never recycle
 -- a provisioning/active/review connection or a consumed state.
 PERFORM 1 FROM cithela_private.cithela_google_calendar_connections c WHERE c.tenant_id=p_tenant AND c.resource_id=p_resource FOR UPDATE;
 DELETE FROM cithela_private.cithela_google_calendar_oauth_states s USING cithela_private.cithela_google_calendar_connections c
 WHERE s.connection_id=c.id AND c.tenant_id=p_tenant AND c.resource_id=p_resource AND c.state='authorizing' AND s.consumed_at IS NULL AND s.expires_at<=statement_timestamp();
 DELETE FROM cithela_private.cithela_google_calendar_connections c WHERE c.tenant_id=p_tenant AND c.resource_id=p_resource AND c.state='authorizing' AND NOT EXISTS(SELECT 1 FROM cithela_private.cithela_google_calendar_oauth_states s WHERE s.connection_id=c.id);
 -- Do not replace an existing connection or retry ambiguous remote creation.
 -- Recovery/reconnect must be explicit and inspect existing calendar first.
 INSERT INTO cithela_private.cithela_google_calendar_connections(id,tenant_id,resource_id,actor_id)
 VALUES(p_connection,p_tenant,p_resource,p_actor);
 INSERT INTO cithela_private.cithela_google_calendar_oauth_states(state_hash,connection_id,sealed_verifier,expires_at)
 VALUES(p_hash,p_connection,p_verifier,statement_timestamp()+interval '10 minutes');
 RETURN jsonb_build_object('ok',true,'code','authorization_started');
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'code','connection_or_state_exists');
END $$;
CREATE FUNCTION cithela_private.calendar_consume(p_actor uuid,p_hash text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE s cithela_private.cithela_google_calendar_oauth_states%rowtype;
 c cithela_private.cithela_google_calendar_connections%rowtype;
BEGIN
 SELECT * INTO s FROM cithela_private.cithela_google_calendar_oauth_states WHERE state_hash=p_hash FOR UPDATE;
 IF NOT FOUND OR s.consumed_at IS NOT NULL OR s.expires_at<=statement_timestamp()
 THEN RETURN jsonb_build_object('ok',false,'code','invalid_or_expired_state'); END IF;
 SELECT * INTO c FROM cithela_private.cithela_google_calendar_connections WHERE id=s.connection_id AND actor_id=p_actor FOR UPDATE;
 IF NOT FOUND OR c.state<>'authorizing' THEN RETURN jsonb_build_object('ok',false,'code','connection_unavailable'); END IF;
 IF NOT EXISTS(SELECT 1 FROM public.cithela_tenant_memberships m
 JOIN auth.users u ON u.id=m.user_id JOIN public.cithela_tenants t ON t.id=m.tenant_id
 JOIN public.cithela_resources r ON r.tenant_id=t.id
 WHERE m.tenant_id=c.tenant_id AND m.user_id=c.actor_id AND m.role='owner' AND u.email_confirmed_at IS NOT NULL
 AND t.status='active' AND r.id=c.resource_id AND r.active)
 THEN RETURN jsonb_build_object('ok',false,'code','owner_required'); END IF;
 UPDATE cithela_private.cithela_google_calendar_oauth_states SET consumed_at=statement_timestamp() WHERE state_hash=p_hash;
 UPDATE cithela_private.cithela_google_calendar_connections SET state='provisioning',updated_at=statement_timestamp() WHERE id=c.id;
 RETURN jsonb_build_object('ok',true,'code','state_consumed','actorId',c.actor_id,'tenantId',c.tenant_id,
 'resourceId',c.resource_id,'connectionId',c.id,'sealedVerifier',s.sealed_verifier);
END $$;
CREATE FUNCTION public.cithela_calendar_begin(p_actor uuid,p_tenant uuid,p_resource uuid,p_connection uuid,p_hash text,p_verifier text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT cithela_private.calendar_begin(p_actor,p_tenant,p_resource,p_connection,p_hash,p_verifier); $$;
CREATE FUNCTION public.cithela_calendar_consume(p_actor uuid,p_hash text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT cithela_private.calendar_consume(p_actor,p_hash); $$;
REVOKE ALL ON FUNCTION cithela_private.calendar_begin(uuid,uuid,uuid,uuid,text,text),public.cithela_calendar_begin(uuid,uuid,uuid,uuid,text,text),
 cithela_private.calendar_consume(uuid,text),public.cithela_calendar_consume(uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA cithela_private TO service_role;
GRANT EXECUTE ON FUNCTION cithela_private.calendar_begin(uuid,uuid,uuid,uuid,text,text),public.cithela_calendar_begin(uuid,uuid,uuid,uuid,text,text),
 cithela_private.calendar_consume(uuid,text),public.cithela_calendar_consume(uuid,text) TO service_role;


-- Status returns only connection metadata for owner resources. No credentials.
CREATE FUNCTION cithela_private.calendar_status(p_actor uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 SELECT jsonb_build_object('ok',true,'resources',coalesce(jsonb_agg(jsonb_build_object(
 'tenantId',t.id,'tenantName',t.display_name,'resourceId',r.id,'resourceName',r.name,
 'state',coalesce(c.state,'not_connected'),'lastSyncedAt',c.last_synced_at)
 ORDER BY t.display_name,r.name),'[]'::jsonb))
 FROM public.cithela_tenant_memberships m JOIN auth.users u ON u.id=m.user_id
 JOIN public.cithela_tenants t ON t.id=m.tenant_id JOIN public.cithela_resources r ON r.tenant_id=t.id
 LEFT JOIN cithela_private.cithela_google_calendar_connections c ON c.tenant_id=t.id AND c.resource_id=r.id
 WHERE m.user_id=p_actor AND m.role='owner' AND u.email_confirmed_at IS NOT NULL AND t.status='active' AND r.active;
$$;
-- Persist encrypted refresh token BEFORE remote creation. No blind retry after
-- an ambiguous create. Mark review instead; preserve token for safe recovery.
CREATE FUNCTION cithela_private.calendar_provision(p_actor uuid,p_connection uuid,p_token text,p_calendar text,p_phase text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c cithela_private.cithela_google_calendar_connections%rowtype;
BEGIN
 SELECT * INTO c FROM cithela_private.cithela_google_calendar_connections WHERE id=p_connection AND actor_id=p_actor FOR UPDATE;
 IF NOT FOUND OR c.state<>'provisioning' THEN RETURN jsonb_build_object('ok',false,'code','connection_unavailable'); END IF;
 IF p_phase='review' THEN
  UPDATE cithela_private.cithela_google_calendar_connections SET state='review',updated_at=now() WHERE id=c.id;
  RETURN jsonb_build_object('ok',true,'code','review_required');
 END IF;
 IF NOT EXISTS(SELECT 1 FROM public.cithela_tenant_memberships m JOIN auth.users u ON u.id=m.user_id
 JOIN public.cithela_tenants t ON t.id=m.tenant_id JOIN public.cithela_resources r ON r.tenant_id=t.id
 WHERE m.user_id=p_actor AND m.tenant_id=c.tenant_id AND m.role='owner' AND u.email_confirmed_at IS NOT NULL
 AND t.status='active' AND r.id=c.resource_id AND r.active) THEN RETURN jsonb_build_object('ok',false,'code','owner_required'); END IF;
 IF p_phase='token' AND c.sealed_refresh_token IS NULL AND p_token IS NOT NULL AND length(p_token)<=12000 AND p_token ~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' AND p_calendar IS NULL THEN
  UPDATE cithela_private.cithela_google_calendar_connections SET sealed_refresh_token=p_token,updated_at=now() WHERE id=c.id;
  RETURN jsonb_build_object('ok',true,'code','token_staged');
 ELSIF p_phase='calendar' AND c.sealed_refresh_token IS NOT NULL AND p_token IS NULL AND p_calendar IS NOT NULL AND length(p_calendar)<=512 AND p_calendar ~ '^[A-Za-z0-9._%+-]+@group\.calendar\.google\.com$' THEN
  UPDATE cithela_private.cithela_google_calendar_connections SET calendar_id=p_calendar,state='active',updated_at=now() WHERE id=c.id;
  RETURN jsonb_build_object('ok',true,'code','calendar_connected');
 END IF;
 RETURN jsonb_build_object('ok',false,'code','invalid_provisioning');
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'code','calendar_conflict');
END $$;
CREATE FUNCTION public.cithela_calendar_status(p_actor uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT cithela_private.calendar_status(p_actor); $$;
CREATE FUNCTION public.cithela_calendar_provision(p_actor uuid,p_connection uuid,p_token text,p_calendar text,p_phase text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT cithela_private.calendar_provision(p_actor,p_connection,p_token,p_calendar,p_phase); $$;
REVOKE ALL ON FUNCTION cithela_private.calendar_status(uuid),public.cithela_calendar_status(uuid),cithela_private.calendar_provision(uuid,uuid,text,text,text),public.cithela_calendar_provision(uuid,uuid,text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION cithela_private.calendar_status(uuid),public.cithela_calendar_status(uuid),cithela_private.calendar_provision(uuid,uuid,text,text,text),public.cithela_calendar_provision(uuid,uuid,text,text,text) TO service_role;

COMMIT;
