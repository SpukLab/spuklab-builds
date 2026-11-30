-- First real payment activation only. Renewal and cancellation are not simulated.
create table cithela_private.cithela_mp_real_payments (
 payment_id text primary key check(payment_id ~ '^[0-9]{1,30}$'),
 invoice_id text not null unique check(invoice_id ~ '^[0-9]{1,30}$'),
 intent_id uuid not null unique references cithela_private.cithela_mp_real_intents(intent_id) on delete restrict,
 event_id bigint not null unique references cithela_private.cithela_mp_webhook_inbox(id) on delete restrict,
 approved_at timestamptz not null,
 debit_at timestamptz not null,
 period_end timestamptz not null,
 recorded_at timestamptz not null default statement_timestamp(),
 check(period_end>approved_at and period_end>debit_at and period_end<=debit_at+interval '32 days')
);
alter table cithela_private.cithela_mp_real_payments enable row level security;
revoke all on cithela_private.cithela_mp_real_payments from public,anon,authenticated;

-- No user JWT can call these functions; server retrieves the provider evidence.
create function public.cithela_mp_real_processing_snapshot(p_topic text,p_resource_id text)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare i cithela_private.cithela_mp_real_intents%rowtype; events jsonb;
begin
 select x.* into i from cithela_private.cithela_mp_real_intents x join cithela_private.cithela_mp_real_pilot_scope s on s.tenant_id=x.tenant_id and s.owner_user_id=x.owner_user_id and s.amount_minor=x.amount_minor and s.terms_version=x.terms_version
 where x.stage='linked' limit 1;
 if not found then return jsonb_build_object('ok',false,'code','no_linked_pilot');end if;
 select coalesce(jsonb_agg(to_jsonb(w) order by w.received_at desc),'[]'::jsonb) into events from (
 select id,event_id,topic,resource_id,merchant_user_id,live_mode,received_at from cithela_private.cithela_mp_webhook_inbox
 where event_id like 'commercial_%' and merchant_user_id=i.collector_id and live_mode=true and received_at>=i.consented_at
 and topic in ('payment','subscription_authorized_payment') and processing_status in ('received','reconciled')
 and (p_topic is null or (topic=p_topic and resource_id=p_resource_id))
 order by received_at desc limit 30
 ) w;
 return jsonb_build_object('ok',true,'intent',to_jsonb(i),'events',events);
end $fn$;

