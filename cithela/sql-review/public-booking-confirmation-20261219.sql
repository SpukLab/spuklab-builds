-- Staged review: public online booking confirmation; do not run before isolated tests.
-- Existing configured establishments retain manual approval. New settings default to automatic.
BEGIN;
ALTER TABLE public.cithela_public_booking_settings
 ADD COLUMN confirmation_mode text NOT NULL DEFAULT 'manual'
 CHECK (confirmation_mode IN ('automatic','manual'));
ALTER TABLE public.cithela_public_booking_settings ALTER COLUMN confirmation_mode SET DEFAULT 'automatic';

CREATE OR REPLACE FUNCTION cithela_private.public_booking_catalog(p_slug text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid;v_name text;v_tz text;v_locale text;
  v_theme text;v_logo text;v_brand_updated timestamptz;
  v_services jsonb;v_resources jsonb;
begin
  if p_slug is null or length(p_slug)>50 or p_slug !~ '^[a-z0-9][a-z0-9-]{2,49}$'
    then return jsonb_build_object('ok',false,'code','not_found'); end if;
  select t.id,t.display_name,t.timezone,s.locale,t.brand_theme,t.logo_object_path,t.branding_updated_at
    into v_tenant,v_name,v_tz,v_locale,v_theme,v_logo,v_brand_updated
    from public.cithela_public_booking_slug_routes r
    join public.cithela_public_booking_settings s on s.tenant_id=r.tenant_id
    join public.cithela_tenants t on t.id=s.tenant_id
    where r.slug=p_slug and s.enabled and t.status='active';
  if v_tenant is null then return jsonb_build_object('ok',false,'code','not_found'); end if;
  if not coalesce((cithela_private.commercial_entitlement_snapshot(v_tenant)->>'can_book')::boolean,false)
    then return jsonb_build_object('ok',false,'code','not_available'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,
    'duration_min',duration_min,'deposit_amount_minor',deposit_amount_minor,
    'deposit_currency',deposit_currency) order by name),'[]'::jsonb)
    into v_services from public.cithela_services where tenant_id=v_tenant and active;
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by name),'[]'::jsonb)
    into v_resources from public.cithela_resources where tenant_id=v_tenant and active;
  -- The path is not a secret; the public browser validates tenant-specific immutable logo filename.
  return jsonb_build_object('ok',true,'tenant_id',v_tenant,'name',v_name,
    'timezone',v_tz,'locale',v_locale,'services',v_services,'resources',v_resources,
    'brand_theme',v_theme,'logo_object_path',v_logo,'branding_updated_at',v_brand_updated,
    'confirmation_mode',(select s.confirmation_mode from public.cithela_public_booking_settings s where s.tenant_id=v_tenant));
end $function$;

