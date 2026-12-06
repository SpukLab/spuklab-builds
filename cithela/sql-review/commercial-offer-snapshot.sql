-- REVIEW ONLY: read-only commercial offer snapshot. Not deployed.
-- No changes to existing prices, publication constraint, entitlements or pilot.
-- The authenticated RPC may only read facts for its own verified owner.
CREATE OR REPLACE FUNCTION public.cithela_commercial_offer_snapshot(p_tenant_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
DECLARE
 actor uuid := auth.uid();
 t public.cithela_tenants%ROWTYPE;
 e cithela_private.cithela_commercial_entitlements%ROWTYPE;
 prices jsonb;
 has_intent boolean;
BEGIN
 IF actor IS NULL OR NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id=actor AND u.email_confirmed_at IS NOT NULL) THEN
  RETURN jsonb_build_object('ok',false,'code','verified_owner_required');
 END IF;
 SELECT x.* INTO t FROM public.cithela_tenants x JOIN public.cithela_tenant_memberships m ON m.tenant_id=x.id
 WHERE x.id=p_tenant_id AND m.user_id=actor AND m.role='owner';
 IF NOT FOUND OR t.status<>'active' THEN RETURN jsonb_build_object('ok',false,'code','forbidden'); END IF;
 SELECT x.* INTO e FROM cithela_private.cithela_commercial_entitlements x WHERE x.tenant_id=t.id AND x.owner_user_id=actor;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','forbidden'); END IF;
 -- Even a historical/test intent must be reviewed if it has not been abandoned.
 -- A real intent is never treated as abandoned by this preview.
 SELECT EXISTS(SELECT 1 FROM cithela_private.cithela_mp_real_intents i WHERE i.tenant_id=t.id)
 OR EXISTS(SELECT 1 FROM cithela_private.cithela_mp_subscription_intents i WHERE i.tenant_id=t.id AND i.stage IS DISTINCT FROM 'abandoned')
 INTO has_intent;
 SELECT coalesce(jsonb_agg(jsonb_build_object('price_id',p.price_id,'plan_code',p.plan_code,'amount_minor',p.amount_minor,
  'currency_id',p.currency_id,'interval_unit',p.interval_unit,'is_selected',p.is_selected,'is_published',p.is_published)),'[]'::jsonb)
 INTO prices FROM cithela_private.cithela_price_options p
 WHERE p.is_selected AND p.is_published AND p.plan_code='cithela_monthly' AND e.plan_code IN ('cithela-monthly','cithela_monthly');
 RETURN jsonb_build_object('ok',true,
  'actor',jsonb_build_object('id',actor,'emailVerified',true),
  'tenant',jsonb_build_object('id',t.id,'status',t.status),
  'membership',jsonb_build_object('tenant_id',t.id,'user_id',actor,'role','owner'),
  'entitlement',jsonb_build_object('tenant_id',t.id,'owner_user_id',actor,'status',e.status,'plan_code',e.plan_code,'has_provider_subscription',e.provider_subscription_id IS NOT NULL OR has_intent),
  'prices',prices,'intents','[]'::jsonb);
END
$function$;
REVOKE ALL ON FUNCTION public.cithela_commercial_offer_snapshot(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cithela_commercial_offer_snapshot(uuid) TO authenticated;
