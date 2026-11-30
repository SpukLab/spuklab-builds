-- Operator-only diagnostic snapshot. Never creates or modifies a subscription.
create function public.cithela_mp_real_recovery_diagnostic(p_operator_id uuid)
returns jsonb language plpgsql security definer set search_path='' as $fn$
declare i cithela_private.cithela_mp_real_intents%rowtype;
begin
 if not exists(select 1 from auth.users u join public.cithela_tenant_memberships m on m.user_id=u.id and m.role='owner' where u.id=p_operator_id and u.email_confirmed_at is not null and lower(u.email)='dentrix.8m@gmail.com' and m.tenant_id='50b3e3eb-77a5-413d-af3b-9aa5b56e833e') then return jsonb_build_object('ok',false,'code','not_operator');end if;
 select x.* into i from cithela_private.cithela_mp_real_intents x join cithela_private.cithela_mp_real_pilot_scope s on s.tenant_id=x.tenant_id and s.owner_user_id=x.owner_user_id and s.amount_minor=x.amount_minor and s.terms_version=x.terms_version where x.stage in ('claimed','linked');
 if not found then return jsonb_build_object('ok',false,'code','no_existing_intent');end if;
 return jsonb_build_object('ok',true,'intent',to_jsonb(i));
end $fn$;
revoke all on function public.cithela_mp_real_recovery_diagnostic(uuid) from public,anon,authenticated;
grant execute on function public.cithela_mp_real_recovery_diagnostic(uuid) to service_role;
