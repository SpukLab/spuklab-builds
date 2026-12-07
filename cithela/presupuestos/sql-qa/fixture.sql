-- Disposable database with synthetic data only.
create role anon nologin;
create role authenticated nologin;
create schema auth;
create schema cithela_private;
grant usage on schema auth,cithela_private to authenticated;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table auth.users(id uuid primary key);
create table public.cithela_tenants(id uuid primary key,status text default 'active',can_book boolean default true);
create table public.cithela_services(id uuid primary key,tenant_id uuid references public.cithela_tenants(id),unique(tenant_id,id));
create table public.cithela_people(id uuid primary key,tenant_id uuid references public.cithela_tenants(id),display_name text,unique(tenant_id,id));
create table public.cithela_tenant_memberships(tenant_id uuid,user_id uuid,role text,primary key(tenant_id,user_id));
create table public.cithela_operational_events(tenant_id uuid,actor_user_id uuid,event_type text,entity_type text,entity_id uuid,payload jsonb);
create table cithela_private.cithela_package_catalog(code text primary key,available boolean);
create table cithela_private.cithela_tenant_package_access(tenant_id uuid,code text,state text,expires_at timestamptz,primary key(tenant_id,code));
create function cithela_private.commercial_entitlement_snapshot(p_tenant_id uuid,p_check_at timestamptz) returns jsonb language sql stable as $$select jsonb_build_object('can_book',can_book) from public.cithela_tenants where id=p_tenant_id$$;
