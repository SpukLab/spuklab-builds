-- Manual administrative confirmation of subscription receipts and partner payouts.
-- No provider calls, entitlement changes, checkout or transfers.
BEGIN;
CREATE TABLE cithela_private.cithela_partner_manual_commissions(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 tenant_id uuid NOT NULL REFERENCES public.cithela_tenants(id) ON DELETE RESTRICT,
 owner_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
 partner_id uuid NOT NULL REFERENCES cithela_private.cithela_partners(id) ON DELETE RESTRICT,
 installment smallint NOT NULL CHECK(installment BETWEEN 1 AND 3),
 billing_month date NOT NULL CHECK(EXTRACT(day FROM billing_month)=1),
 received_on date NOT NULL,
 receipt_ref text NOT NULL UNIQUE CHECK(length(receipt_ref) BETWEEN 3 AND 120),
 amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1 AND 100000000000),
 commission_minor bigint GENERATED ALWAYS AS (round(amount_minor::numeric*0.30)::bigint) STORED,
 recorded_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
 recorded_at timestamptz NOT NULL DEFAULT now(),
 settled_at timestamptz, settled_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
 settlement_ref text,
 reversed_at timestamptz, reversed_by uuid REFERENCES auth.users(id) ON DELETE RESTRICT,
 reversal_reason text,
 UNIQUE(owner_user_id,installment), UNIQUE(owner_user_id,billing_month),
 CHECK((settled_at IS NULL AND settled_by IS NULL AND settlement_ref IS NULL) OR (settled_at IS NOT NULL AND settled_by IS NOT NULL AND length(settlement_ref) BETWEEN 3 AND 120)),
 CHECK((reversed_at IS NULL AND reversed_by IS NULL AND reversal_reason IS NULL) OR (reversed_at IS NOT NULL AND reversed_by IS NOT NULL AND length(reversal_reason) BETWEEN 3 AND 250))
);
ALTER TABLE cithela_private.cithela_partner_manual_commissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cithela_private.cithela_partner_manual_commissions FROM PUBLIC,anon,authenticated,service_role;

-- First establishment created after voluntary attribution; never legacy accounts.
CREATE VIEW cithela_private.cithela_partner_manual_eligible AS
SELECT DISTINCT ON(r.owner_user_id) r.owner_user_id,r.partner_id,r.claimed_at,e.tenant_id,t.display_name AS business
FROM cithela_private.cithela_partner_referrals r
JOIN cithela_private.cithela_commercial_entitlements e ON e.owner_user_id=r.owner_user_id AND e.created_at>=r.claimed_at
JOIN public.cithela_tenants t ON t.id=e.tenant_id
WHERE r.consent_version='partner-v1' AND EXISTS(
 SELECT 1 FROM cithela_private.cithela_selfservice_admissions a WHERE a.user_id=r.owner_user_id AND a.accepted_at>=r.claimed_at)