-- New RPC keeps all previous callers compatible (including locale-only updates).
CREATE FUNCTION cithela_private.public_booking_config_v2(p_tenant_id uuid,p_save boolean,p_slug text,p_enabled boolean,p_locale text,p_confirmation_mode text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_out jsonb; v_mode text;
BEGIN
 IF auth.uid() IS NULL THEN RETURN jsonb_build_object('ok',false,'code','unauthenticated'); END IF;
 IF NOT EXISTS(SELECT 1 FROM public.cithela_tenant_memberships m WHERE m.tenant_id=p_tenant_id AND m.user_id=auth.uid() AND m.role IN ('owner','admin'))
 THEN RETURN jsonb_build_object('ok',false,'code','forbidden'); END IF;
 IF p_confirmation_mode IS NOT NULL AND p_confirmation_mode NOT IN ('automatic','manual')
 THEN RETURN jsonb_build_object('ok',false,'code','invalid_settings'); END IF;
 IF p_save THEN PERFORM 1 FROM public.cithela_tenants WHERE id=p_tenant_id FOR UPDATE; END IF;
 v_out:=cithela_private.public_booking_config(p_tenant_id,p_save,p_slug,p_enabled,p_locale);
 IF NOT coalesce((v_out->>'ok')::boolean,false) THEN RETURN v_out; END IF;
 IF p_save AND p_confirmation_mode IS NOT NULL THEN
   UPDATE public.cithela_public_booking_settings SET confirmation_mode=p_confirmation_mode,updated_at=now() WHERE tenant_id=p_tenant_id;
 END IF;
 SELECT confirmation_mode INTO v_mode FROM public.cithela_public_booking_settings WHERE tenant_id=p_tenant_id;
 RETURN v_out||jsonb_build_object('confirmation_mode',coalesce(v_mode,'automatic'));
END $$;
REVOKE ALL ON FUNCTION cithela_private.public_booking_config_v2(uuid,boolean,text,boolean,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION cithela_private.public_booking_config_v2(uuid,boolean,text,boolean,text,text) TO authenticated;
CREATE FUNCTION public.cithela_public_booking_config_v2(p_tenant_id uuid,p_save boolean DEFAULT false,p_slug text DEFAULT NULL,p_enabled boolean DEFAULT NULL,p_locale text DEFAULT NULL,p_confirmation_mode text DEFAULT NULL)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT cithela_private.public_booking_config_v2(p_tenant_id,p_save,p_slug,p_enabled,p_locale,p_confirmation_mode);
$$;
REVOKE ALL ON FUNCTION public.cithela_public_booking_config_v2(uuid,boolean,text,boolean,text,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cithela_public_booking_config_v2(uuid,boolean,text,boolean,text,text) TO authenticated;

-- Only public, non-coverage reservations use this new route. Original authenticated
-- booking function remains the sole validator for identity, person, entitlement, slots,
-- request id and exclusion constraints. Both actions commit in a single transaction.
CREATE FUNCTION cithela_private.public_booking_create_v2(p_slug text,p_tenant_id uuid,p_request_id text,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v_out jsonb; v_mode text; v_appt public.cithela_appointments%rowtype; v_actor uuid:=auth.uid();
BEGIN
 IF v_actor IS NULL THEN RETURN jsonb_build_object('ok',false,'code','unauthenticated'); END IF;
 IF p_slug IS NULL OR p_slug !~ '^[a-z0-9][a-z0-9-]{2,49}$' THEN RETURN jsonb_build_object('ok',false,'code','not_available'); END IF;
 -- Lock the tenant before reading settings, same lock as existing reservation and v2 settings.
 PERFORM 1 FROM public.cithela_tenants WHERE id=p_tenant_id AND status='active' FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','not_available'); END IF;
 SELECT s.confirmation_mode INTO v_mode FROM public.cithela_public_booking_settings s
 JOIN public.cithela_public_booking_slug_routes r ON r.tenant_id=s.tenant_id
 WHERE s.tenant_id=p_tenant_id AND r.slug=p_slug AND s.enabled;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','not_available'); END IF;
 v_out:=cithela_private.patient_booking_create(p_tenant_id,p_request_id,p_payload);
 IF NOT coalesce((v_out->>'ok')::boolean,false) THEN RETURN v_out; END IF;
 SELECT * INTO STRICT v_appt FROM public.cithela_appointments a
 WHERE a.tenant_id=p_tenant_id AND a.id=(v_out->'appointment'->>'id')::uuid
 AND EXISTS(SELECT 1 FROM public.cithela_patient_links l WHERE l.tenant_id=a.tenant_id AND l.person_id=a.person_id AND l.user_id=v_actor)
 FOR UPDATE;
 -- Do not confirm a replayed request or an unpaid deposit. Return current stored state.
 IF NOT coalesce((v_out->>'replayed')::boolean,false) AND v_mode='automatic'
 AND v_appt.status='pending' AND v_appt.deposit_amount_minor=0 AND v_appt.deposit_status='not_required' THEN
   UPDATE public.cithela_appointments SET status='confirmed',row_version=row_version+1,updated_at=now()
   WHERE id=v_appt.id AND tenant_id=p_tenant_id RETURNING * INTO v_appt;
   INSERT INTO public.cithela_operational_events(tenant_id,actor_user_id,event_type,entity_type,entity_id,payload)
   VALUES(p_tenant_id,v_actor,'appointment_confirmed','appointment',v_appt.id,
     jsonb_build_object('request_id',p_request_id,'row_version',v_appt.row_version,'confirmation_mode','automatic','patient_initiated',true));
   v_out:=v_out||jsonb_build_object('appointment',to_jsonb(v_appt));
   UPDATE public.cithela_channel_requests SET response=v_out
   WHERE tenant_id=p_tenant_id AND request_id=p_request_id AND actor_user_id=v_actor AND command='patient.booking.create';
 END IF;
 RETURN v_out||jsonb_build_object('appointment',to_jsonb(v_appt));
END $$;
REVOKE ALL ON FUNCTION cithela_private.public_booking_create_v2(text,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION cithela_private.public_booking_create_v2(text,uuid,text,jsonb) TO authenticated;
CREATE FUNCTION public.cithela_public_booking_create_v2(p_slug text,p_tenant_id uuid,p_request_id text,p_payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT cithela_private.public_booking_create_v2(p_slug,p_tenant_id,p_request_id,p_payload);
$$;
REVOKE ALL ON FUNCTION public.cithela_public_booking_create_v2(text,uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cithela_public_booking_create_v2(text,uuid,text,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
