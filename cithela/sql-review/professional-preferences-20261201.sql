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
commit;
