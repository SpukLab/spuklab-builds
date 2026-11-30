-- Private booking capability: one appointment, not an Auth session.
-- Additive; public booking and patient portal untouched.
begin;
create table if not exists cithela_private.booking_invites (
 id uuid primary key default gen_random_uuid(),
 tenant_id uuid not null,
 person_id uuid not null,
 issued_by uuid not null references auth.users(id),
 phone_snapshot text not null,
 token_hash bytea not null unique check(octet_length(token_hash)=32),
 created_at timestamptz not null default now(),
 expires_at timestamptz not null,
 revoked_at timestamptz,
 consumed_at timestamptz,
 foreign key(tenant_id,person_id) references public.cithela_people(tenant_id,id) on delete cascade
);
alter table cithela_private.booking_invites enable row level security;
revoke all on cithela_private.booking_invites from public,anon,authenticated;
create index if not exists booking_invites_person_idx on cithela_private.booking_invites(tenant_id,person_id,created_at);
create or replace function cithela_private.booking_invite_issue(p_tenant_id uuid,p_person_id uuid,p_revoke boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_actor uuid:=auth.uid(); v_phone text; v_token text; v_exp timestamptz;
begin
 if v_actor is null or not exists(select 1 from public.cithela_tenant_memberships m
 where m.tenant_id=p_tenant_id and m.user_id=v_actor and m.role in ('owner','admin','operator')) then
 return jsonb_build_object('ok',false,'code','forbidden'); end if;
 perform 1 from public.cithela_tenants where id=p_tenant_id and status='active' for update;
 if not found then return jsonb_build_object('ok',false,'code','tenant_inactive'); end if;
 if p_revoke then
 update cithela_private.booking_invites set revoked_at=now()
 where tenant_id=p_tenant_id and person_id=p_person_id and consumed_at is null and revoked_at is null;
 return jsonb_build_object('ok',true,'code','revoked');
 end if;
 if not coalesce((cithela_private.professional_booking_share(p_tenant_id)->>'enabled')::boolean,false) then
 return jsonb_build_object('ok',false,'code','not_available'); end if;
 select phone_e164 into v_phone from public.cithela_people where tenant_id=p_tenant_id and id=p_person_id;
 if v_phone is null or v_phone !~ '^\+[1-9][0-9]{7,14}$' then return jsonb_build_object('ok',false,'code','invalid_phone'); end if;
 if (select count(*) from cithela_private.booking_invites where tenant_id=p_tenant_id and person_id=p_person_id and created_at>now()-interval '1 hour')>=5 then
 return jsonb_build_object('ok',false,'code','rate_limited'); end if;
 update cithela_private.booking_invites set revoked_at=now()
 where tenant_id=p_tenant_id and person_id=p_person_id and consumed_at is null and revoked_at is null;
 v_token:=encode(extensions.gen_random_bytes(32),'hex'); v_exp:=now()+interval '48 hours';
 insert into cithela_private.booking_invites(tenant_id,person_id,issued_by,phone_snapshot,token_hash,expires_at)
 values(p_tenant_id,p_person_id,v_actor,v_phone,extensions.digest(decode(v_token,'hex'),'sha256'),v_exp);
 return jsonb_build_object('ok',true,'token',v_token,'expires_at',v_exp,'phone',v_phone);
end $$;
create or replace function cithela_private.booking_invite_catalog(p_token text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_slug text;
begin
 if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return jsonb_build_object('ok',false,'code','invalid_invite'); end if;
 select s.slug into v_slug from cithela_private.booking_invites i
 join public.cithela_people p on p.tenant_id=i.tenant_id and p.id=i.person_id and p.phone_e164=i.phone_snapshot
 join public.cithela_public_booking_settings s on s.tenant_id=i.tenant_id and s.enabled
 where i.token_hash=extensions.digest(decode(p_token,'hex'),'sha256')
 and i.expires_at>statement_timestamp() and i.revoked_at is null and i.consumed_at is null
 and exists(select 1 from public.cithela_tenant_memberships m where m.tenant_id=i.tenant_id and m.user_id=i.issued_by and m.role in ('owner','admin','operator'));
 if v_slug is null then return jsonb_build_object('ok',false,'code','invalid_invite'); end if;
 return cithela_private.public_booking_catalog(v_slug)||jsonb_build_object('slug',v_slug);
end $$;
create or replace function cithela_private.booking_invite_create(
 p_token text,p_service_id uuid,p_resource_id uuid,p_starts_at timestamptz,p_rate_id uuid,p_rate_version bigint,p_coverage_consent boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_tenant uuid; v_status text; v_tz text; v_i cithela_private.booking_invites%rowtype;
 v_service public.cithela_services%rowtype; v_resource public.cithela_resources%rowtype;
 v_rate cithela_private.cithela_health_rates%rowtype; v_local timestamp; v_slots jsonb;
 v_appt uuid; v_now timestamptz:=statement_timestamp();
begin
 if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return jsonb_build_object('ok',false,'code','invalid_invite'); end if;
 select tenant_id into v_tenant from cithela_private.booking_invites where token_hash=extensions.digest(decode(p_token,'hex'),'sha256');
 if v_tenant is null then return jsonb_build_object('ok',false,'code','invalid_invite'); end if;
 -- Shared tenant lock with normal booking, then capability row lock.
 select status,timezone into v_status,v_tz from public.cithela_tenants where id=v_tenant for update;
 if v_status is distinct from 'active' then return jsonb_build_object('ok',false,'code','invalid_invite'); end if;
 select * into v_i from cithela_private.booking_invites where token_hash=extensions.digest(decode(p_token,'hex'),'sha256') for update;
 if not found or v_i.revoked_at is not null or v_i.expires_at<=clock_timestamp() then return jsonb_build_object('ok',false,'code','invalid_invite'); end if;
 if v_i.consumed_at is not null then return jsonb_build_object('ok',false,'code','already_used'); end if;
 if not coalesce((cithela_private.booking_invite_catalog(p_token)->>'ok')::boolean,false) then
 return jsonb_build_object('ok',false,'code','invalid_invite'); end if;
 if p_starts_at is null or not isfinite(p_starts_at) or p_starts_at<v_now+interval '2 hours'
 or (p_starts_at at time zone v_tz)::date>(v_now at time zone v_tz)::date+90 then
 return jsonb_build_object('ok',false,'code','invalid_date'); end if;
 select * into v_service from public.cithela_services where tenant_id=v_tenant and id=p_service_id and active;
 if not found then return jsonb_build_object('ok',false,'code','service_not_found'); end if;
 select * into v_resource from public.cithela_resources where tenant_id=v_tenant and id=p_resource_id and active;
 if not found then return jsonb_build_object('ok',false,'code','resource_not_found'); end if;
 if p_rate_id is not null then
 if not cithela_private.cithela_health_ready(v_tenant) then return jsonb_build_object('ok',false,'code','module_not_enabled'); end if;
 select * into v_rate from cithela_private.cithela_health_rates r where r.id=p_rate_id and r.tenant_id=v_tenant and r.service_id=p_service_id and r.active for share;
 if not found or v_rate.version is distinct from p_rate_version or (v_rate.valid_until is not null and v_rate.valid_until<(v_now at time zone v_tz)::date) then
 return jsonb_build_object('ok',false,'code','rate_changed'); end if;
 if v_rate.kind in ('obra_social','prepaga') and p_coverage_consent is distinct from true then
 return jsonb_build_object('ok',false,'code','coverage_consent_required'); end if;
 end if;
 v_local:=p_starts_at at time zone v_tz;
 if date_part('second',v_local)<>0 or p_starts_at is distinct from (v_local at time zone v_tz) then
 return jsonb_build_object('ok',false,'code','invalid_slot'); end if;
 v_slots:=cithela_private.channel_availability_core(v_tenant,p_service_id,p_resource_id,v_local::date);
 if not coalesce((v_slots->>'ok')::boolean,false) then return jsonb_build_object('ok',false,'code','slot_unavailable'); end if;
 if not (coalesce(v_slots->'slots','[]'::jsonb)?to_char(v_local,'HH24:MI')) then return jsonb_build_object('ok',false,'code','slot_unavailable'); end if;
 begin
 insert into public.cithela_appointments(tenant_id,person_id,service_id,resource_id,starts_at,ends_at,service_name,duration_min,resource_name,reason)
 values(v_tenant,v_i.person_id,v_service.id,v_resource.id,p_starts_at,p_starts_at+v_service.duration_min*interval '1 minute',v_service.name,v_service.duration_min,v_resource.name,'')
 returning id into v_appt;
 exception when exclusion_violation then return jsonb_build_object('ok',false,'code','slot_unavailable'); end;
 if p_rate_id is not null then
 insert into cithela_private.cithela_health_booking_selections(appointment_id,tenant_id,rate_id,rate_version,kind,provider,plan,price_status,amount_minor,consent_at)
 values(v_appt,v_tenant,v_rate.id,v_rate.version,v_rate.kind,v_rate.provider,v_rate.plan,v_rate.price_status,v_rate.amount_minor,
 case when v_rate.kind='particular' then null else statement_timestamp() end);
 end if;
 update cithela_private.booking_invites set consumed_at=clock_timestamp() where id=v_i.id;
 insert into public.cithela_operational_events(tenant_id,actor_user_id,event_type,entity_type,entity_id,payload)
 values(v_tenant,null,'private_booking_created','appointment',v_appt,jsonb_build_object('invitation_id',v_i.id,'issued_by',v_i.issued_by));
 return jsonb_build_object('ok',true,'code','booking_created');
end $$;
-- Public RPCs are intentionally narrow. No staff/patient session is minted.
create or replace function public.cithela_booking_invite_issue(p_tenant_id uuid,p_person_id uuid,p_revoke boolean default false)
returns jsonb language sql security definer set search_path='' as $$select cithela_private.booking_invite_issue(p_tenant_id,p_person_id,p_revoke)$$;
create or replace function public.cithela_booking_invite_catalog(p_token text)
returns jsonb language sql stable security definer set search_path='' as $$select cithela_private.booking_invite_catalog(p_token)$$;
create or replace function public.cithela_booking_invite_create(p_token text,p_service_id uuid,p_resource_id uuid,p_starts_at timestamptz,p_rate_id uuid default null,p_rate_version bigint default null,p_coverage_consent boolean default false)
returns jsonb language sql security definer set search_path='' as $$select cithela_private.booking_invite_create(p_token,p_service_id,p_resource_id,p_starts_at,p_rate_id,p_rate_version,p_coverage_consent)$$;
revoke all on function cithela_private.booking_invite_issue(uuid,uuid,boolean),cithela_private.booking_invite_catalog(text),cithela_private.booking_invite_create(text,uuid,uuid,timestamptz,uuid,bigint,boolean) from public,anon,authenticated;
revoke all on function public.cithela_booking_invite_issue(uuid,uuid,boolean),public.cithela_booking_invite_catalog(text),public.cithela_booking_invite_create(text,uuid,uuid,timestamptz,uuid,bigint,boolean) from public,anon,authenticated;
grant execute on function public.cithela_booking_invite_issue(uuid,uuid,boolean) to authenticated;
grant execute on function public.cithela_booking_invite_catalog(text),public.cithela_booking_invite_create(text,uuid,uuid,timestamptz,uuid,bigint,boolean) to anon,authenticated;
commit;
