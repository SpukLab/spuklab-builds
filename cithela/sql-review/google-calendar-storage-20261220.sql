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
 sync_enabled boolean NOT NULL DEFAULT false,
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
 'state',coalesce(c.state,'not_connected'),'lastSyncedAt',c.last_synced_at,'syncEnabled',coalesce(c.sync_enabled,false))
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


-- Opt-in queue: no job is exported just because OAuth succeeded.
CREATE INDEX cithela_calendar_jobs_due ON cithela_private.cithela_google_calendar_jobs(connection_id,next_attempt_at);
CREATE FUNCTION cithela_private.calendar_sync_scope(p_actor uuid,p_tenant uuid,p_resource uuid)
RETURNS uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT c.id FROM cithela_private.cithela_google_calendar_connections c
 JOIN public.cithela_tenant_memberships m ON m.tenant_id=c.tenant_id AND m.user_id=c.actor_id
 JOIN auth.users u ON u.id=m.user_id JOIN public.cithela_tenants t ON t.id=c.tenant_id
 JOIN public.cithela_resources r ON r.tenant_id=c.tenant_id AND r.id=c.resource_id
 WHERE c.actor_id=p_actor AND c.tenant_id=p_tenant AND c.resource_id=p_resource
 AND m.role='owner' AND u.email_confirmed_at IS NOT NULL AND t.status='active' AND r.active
 AND c.state='active';