ORDER BY r.owner_user_id,e.created_at,e.tenant_id;
REVOKE ALL ON cithela_private.cithela_partner_manual_eligible FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION cithela_private.partner_manual_command(p_actor uuid,p_action text,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE eligible record; v_partner uuid; v_tenant uuid; v_id uuid; v_amount bigint; v_month date; v_date date;
 v_ref text; v_reason text; v_count integer; v_last date; v_total bigint; v_expected bigint; v_ids uuid[];
 v_today date:=(statement_timestamp() AT TIME ZONE 'America/Argentina/Buenos_Aires')::date;
 v_row cithela_private.cithela_partner_manual_commissions%rowtype;
BEGIN
 IF p_actor IS NULL OR NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_actor AND email_confirmed_at IS NOT NULL)
 OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('ok',false,'code','forbidden'); END IF;
 IF p_action='partner_commissions_list' THEN
  RETURN jsonb_build_object('ok',true,'code','commissions_snapshot',
   'clients',coalesce((SELECT jsonb_agg(jsonb_build_object('tenant_id',x.tenant_id,'business',x.business,'partner',p.display_name,
    'recorded', (SELECT count(*) FROM cithela_private.cithela_partner_manual_commissions m WHERE m.owner_user_id=x.owner_user_id))
    ORDER BY p.display_name,x.business) FROM cithela_private.cithela_partner_manual_eligible x
    JOIN cithela_private.cithela_partners p ON p.id=x.partner_id JOIN cithela_private.cithela_commercial_entitlements e ON e.tenant_id=x.tenant_id
    WHERE e.plan_code IN ('cithela-monthly','cithela_monthly')),'[]'::jsonb),
   'items',coalesce((SELECT jsonb_agg(jsonb_build_object('id',m.id,'partner_id',m.partner_id,'partner',p.display_name,'business',t.display_name,
    'installment',m.installment,'billing_month',m.billing_month,'received_on',m.received_on,'receipt_ref',m.receipt_ref,
    'amount_minor',m.amount_minor,'commission_minor',m.commission_minor,'settled_at',m.settled_at,'settlement_ref',m.settlement_ref,'reversed_at',m.reversed_at,
    'state',CASE WHEN m.reversed_at IS NOT NULL AND m.settled_at IS NOT NULL THEN 'reversal_review' WHEN m.reversed_at IS NOT NULL THEN 'reversed'
     WHEN m.settled_at IS NOT NULL THEN 'settled' ELSE 'pending' END)
    ORDER BY m.received_on DESC,m.id) FROM cithela_private.cithela_partner_manual_commissions m
    JOIN cithela_private.cithela_partners p ON p.id=m.partner_id JOIN public.cithela_tenants t ON t.id=m.tenant_id),'[]'::jsonb));
 ELSIF p_action='partner_commissions_record' THEN
  v_tenant:=(p_payload->>'tenant_id')::uuid; v_amount:=(p_payload->>'amount_minor')::bigint;
  v_month:=(p_payload->>'billing_month')::date; v_date:=(p_payload->>'received_on')::date; v_ref:=lower(btrim(p_payload->>'receipt_ref'));
  IF (p_payload->'confirmed') IS DISTINCT FROM 'true'::jsonb OR v_amount IS NULL OR v_amount NOT BETWEEN 1 AND 100000000000
    OR v_month IS NULL OR NOT isfinite(v_month) OR extract(day FROM v_month)<>1 OR v_date IS NULL OR NOT isfinite(v_date)
    OR v_date>v_today OR v_month>date_trunc('month',v_today)::date OR v_ref IS NULL OR v_ref !~ '^[a-z0-9][a-z0-9._:/-]{2,119}$'
  THEN RETURN jsonb_build_object('ok',false,'code','receipt_confirmation_required'); END IF;
  SELECT x.* INTO eligible FROM cithela_private.cithela_partner_manual_eligible x
   JOIN cithela_private.cithela_commercial_entitlements e ON e.tenant_id=x.tenant_id
   WHERE x.tenant_id=v_tenant AND e.plan_code IN ('cithela-monthly','cithela_monthly');
  IF NOT FOUND OR v_date<(eligible.claimed_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date
   OR v_month<date_trunc('month',eligible.claimed_at AT TIME ZONE 'America/Argentina/Buenos_Aires')::date
  THEN RETURN jsonb_build_object('ok',false,'code','not_eligible'); END IF;
  -- Serialize all entries and settlements for this partner, even if revoked.
  PERFORM 1 FROM cithela_private.cithela_partners WHERE id=eligible.partner_id FOR UPDATE;
  SELECT * INTO v_row FROM cithela_private.cithela_partner_manual_commissions WHERE receipt_ref=v_ref;
  IF FOUND THEN
   IF v_row.tenant_id=v_tenant AND v_row.amount_minor=v_amount AND v_row.billing_month=v_month AND v_row.received_on=v_date
    THEN RETURN jsonb_build_object('ok',true,'code','already_recorded'); END IF;
   RETURN jsonb_build_object('ok',false,'code','receipt_conflict');
  END IF;
  SELECT count(*),max(billing_month) INTO v_count,v_last FROM cithela_private.cithela_partner_manual_commissions WHERE owner_user_id=eligible.owner_user_id;
  IF v_count>=3 THEN RETURN jsonb_build_object('ok',false,'code','three_months_recorded'); END IF;
  IF v_last IS NOT NULL AND v_month<=v_last THEN RETURN jsonb_build_object('ok',false,'code','period_conflict'); END IF;
  INSERT INTO cithela_private.cithela_partner_manual_commissions(tenant_id,owner_user_id,partner_id,installment,billing_month,received_on,receipt_ref,amount_minor,recorded_by)
  VALUES(v_tenant,eligible.owner_user_id,eligible.partner_id,v_count+1,v_month,v_date,v_ref,v_amount,p_actor);
  RETURN jsonb_build_object('ok',true,'code','receipt_recorded');
 ELSIF p_action='partner_commissions_settle' THEN
  v_partner:=(p_payload->>'partner_id')::uuid; v_expected:=(p_payload->>'expected_minor')::bigint; v_ref:=btrim(p_payload->>'settlement_ref');
  IF (p_payload->'confirmed') IS DISTINCT FROM 'true'::jsonb OR v_expected IS NULL OR v_expected<=0 OR v_ref IS NULL OR length(v_ref) NOT BETWEEN 3 AND 120
   OR jsonb_typeof(p_payload->'ids') IS DISTINCT FROM 'array' THEN RETURN jsonb_build_object('ok',false,'code','settlement_confirmation_required'); END IF;
  SELECT array_agg(value::uuid ORDER BY value::uuid) INTO v_ids FROM jsonb_array_elements_text(p_payload->'ids');
  IF coalesce(cardinality(v_ids),0) NOT BETWEEN 1 AND 100 THEN RETURN jsonb_build_object('ok',false,'code','invalid_selection'); END IF;
  PERFORM 1 FROM cithela_private.cithela_partners WHERE id=v_partner FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','not_found'); END IF;
  SELECT count(*),coalesce(sum(commission_minor),0) INTO v_count,v_total FROM cithela_private.cithela_partner_manual_commissions
   WHERE partner_id=v_partner AND id=ANY(v_ids) AND settled_at IS NULL AND reversed_at IS NULL;
  IF v_count<>cardinality(v_ids) OR v_total<>v_expected THEN RETURN jsonb_build_object('ok',false,'code','refresh_required'); END IF;
  UPDATE cithela_private.cithela_partner_manual_commissions SET settled_at=now(),settled_by=p_actor,settlement_ref=v_ref
   WHERE partner_id=v_partner AND id=ANY(v_ids);
  RETURN jsonb_build_object('ok',true,'code','settlement_recorded','amount_minor',v_total);
 ELSIF p_action='partner_commissions_reverse' THEN
  v_id:=(p_payload->>'id')::uuid; v_reason:=btrim(p_payload->>'reason');
  IF v_reason IS NULL OR length(v_reason) NOT BETWEEN 3 AND 250 THEN RETURN jsonb_build_object('ok',false,'code','reason_required'); END IF;
  SELECT partner_id INTO v_partner FROM cithela_private.cithela_partner_manual_commissions WHERE id=v_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','not_found'); END IF;
  PERFORM 1 FROM cithela_private.cithela_partners WHERE id=v_partner FOR UPDATE;
  UPDATE cithela_private.cithela_partner_manual_commissions SET reversed_at=now(),reversed_by=p_actor,reversal_reason=v_reason WHERE id=v_id AND reversed_at IS NULL;
  RETURN jsonb_build_object('ok',true,'code','reversal_recorded');
 END IF;
 RETURN jsonb_build_object('ok',false,'code','invalid_action');
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'code','receipt_or_period_conflict');
 WHEN invalid_text_representation OR datetime_field_overflow OR numeric_value_out_of_range THEN RETURN jsonb_build_object('ok',false,'code','invalid_payload');
END $$;
CREATE FUNCTION public.cithela_partner_manual_command(p_actor uuid,p_action text,p_payload jsonb)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$ SELECT cithela_private.partner_manual_command(p_actor,p_action,p_payload); $$;
REVOKE ALL ON FUNCTION public.cithela_partner_manual_command(uuid,text,jsonb),cithela_private.partner_manual_command(uuid,text,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA cithela_private TO service_role;
GRANT EXECUTE ON FUNCTION public.cithela_partner_manual_command(uuid,text,jsonb),cithela_private.partner_manual_command(uuid,text,jsonb) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
