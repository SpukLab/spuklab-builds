-- Staged production checkout persistence; no pilot is enrolled or enabled.
-- Only a trusted server may invoke these RPCs. Existing rights are unchanged.
create table cithela_private.cithela_mp_real_pilot_scope (
 singleton boolean primary key default true check(singleton),
 tenant_id uuid not null unique,
 owner_user_id uuid not null,
 amount_minor integer not null check(amount_minor>0),
 enabled boolean not null default false,
 terms_version text not null check(length(terms_version) between 1 and 120)
);
create table cithela_private.cithela_mp_real_intents (
 intent_id uuid primary key default gen_random_uuid(),
 tenant_id uuid not null unique,
 owner_user_id uuid not null,
 mode text not null default 'production' check(mode='production'),
 collector_id text not null default '530436523' check(collector_id='530436523'),
 application_id text not null default '1991128674423369' check(application_id='1991128674423369'),
 currency_id text not null default 'ARS' check(currency_id='ARS'),
 amount_minor integer not null check(amount_minor>0),
 terms_version text not null,
 payer_email text not null check(length(payer_email) between 3 and 254),
 payer_id text check(payer_id ~ '^[0-9]{1,30}$' and payer_id not in ('530436523','3813812326','3813812328')),
 external_reference text not null unique default ('cithela_prod_'||replace(gen_random_uuid()::text,'-','')),
 stage text not null default 'prepared' check(stage in ('prepared','claimed','linked')),
 provider_subscription_id text unique check(provider_subscription_id ~ '^[A-Za-z0-9_-]{1,100}$'),
 consented_at timestamptz not null default statement_timestamp(),
 check((stage='linked')=(provider_subscription_id is not null))
);
alter table cithela_private.cithela_mp_real_pilot_scope enable row level security;
alter table cithela_private.cithela_mp_real_intents enable row level security;
revoke all on cithela_private.cithela_mp_real_pilot_scope,cithela_private.cithela_mp_real_intents from public,anon,authenticated;
create function public.cithela_mp_real_prepare(p_tenant_id uuid,p_owner_user_id uuid,p_amount_minor integer,p_terms_version text)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare scope cithela_private.cithela_mp_real_pilot_scope%rowtype; i cithela_private.cithela_mp_real_intents%rowtype; payer text;
begin
 select * into scope from cithela_private.cithela_mp_real_pilot_scope where singleton and enabled and tenant_id=p_tenant_id and owner_user_id=p_owner_user_id for update;
 if not found or scope.amount_minor is distinct from p_amount_minor or scope.terms_version is distinct from p_terms_version then return jsonb_build_object('ok',false,'code','pilot_not_authorized');end if;
 select lower(u.email) into payer from auth.users u join public.cithela_tenant_memberships m on m.user_id=u.id join cithela_private.cithela_commercial_entitlements e on e.tenant_id=m.tenant_id and e.owner_user_id=u.id
 where u.id=p_owner_user_id and m.tenant_id=p_tenant_id and m.role='owner' and u.email_confirmed_at is not null and e.status in ('trialing','payment_pending','past_due') and e.provider_subscription_id is null;
 if not found or payer is null or payer like '%@testuser.%' then return jsonb_build_object('ok',false,'code','owner_not_eligible');end if;
 insert into cithela_private.cithela_mp_real_intents(tenant_id,owner_user_id,amount_minor,terms_version,payer_email)
 values(p_tenant_id,p_owner_user_id,p_amount_minor,p_terms_version,payer) on conflict(tenant_id) do nothing;
 select * into strict i from cithela_private.cithela_mp_real_intents where tenant_id=p_tenant_id;
 if i.owner_user_id<>p_owner_user_id or i.amount_minor<>p_amount_minor or i.terms_version<>p_terms_version or i.payer_email<>payer then return jsonb_build_object('ok',false,'code','existing_intent_conflict');end if;
 return to_jsonb(i)||jsonb_build_object('ok',true);
end $fn$;
create function public.cithela_mp_real_claim(p_intent_id uuid,p_owner_user_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare i cithela_private.cithela_mp_real_intents%rowtype;
begin
 select x.* into i from cithela_private.cithela_mp_real_intents x join cithela_private.cithela_mp_real_pilot_scope s on s.tenant_id=x.tenant_id and s.owner_user_id=x.owner_user_id and s.enabled and s.amount_minor=x.amount_minor and s.terms_version=x.terms_version where x.intent_id=p_intent_id and x.owner_user_id=p_owner_user_id for update of x,s;
 if not found then return jsonb_build_object('ok',false,'code','not_authorized');end if;
 if i.stage='prepared' then
 update cithela_private.cithela_mp_real_intents set stage='claimed' where intent_id=i.intent_id;
 return jsonb_build_object('ok',true,'code','claimed');
 end if;
 return jsonb_build_object('ok',true,'code','recover_only');
end $fn$;
create function public.cithela_mp_real_link(p_intent_id uuid,p_owner_user_id uuid,p_subscription_id text,p_payer_id text)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare i cithela_private.cithela_mp_real_intents%rowtype;
begin
 if p_subscription_id is null or p_subscription_id !~ '^[A-Za-z0-9_-]{1,100}$' or (p_payer_id is not null and (p_payer_id !~ '^[0-9]{1,30}$' or p_payer_id in ('530436523','3813812326','3813812328'))) then return jsonb_build_object('ok',false,'code','invalid_identity');end if;
 select x.* into i from cithela_private.cithela_mp_real_intents x join cithela_private.cithela_mp_real_pilot_scope s on s.tenant_id=x.tenant_id and s.owner_user_id=x.owner_user_id and s.enabled and s.amount_minor=x.amount_minor and s.terms_version=x.terms_version where x.intent_id=p_intent_id and x.owner_user_id=p_owner_user_id for update of x,s;
 if not found or i.stage='prepared' or (i.provider_subscription_id is not null and i.provider_subscription_id<>p_subscription_id) or (i.payer_id is not null and p_payer_id is distinct from i.payer_id) then return jsonb_build_object('ok',false,'code','link_conflict');end if;
 update cithela_private.cithela_mp_real_intents set stage='linked',provider_subscription_id=p_subscription_id,payer_id=coalesce(i.payer_id,p_payer_id) where intent_id=i.intent_id;
 return jsonb_build_object('ok',true,'code','linked');
end $fn$;
revoke all on function public.cithela_mp_real_prepare(uuid,uuid,integer,text),public.cithela_mp_real_claim(uuid,uuid),public.cithela_mp_real_link(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.cithela_mp_real_prepare(uuid,uuid,integer,text),public.cithela_mp_real_claim(uuid,uuid),public.cithela_mp_real_link(uuid,uuid,text,text) to service_role;