$$;
CREATE FUNCTION cithela_private.calendar_sync_enable(p_actor uuid,p_tenant uuid,p_resource uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE cid uuid;
BEGIN
 cid:=cithela_private.calendar_sync_scope(p_actor,p_tenant,p_resource);
 IF cid IS NULL THEN RETURN jsonb_build_object('ok',false,'code','owner_connection_required'); END IF;
 -- Pilot is intentionally only for subsequent appointment changes, no backfill.
 UPDATE cithela_private.cithela_google_calendar_connections SET sync_enabled=true,updated_at=now()
 WHERE id=cid AND state='active';
 RETURN jsonb_build_object('ok',FOUND,'code','sync_enabled');
END $$;
CREATE FUNCTION cithela_private.calendar_capture_appointment()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c record;
BEGIN
 -- Deletion or movement: cancel the old projection, even after a resource change.
 IF TG_OP='DELETE' OR (TG_OP='UPDATE' AND (OLD.tenant_id,OLD.resource_id,OLD.id) IS DISTINCT FROM (NEW.tenant_id,NEW.resource_id,NEW.id)) THEN
  FOR c IN SELECT id FROM cithela_private.cithela_google_calendar_connections
   WHERE tenant_id=OLD.tenant_id AND resource_id=OLD.resource_id AND state='active' AND sync_enabled
  LOOP
   PERFORM cithela_private.calendar_enqueue(c.id,OLD.id,OLD.tenant_id,OLD.resource_id,'delete',NULL,NULL,'cancelled');
  END LOOP;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 IF TG_OP='UPDATE' AND (OLD.tenant_id,OLD.resource_id,OLD.id,OLD.starts_at,OLD.ends_at,OLD.status) IS NOT DISTINCT FROM
 (NEW.tenant_id,NEW.resource_id,NEW.id,NEW.starts_at,NEW.ends_at,NEW.status) THEN RETURN NEW; END IF;
 FOR c IN SELECT id FROM cithela_private.cithela_google_calendar_connections
  WHERE tenant_id=NEW.tenant_id AND resource_id=NEW.resource_id AND state='active' AND sync_enabled
 LOOP
  PERFORM cithela_private.calendar_enqueue(c.id,NEW.id,NEW.tenant_id,NEW.resource_id,
   CASE WHEN NEW.status='cancelled' THEN 'delete' ELSE 'upsert' END,
   NEW.starts_at,NEW.ends_at,NEW.status);
 END LOOP;
 RETURN NEW;
END $$;
-- Attach only when deploying the tested migration; default sync_enabled=false.
CREATE TRIGGER cithela_calendar_appointment_outbox AFTER INSERT OR UPDATE OR DELETE ON public.cithela_appointments
 FOR EACH ROW EXECUTE FUNCTION cithela_private.calendar_capture_appointment();

CREATE FUNCTION cithela_private.calendar_claim_job(p_actor uuid,p_tenant uuid,p_resource uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE cid uuid; c cithela_private.cithela_google_calendar_connections%rowtype;
 j cithela_private.cithela_google_calendar_jobs%rowtype; lease uuid:=gen_random_uuid();
BEGIN
 cid:=cithela_private.calendar_sync_scope(p_actor,p_tenant,p_resource);
 IF cid IS NULL THEN RETURN jsonb_build_object('ok',false,'code','owner_connection_required'); END IF;
 SELECT * INTO c FROM cithela_private.cithela_google_calendar_connections WHERE id=cid AND state='active' AND sync_enabled FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','sync_disabled'); END IF;
 -- Serialize per connection, including token refresh. A bounded network request
 -- must finish well before this lease expires.
 IF EXISTS(SELECT 1 FROM cithela_private.cithela_google_calendar_jobs WHERE connection_id=cid AND leased_until>clock_timestamp())
 THEN RETURN jsonb_build_object('ok',false,'code','busy'); END IF;
 SELECT * INTO j FROM cithela_private.cithela_google_calendar_jobs
 WHERE connection_id=cid AND next_attempt_at<=clock_timestamp() AND (leased_until IS NULL OR leased_until<=clock_timestamp())
 ORDER BY next_attempt_at,appointment_id LIMIT 1 FOR UPDATE SKIP LOCKED;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',true,'code','empty'); END IF;
 UPDATE cithela_private.cithela_google_calendar_jobs SET lease_id=lease,leased_until=clock_timestamp()+interval '2 minutes'
 WHERE connection_id=cid AND appointment_id=j.appointment_id;
 RETURN jsonb_build_object('ok',true,'code','claimed','job',jsonb_build_object(
 'leaseId',lease,'generation',j.generation,
 'connection',jsonb_build_object('id',c.id,'actorId',c.actor_id,'tenantId',c.tenant_id,'resourceId',c.resource_id,
 'calendarId',c.calendar_id,'sealedRefreshToken',c.sealed_refresh_token,'state','active','appCreated',true,'scope','https://www.googleapis.com/auth/calendar.app.created'),
 'appointment',jsonb_build_object('id',j.appointment_id,'tenant_id',j.tenant_id,'resource_id',j.resource_id,
 'status',CASE WHEN j.desired_operation='delete' THEN 'cancelled' ELSE j.appointment_status END,'starts_at',j.starts_at,'ends_at',j.ends_at)));
END $$;
CREATE FUNCTION cithela_private.calendar_confirm_job(p_actor uuid,p_connection uuid,p_appointment uuid,p_lease uuid,p_generation bigint,p_rotated text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c cithela_private.cithela_google_calendar_connections%rowtype;
BEGIN
 SELECT * INTO c FROM cithela_private.cithela_google_calendar_connections WHERE id=p_connection AND actor_id=p_actor AND state='active' AND sync_enabled FOR UPDATE;
 IF NOT FOUND OR cithela_private.calendar_sync_scope(p_actor,c.tenant_id,c.resource_id) IS DISTINCT FROM c.id THEN RETURN false; END IF;
 IF NOT EXISTS(SELECT 1 FROM cithela_private.cithela_google_calendar_jobs WHERE connection_id=c.id AND appointment_id=p_appointment
 AND lease_id=p_lease AND generation=p_generation AND leased_until>clock_timestamp()+interval '15 seconds') THEN RETURN false; END IF;
 IF p_rotated IS NOT NULL THEN
  IF length(p_rotated)>12000 OR p_rotated !~ '^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$' THEN RETURN false; END IF;
  UPDATE cithela_private.cithela_google_calendar_connections SET sealed_refresh_token=p_rotated,updated_at=now() WHERE id=c.id;
 END IF;
 RETURN true;
END $$;
CREATE FUNCTION cithela_private.calendar_finish_job(p_actor uuid,p_connection uuid,p_appointment uuid,p_lease uuid,p_generation bigint,p_ok boolean,p_retry boolean,p_code text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c cithela_private.cithela_google_calendar_connections%rowtype; j cithela_private.cithela_google_calendar_jobs%rowtype;
BEGIN
 SELECT * INTO c FROM cithela_private.cithela_google_calendar_connections WHERE id=p_connection AND actor_id=p_actor FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO j FROM cithela_private.cithela_google_calendar_jobs WHERE connection_id=c.id AND appointment_id=p_appointment AND lease_id=p_lease FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF j.generation<>p_generation THEN
  UPDATE cithela_private.cithela_google_calendar_jobs SET lease_id=NULL,leased_until=NULL WHERE connection_id=c.id AND appointment_id=p_appointment;
  RETURN false;
 END IF;
 IF j.leased_until<=clock_timestamp() OR c.state<>'active' OR NOT c.sync_enabled THEN RETURN false; END IF;
 IF p_ok IS TRUE AND p_code IN ('created','updated','deleted','already_absent') THEN
  DELETE FROM cithela_private.cithela_google_calendar_jobs WHERE connection_id=c.id AND appointment_id=p_appointment;
  UPDATE cithela_private.cithela_google_calendar_connections SET last_synced_at=now() WHERE id=c.id;
  RETURN true;
 END IF;
 UPDATE cithela_private.cithela_google_calendar_jobs SET lease_id=NULL,leased_until=NULL,attempts=j.attempts+1,
 last_error=CASE WHEN p_code ~ '^[a-z_]{1,80}$' THEN p_code ELSE 'worker_review' END,
 next_attempt_at=CASE WHEN p_retry IS TRUE AND j.attempts<5 THEN now()+make_interval(secs=>least(900,30*(2^j.attempts)::int)) ELSE 'infinity'::timestamptz END
 WHERE connection_id=c.id AND appointment_id=p_appointment;
 IF p_code IN ('authorization_expired','calendar_scope_review') THEN
  UPDATE cithela_private.cithela_google_calendar_connections SET state='review',sync_enabled=false,updated_at=now() WHERE id=c.id;
 END IF;
 RETURN true;
END $$;
CREATE FUNCTION public.cithela_calendar_sync_enable(p_actor uuid,p_tenant uuid,p_resource uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT cithela_private.calendar_sync_enable(p_actor,p_tenant,p_resource); $$;
CREATE FUNCTION public.cithela_calendar_claim_job(p_actor uuid,p_tenant uuid,p_resource uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT cithela_private.calendar_claim_job(p_actor,p_tenant,p_resource); $$;
CREATE FUNCTION public.cithela_calendar_confirm_job(p_actor uuid,p_connection uuid,p_appointment uuid,p_lease uuid,p_generation bigint,p_rotated text) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT cithela_private.calendar_confirm_job(p_actor,p_connection,p_appointment,p_lease,p_generation,p_rotated); $$;
CREATE FUNCTION public.cithela_calendar_finish_job(p_actor uuid,p_connection uuid,p_appointment uuid,p_lease uuid,p_generation bigint,p_ok boolean,p_retry boolean,p_code text) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT cithela_private.calendar_finish_job(p_actor,p_connection,p_appointment,p_lease,p_generation,p_ok,p_retry,p_code); $$;
REVOKE ALL ON FUNCTION cithela_private.calendar_sync_scope(uuid,uuid,uuid),cithela_private.calendar_capture_appointment(),
 cithela_private.calendar_sync_enable(uuid,uuid,uuid),public.cithela_calendar_sync_enable(uuid,uuid,uuid),
 cithela_private.calendar_claim_job(uuid,uuid,uuid),public.cithela_calendar_claim_job(uuid,uuid,uuid),
 cithela_private.calendar_confirm_job(uuid,uuid,uuid,uuid,bigint,text),public.cithela_calendar_confirm_job(uuid,uuid,uuid,uuid,bigint,text),
 cithela_private.calendar_finish_job(uuid,uuid,uuid,uuid,bigint,boolean,boolean,text),public.cithela_calendar_finish_job(uuid,uuid,uuid,uuid,bigint,boolean,boolean,text)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION cithela_private.calendar_sync_enable(uuid,uuid,uuid),public.cithela_calendar_sync_enable(uuid,uuid,uuid),
 cithela_private.calendar_claim_job(uuid,uuid,uuid),public.cithela_calendar_claim_job(uuid,uuid,uuid),
 cithela_private.calendar_confirm_job(uuid,uuid,uuid,uuid,bigint,text),public.cithela_calendar_confirm_job(uuid,uuid,uuid,uuid,bigint,text),
 cithela_private.calendar_finish_job(uuid,uuid,uuid,uuid,bigint,boolean,boolean,text),public.cithela_calendar_finish_job(uuid,uuid,uuid,uuid,bigint,boolean,boolean,text)
 TO service_role;


-- Disconnect freezes the queue immediately. Never delete the user's Google
-- calendar or events. Failed revocation leaves the encrypted token for retry.
CREATE FUNCTION cithela_private.calendar_disconnect_prepare(p_actor uuid,p_tenant uuid,p_resource uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE c cithela_private.cithela_google_calendar_connections%rowtype;
BEGIN
 SELECT * INTO c FROM cithela_private.cithela_google_calendar_connections
 WHERE actor_id=p_actor AND tenant_id=p_tenant AND resource_id=p_resource AND state IN ('active','review','disconnected') FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','connection_unavailable'); END IF;
 IF NOT EXISTS(SELECT 1 FROM public.cithela_tenant_memberships m JOIN auth.users u ON u.id=m.user_id
 WHERE m.user_id=p_actor AND m.tenant_id=c.tenant_id AND m.role='owner' AND u.email_confirmed_at IS NOT NULL)
 THEN RETURN jsonb_build_object('ok',false,'code','owner_required'); END IF;
 UPDATE cithela_private.cithela_google_calendar_connections SET state='review',sync_enabled=false,updated_at=now() WHERE id=c.id AND state<>'disconnected';
 IF EXISTS(SELECT 1 FROM cithela_private.cithela_google_calendar_jobs WHERE connection_id=c.id AND leased_until>clock_timestamp())
 THEN RETURN jsonb_build_object('ok',false,'code','worker_draining'); END IF;
 IF c.sealed_refresh_token IS NULL THEN
  UPDATE cithela_private.cithela_google_calendar_connections SET state='disconnected',sync_enabled=false,updated_at=now() WHERE id=c.id;
  RETURN jsonb_build_object('ok',true,'code','already_disconnected');
 END IF;
 RETURN jsonb_build_object('ok',true,'code','revocation_ready','actorId',c.actor_id,'connectionId',c.id,'tenantId',c.tenant_id,'resourceId',c.resource_id,'sealedRefreshToken',c.sealed_refresh_token);
END $$;
CREATE FUNCTION cithela_private.calendar_disconnect_finish(p_actor uuid,p_connection uuid,p_token text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 UPDATE cithela_private.cithela_google_calendar_connections SET state='disconnected',sync_enabled=false,sealed_refresh_token=NULL,updated_at=now()
 WHERE id=p_connection AND actor_id=p_actor AND state='review' AND sealed_refresh_token=p_token;
 IF NOT FOUND THEN RETURN false; END IF;
 DELETE FROM cithela_private.cithela_google_calendar_jobs WHERE connection_id=p_connection;
 RETURN true;
END $$;
CREATE FUNCTION public.cithela_calendar_disconnect_prepare(p_actor uuid,p_tenant uuid,p_resource uuid) RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT cithela_private.calendar_disconnect_prepare(p_actor,p_tenant,p_resource); $$;
CREATE FUNCTION public.cithela_calendar_disconnect_finish(p_actor uuid,p_connection uuid,p_token text) RETURNS boolean LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT cithela_private.calendar_disconnect_finish(p_actor,p_connection,p_token); $$;
REVOKE ALL ON FUNCTION cithela_private.calendar_disconnect_prepare(uuid,uuid,uuid),public.cithela_calendar_disconnect_prepare(uuid,uuid,uuid),cithela_private.calendar_disconnect_finish(uuid,uuid,text),public.cithela_calendar_disconnect_finish(uuid,uuid,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION cithela_private.calendar_disconnect_prepare(uuid,uuid,uuid),public.cithela_calendar_disconnect_prepare(uuid,uuid,uuid),cithela_private.calendar_disconnect_finish(uuid,uuid,text),public.cithela_calendar_disconnect_finish(uuid,uuid,text) TO service_role;

COMMIT;
