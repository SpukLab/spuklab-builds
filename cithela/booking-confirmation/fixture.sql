-- Disposable database only. Synthetic fixture; never execute on a hosted project.
create role anon nologin;
create role authenticated nologin;
create schema auth;
create schema cithela_private;
grant usage on schema auth,cithela_private to authenticated;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table auth.users(id uuid primary key,email_confirmed_at timestamptz,phone_confirmed_at timestamptz);
create table public.cithela_tenants(id uuid primary key,status text not null default 'active',timezone text not null default 'UTC',can_book boolean not null default true,health_ready boolean not null default false);
create table public.cithela_tenant_memberships(tenant_id uuid references public.cithela_tenants,user_id uuid,role text,primary key(tenant_id,user_id));
create table public.cithela_patient_links(tenant_id uuid,person_id uuid,user_id uuid);
create table public.cithela_services(id uuid primary key,tenant_id uuid,active boolean not null default true,name text,duration_min int,deposit_amount_minor int not null default 0);
create table public.cithela_resources(id uuid primary key,tenant_id uuid,active boolean not null default true,name text);
create extension btree_gist;
create table public.cithela_appointments(
 id uuid primary key default gen_random_uuid(),tenant_id uuid not null,person_id uuid,service_id uuid,resource_id uuid,
 starts_at timestamptz,ends_at timestamptz,service_name text,duration_min int,resource_name text,reason text,
 status text not null default 'pending' check(status in ('pending','confirmed','cancelled')),row_version bigint not null default 1,
 exclude using gist(tenant_id with =,resource_id with =,tstzrange(starts_at,ends_at,'[)') with &&) where(status in ('pending','confirmed'))
);
create table public.cithela_channel_requests(tenant_id uuid,request_id text,command text,response jsonb,actor_user_id uuid,request_payload jsonb,primary key(tenant_id,request_id));
create table public.cithela_operational_events(tenant_id uuid,actor_user_id uuid,event_type text,entity_type text,entity_id uuid,payload jsonb);
-- Stub only dependencies of the real candidate function; booking and role checks are real.
create function cithela_private.commercial_entitlement_snapshot(p_tenant_id uuid) returns jsonb language sql stable as $$select jsonb_build_object('can_book',can_book) from public.cithela_tenants where id=p_tenant_id$$;
create function cithela_private.cithela_health_ready(p_tenant_id uuid) returns boolean language sql stable as $$select health_ready from public.cithela_tenants where id=p_tenant_id$$;
create function cithela_private.channel_availability_core(uuid,uuid,uuid,date) returns jsonb language sql stable as $$select '{"ok":true,"slots":["09:00","10:00","11:00","12:00","13:00","14:00"]}'::jsonb$$;
