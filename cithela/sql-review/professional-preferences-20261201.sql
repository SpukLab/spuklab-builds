-- SQL review only. Apply in a test database before deployment.
begin;
create table if not exists public.cithela_professional_preferences (
 tenant_id uuid primary key references public.cithela_tenants(id) on delete cascade,
 person_term text not null check (person_term in ('cliente','paciente'))
);
alter table public.cithela_professional_preferences enable row level security;
revoke all on public.cithela_professional_preferences from public, anon, authenticated;
grant select, insert on public.cithela_professional_preferences to authenticated;
grant update (person_term) on public.cithela_professional_preferences to authenticated;
drop policy if exists preferences_member_read on public.cithela_professional_preferences;
create policy preferences_member_read on public.cithela_professional_preferences for select to authenticated
using (exists (select 1 from public.cithela_tenant_memberships m where m.tenant_id = cithela_professional_preferences.tenant_id and m.user_id = (select auth.uid()) and m.role in ('owner','admin','operator')));
drop policy if exists preferences_admin_insert on public.cithela_professional_preferences;
create policy preferences_admin_insert on public.cithela_professional_preferences for insert to authenticated
with check (exists (select 1 from public.cithela_tenant_memberships m where m.tenant_id = cithela_professional_preferences.tenant_id and m.user_id = (select auth.uid()) and m.role in ('owner','admin')));
drop policy if exists preferences_admin_update on public.cithela_professional_preferences;
create policy preferences_admin_update on public.cithela_professional_preferences for update to authenticated
using (exists (select 1 from public.cithela_tenant_memberships m where m.tenant_id = cithela_professional_preferences.tenant_id and m.user_id = (select auth.uid()) and m.role in ('owner','admin')))
with check (exists (select 1 from public.cithela_tenant_memberships m where m.tenant_id = cithela_professional_preferences.tenant_id and m.user_id = (select auth.uid()) and m.role in ('owner','admin')));
-- Inbox dismissal is independent of delivery state and retains evidence.
alter table public.cithela_channel_inbox add column if not exists dismissed_at timestamptz;
create index if not exists cithela_inbox_visible_recent_idx
 on public.cithela_channel_inbox (tenant_id, channel, received_at desc) where dismissed_at is null;
alter table public.cithela_channel_inbox add column if not exists read_at timestamptz;
alter table public.cithela_channel_inbox add column if not exists archived_at timestamptz;
-- Explicit request only; does not grant paid or clinical access. Existing grants are preserved.
create or replace function cithela_private.request_health_module(p_tenant_id uuid)
returns jsonb language plpgsql security definer set search_path=''
as $health$
declare v_actor uuid:=auth.uid(); v_state text; v_version bigint;
begin
 if v_actor is null or not exists (
   select 1 from public.cithela_tenant_memberships m join public.cithela_tenants t on t.id=m.tenant_id
   where m.tenant_id=p_tenant_id and m.user_id=v_actor and m.role in ('owner','admin') and t.status='active'
 ) then return jsonb_build_object('ok',false,'code','forbidden'); end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_tenant_id::text||'|salud'));
 select state,version into v_state,v_version from cithela_private.cithela_tenant_package_access
 where tenant_id=p_tenant_id and code='salud' for update;
 if v_state in ('requested','pilot','active') then return jsonb_build_object('ok',true,'state',v_state);end if;
 if v_state='disabled' then
   update cithela_private.cithela_tenant_package_access set state='requested',updated_by=v_actor,
     version=version+1,updated_at=statement_timestamp()
   where tenant_id=p_tenant_id and code='salud' returning version into v_version;
 else
   insert into cithela_private.cithela_tenant_package_access(tenant_id,code,state,updated_by)
   values(p_tenant_id,'salud','requested',v_actor) returning version into v_version;
 end if;
 insert into cithela_private.cithela_package_admin_audit(actor_id,tenant_id,code,state,details)
 values(v_actor,p_tenant_id,'salud','requested',jsonb_build_object('source','professional_request','version',v_version));
 return jsonb_build_object('ok',true,'state','requested');
end $health$;
revoke all on function cithela_private.request_health_module(uuid) from public,anon,authenticated;
grant execute on function cithela_private.request_health_module(uuid) to authenticated;
create or replace function public.cithela_request_health_module(p_tenant_id uuid)
returns jsonb language sql security invoker set search_path=''
as $wrapper$select cithela_private.request_health_module(p_tenant_id)$wrapper$;
revoke all on function public.cithela_request_health_module(uuid) from public,anon,authenticated;
grant execute on function public.cithela_request_health_module(uuid) to authenticated;
commit;
