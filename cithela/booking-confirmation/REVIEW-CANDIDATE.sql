-- REVIEW CANDIDATE ONLY. Do not apply to production before isolated integration tests.
-- Default manual; no changes to existing appointments or paid entitlements.
begin;
create table if not exists cithela_private.booking_confirmation_settings (
 tenant_id uuid primary key references public.cithela_tenants(id) on delete cascade,
 auto_confirm boolean not null default false,
 updated_by uuid not null,
 updated_at timestamptz not null default now()
);
alter table cithela_private.booking_confirmation_settings enable row level security;
revoke all on cithela_private.booking_confirmation_settings from public, anon, authenticated;

create or replace function cithela_private.booking_confirmation_get(p_tenant_id uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare actor uuid:=auth.uid(); enabled boolean;
begin
 if actor is null or not exists(select 1 from public.cithela_tenant_memberships m
 where m.tenant_id=p_tenant_id and m.user_id=actor and m.role in ('owner','admin','operator')) then
 return jsonb_build_object('ok',false,'code','forbidden');end if;
 select s.auto_confirm into enabled from cithela_private.booking_confirmation_settings s where s.tenant_id=p_tenant_id;
 return jsonb_build_object('ok',true,'auto_confirm',coalesce(enabled,false));
end $$;
create or replace function cithela_private.booking_confirmation_set(p_tenant_id uuid,p_auto_confirm boolean)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare actor uuid:=auth.uid(); tenant_status text;
begin
 if actor is null or p_auto_confirm is null or not exists(select 1 from public.cithela_tenant_memberships m
 where m.tenant_id=p_tenant_id and m.user_id=actor and m.role in ('owner','admin') for share) then
 return jsonb_build_object('ok',false,'code','forbidden');end if;
 select t.status into tenant_status from public.cithela_tenants t where t.id=p_tenant_id for update;
 if tenant_status is distinct from 'active' then return jsonb_build_object('ok',false,'code','tenant_inactive');end if;
 insert into cithela_private.booking_confirmation_settings(tenant_id,auto_confirm,updated_by,updated_at)
 values(p_tenant_id,p_auto_confirm,actor,clock_timestamp())
 on conflict(tenant_id) do update set auto_confirm=excluded.auto_confirm,updated_by=excluded.updated_by,updated_at=excluded.updated_at;
 return jsonb_build_object('ok',true,'auto_confirm',p_auto_confirm);
end $$;
create or replace function public.cithela_booking_confirmation_get(p_tenant_id uuid)
returns jsonb language sql stable set search_path to '' as $$
 select cithela_private.booking_confirmation_get(p_tenant_id);
$$;
create or replace function public.cithela_booking_confirmation_set(p_tenant_id uuid,p_auto_confirm boolean)
returns jsonb language sql set search_path to '' as $$
 select cithela_private.booking_confirmation_set(p_tenant_id,p_auto_confirm);
$$;
revoke execute on function cithela_private.booking_confirmation_get(uuid), cithela_private.booking_confirmation_set(uuid,boolean),
 public.cithela_booking_confirmation_get(uuid), public.cithela_booking_confirmation_set(uuid,boolean) from public, anon, authenticated;
grant execute on function cithela_private.booking_confirmation_get(uuid), cithela_private.booking_confirmation_set(uuid,boolean),
 public.cithela_booking_confirmation_get(uuid), public.cithela_booking_confirmation_set(uuid,boolean) to authenticated;

CREATE OR REPLACE FUNCTION cithela_private.patient_booking_create(p_tenant_id uuid, p_request_id text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_actor uuid:=auth.uid();
  v_verified timestamptz;
  v_status text;v_timezone text;
  v_person_id uuid;v_service_id uuid;v_resource_id uuid;
  v_service public.cithela_services%rowtype;
  v_resource public.cithela_resources%rowtype;
  v_existing public.cithela_channel_requests%rowtype;
  v_appointment public.cithela_appointments%rowtype;
  v_start timestamptz;v_end timestamptz;v_local timestamp;
  v_slot text;v_response jsonb;v_result jsonb;
  v_reason text;
  v_auto_confirm boolean:=false;
  v_now timestamptz:=statement_timestamp();
begin
  if v_actor is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  select coalesce(u.email_confirmed_at,u.phone_confirmed_at) into v_verified from auth.users u where u.id=v_actor;
  if v_verified is null then return jsonb_build_object('ok',false,'code','identity_not_verified'); end if;
  if p_request_id is null or length(btrim(p_request_id)) not between 1 and 200
    or p_payload is null or jsonb_typeof(p_payload)<>'object'
    or octet_length(p_payload::text)>16384 then
    return jsonb_build_object('ok',false,'code','invalid_payload');
  end if;
  begin
    v_person_id:=(p_payload->>'person_id')::uuid;
    v_service_id:=(p_payload->>'service_id')::uuid;
    v_resource_id:=(p_payload->>'resource_id')::uuid;
    if coalesce(p_payload->>'starts_at','') !~ '(Z|[+-][0-9]{2}:[0-9]{2})$'
      then return jsonb_build_object('ok',false,'code','invalid_date');
    end if;
    v_start:=(p_payload->>'starts_at')::timestamptz;
  exception when invalid_text_representation or invalid_datetime_format
    or datetime_field_overflow or numeric_value_out_of_range then
    return jsonb_build_object('ok',false,'code','invalid_payload');
  end;
  if v_person_id is null or v_service_id is null or v_resource_id is null
    or v_start is null or not isfinite(v_start) then
    return jsonb_build_object('ok',false,'code','invalid_payload');
  end if;
  v_reason:=btrim(coalesce(p_payload->>'reason',''));
  if length(v_reason)>500 then return jsonb_build_object('ok',false,'code','invalid_payload'); end if;

  -- Same lock as the professional reservation and availability-block commands.
  select t.status,t.timezone into v_status,v_timezone
    from public.cithela_tenants t where t.id=p_tenant_id for update;
  if v_status is distinct from 'active' then
    return jsonb_build_object('ok',false,'code','tenant_inactive');
  end if;
  if not exists(
    select 1 from public.cithela_patient_links l
    where l.tenant_id=p_tenant_id and l.person_id=v_person_id and l.user_id=v_actor
  ) then return jsonb_build_object('ok',false,'code','forbidden'); end if;
  select * into v_existing from public.cithela_channel_requests q
    where q.tenant_id=p_tenant_id and q.request_id=p_request_id;
  if found then
    if v_existing.actor_user_id is distinct from v_actor
      or v_existing.command<>'patient.booking.create'
      or v_existing.request_payload is distinct from p_payload then
      return jsonb_build_object('ok',false,'code','idempotency_conflict');
    end if;
    return v_existing.response || jsonb_build_object('replayed',true);
  end if;
  if not coalesce((cithela_private.commercial_entitlement_snapshot(p_tenant_id)->>'can_book')::boolean,false) then
    return jsonb_build_object('ok',false,'code','subscription_required');
  end if;
  if v_start<v_now+interval '2 hours'
    or (v_start at time zone v_timezone)::date>
      (v_now at time zone v_timezone)::date+365 then
    return jsonb_build_object('ok',false,'code','too_late_or_too_far');
  end if;
  select * into v_service from public.cithela_services s
    where s.tenant_id=p_tenant_id and s.id=v_service_id and s.active;
  if not found then return jsonb_build_object('ok',false,'code','service_not_found'); end if;
  select * into v_resource from public.cithela_resources r
    where r.tenant_id=p_tenant_id and r.id=v_resource_id and r.active;
  if not found then return jsonb_build_object('ok',false,'code','resource_not_found'); end if;
  v_local:=v_start at time zone v_timezone;
  if date_part('second',v_local)<>0
    or v_start is distinct from (v_local at time zone v_timezone) then
    return jsonb_build_object('ok',false,'code','invalid_slot');
  end if;
  v_slot:=to_char(v_local,'HH24:MI');
  v_response:=cithela_private.channel_availability_core(
    p_tenant_id,v_service_id,v_resource_id,v_local::date);
  if not coalesce((v_response->>'ok')::boolean,false) then return v_response; end if;
  if not (coalesce(v_response->'slots','[]'::jsonb) ? v_slot) then
    return jsonb_build_object('ok',false,'code','slot_unavailable');
  end if;
  v_end:=v_start+v_service.duration_min*interval '1 minute';
  -- Opt-in only. Healthcare coverage validation and any deposit remain manual.
  v_auto_confirm:=coalesce((select s.auto_confirm from cithela_private.booking_confirmation_settings s where s.tenant_id=p_tenant_id),false)
    and coalesce(v_service.deposit_amount_minor,0)=0
    and not coalesce(cithela_private.cithela_health_ready(p_tenant_id),false);
  begin
    insert into public.cithela_appointments(
      tenant_id,person_id,service_id,resource_id,starts_at,ends_at,
      service_name,duration_min,resource_name,reason,status
    ) values(
      p_tenant_id,v_person_id,v_service.id,v_resource.id,v_start,v_end,
      v_service.name,v_service.duration_min,v_resource.name,v_reason,
      case when v_auto_confirm then 'confirmed' else 'pending' end
    ) returning * into v_appointment;
  exception when exclusion_violation then
    return jsonb_build_object('ok',false,'code','slot_unavailable');
  end;
  v_result:=jsonb_build_object('ok',true,'code','patient_booking_created',
    'appointment',to_jsonb(v_appointment),'replayed',false);
  insert into public.cithela_operational_events(
    tenant_id,actor_user_id,event_type,entity_type,entity_id,payload
  ) values(p_tenant_id,v_actor,'patient_booking_created','appointment',v_appointment.id,
    jsonb_build_object('request_id',p_request_id,'row_version',v_appointment.row_version,
      'patient_initiated',true,'auto_confirmed',v_auto_confirm));
  insert into public.cithela_channel_requests(
    tenant_id,request_id,command,response,actor_user_id,request_payload
  ) values(p_tenant_id,p_request_id,'patient.booking.create',v_result,v_actor,p_payload);
  return v_result;
end
$function$;
commit;