create function public.cithela_mp_real_activate(p_intent_id uuid,p_payment_id text,p_invoice_id text,p_event_id bigint,p_approved_at timestamptz,p_debit_at timestamptz,p_period_end timestamptz,p_payer_id text)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare i cithela_private.cithela_mp_real_intents%rowtype; e cithela_private.cithela_commercial_entitlements%rowtype; w cithela_private.cithela_mp_webhook_inbox%rowtype; old cithela_private.cithela_mp_real_payments%rowtype;
begin
 if p_payment_id is null or p_payment_id !~ '^[0-9]{1,30}$' or p_invoice_id is null or p_invoice_id !~ '^[0-9]{1,30}$' or p_payer_id is null or p_payer_id !~ '^[0-9]{1,30}$' or p_payer_id in ('530436523','3813812326','3813812328') or p_approved_at is null or p_debit_at is null or p_period_end is null or not isfinite(p_approved_at) or not isfinite(p_debit_at) or not isfinite(p_period_end) or p_period_end<=p_approved_at or p_period_end<=p_debit_at or p_period_end>p_debit_at+interval '32 days' or p_approved_at>statement_timestamp()+interval '5 minutes' then return jsonb_build_object('ok',false,'code','invalid_evidence');end if;
 select * into i from cithela_private.cithela_mp_real_intents where intent_id=p_intent_id and stage='linked' for update;
 if not found or (i.payer_id is not null and i.payer_id<>p_payer_id) or p_approved_at<i.consented_at or p_debit_at<i.consented_at-interval '1 day' then return jsonb_build_object('ok',false,'code','intent_mismatch');end if;
 select * into w from cithela_private.cithela_mp_webhook_inbox where id=p_event_id and event_id like 'commercial_%' and live_mode=true and merchant_user_id=i.collector_id and received_at>=i.consented_at and received_at>=p_approved_at-interval '5 minutes' and processing_status in ('received','reconciled') and ((topic='payment' and resource_id=p_payment_id) or (topic='subscription_authorized_payment' and resource_id=p_invoice_id)) for update;
 if not found then return jsonb_build_object('ok',false,'code','signed_event_required');end if;
 select * into old from cithela_private.cithela_mp_real_payments where intent_id=i.intent_id;
 if found then
 if old.payment_id<>p_payment_id or old.invoice_id<>p_invoice_id or old.approved_at<>p_approved_at or old.debit_at<>p_debit_at then return jsonb_build_object('ok',false,'code','renewal_or_conflict_pending');end if;
 return jsonb_build_object('ok',true,'code','already_activated','period_end',old.period_end);
 end if;
 if p_period_end<=statement_timestamp() then return jsonb_build_object('ok',false,'code','period_expired');end if;
 select * into e from cithela_private.cithela_commercial_entitlements where tenant_id=i.tenant_id and owner_user_id=i.owner_user_id for update;
 if not found or e.status not in ('trialing','payment_pending','past_due') or e.provider_subscription_id is not null or not exists(select 1 from public.cithela_tenant_memberships m join auth.users u on u.id=m.user_id where m.tenant_id=i.tenant_id and m.user_id=i.owner_user_id and m.role='owner' and u.email_confirmed_at is not null and lower(u.email)=i.payer_email) then return jsonb_build_object('ok',false,'code','commercial_state_conflict');end if;
 insert into cithela_private.cithela_mp_real_payments(payment_id,invoice_id,intent_id,event_id,approved_at,debit_at,period_end) values(p_payment_id,p_invoice_id,i.intent_id,w.id,p_approved_at,p_debit_at,p_period_end);
 update cithela_private.cithela_mp_real_intents set payer_id=p_payer_id where intent_id=i.intent_id;
 update cithela_private.cithela_commercial_entitlements set status='active',provider='mercadopago',provider_subscription_id=i.provider_subscription_id,current_period_end=p_period_end,updated_at=statement_timestamp() where tenant_id=i.tenant_id;
 update cithela_private.cithela_mp_webhook_inbox set processing_status='reconciled' where id=w.id;
 return jsonb_build_object('ok',true,'code','activated','period_end',p_period_end);
end $fn$;
revoke all on function public.cithela_mp_real_processing_snapshot(text,text),public.cithela_mp_real_activate(uuid,text,text,bigint,timestamptz,timestamptz,timestamptz,text) from public,anon,authenticated;
grant execute on function public.cithela_mp_real_processing_snapshot(text,text),public.cithela_mp_real_activate(uuid,text,text,bigint,timestamptz,timestamptz,timestamptz,text) to service_role;

create function public.cithela_mp_real_pilot_status(p_owner_user_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare s cithela_private.cithela_mp_real_pilot_scope%rowtype; i cithela_private.cithela_mp_real_intents%rowtype; p cithela_private.cithela_mp_real_payments%rowtype; current_status text;
begin
 select x.* into s from cithela_private.cithela_mp_real_pilot_scope x join auth.users u on u.id=x.owner_user_id join public.cithela_tenant_memberships m on m.user_id=u.id and m.tenant_id=x.tenant_id and m.role='owner' join cithela_private.cithela_commercial_entitlements e on e.tenant_id=x.tenant_id and e.owner_user_id=u.id where x.owner_user_id=p_owner_user_id and u.email_confirmed_at is not null;
 if not found then return jsonb_build_object('ok',false,'code','pilot_not_authorized');end if;
 select * into i from cithela_private.cithela_mp_real_intents where tenant_id=s.tenant_id and owner_user_id=s.owner_user_id;
 select * into p from cithela_private.cithela_mp_real_payments where intent_id=i.intent_id;
 select status into current_status from cithela_private.cithela_commercial_entitlements where tenant_id=s.tenant_id;
 return jsonb_build_object('ok',true,'tenant_id',s.tenant_id,'amount_minor',s.amount_minor,'terms_version',s.terms_version,'enabled',s.enabled,'stage',coalesce(i.stage,'not_started'),'paid',p.payment_id is not null,'period_end',p.period_end,'commercial_status',current_status);
end $fn$;
revoke all on function public.cithela_mp_real_pilot_status(uuid) from public,anon,authenticated;
grant execute on function public.cithela_mp_real_pilot_status(uuid) to service_role;
