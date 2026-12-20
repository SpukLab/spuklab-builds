-- Review-only ledger. Do not apply before the provider adapter and full QA.
-- No entitlement mutation, checkout, renewal charge or payout.
BEGIN;
CREATE TABLE cithela_private.cithela_mp_billing_review_periods (
 payment_id text PRIMARY KEY CHECK(payment_id ~ '^[0-9]{1,30}$'),
 invoice_id text NOT NULL UNIQUE CHECK(invoice_id ~ '^[0-9]{1,30}$'),
 intent_id uuid NOT NULL REFERENCES cithela_private.cithela_mp_real_intents(intent_id) ON DELETE RESTRICT,
 first_event_id bigint NOT NULL UNIQUE REFERENCES cithela_private.cithela_mp_webhook_inbox(id) ON DELETE RESTRICT,
 approved_at timestamptz NOT NULL,
 debit_at timestamptz NOT NULL,
 period_end timestamptz NOT NULL,
 amount_minor bigint NOT NULL CHECK(amount_minor>0),
 currency_id text NOT NULL CHECK(currency_id='ARS'),
 last_checked_at timestamptz NOT NULL,
 review_state text NOT NULL CHECK(review_state IN ('credited','reversal_review')),
 created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
 UNIQUE(intent_id,debit_at),
 CHECK(period_end>approved_at AND period_end>debit_at AND period_end<=debit_at+interval '32 days')
);
ALTER TABLE cithela_private.cithela_mp_billing_review_periods ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cithela_private.cithela_mp_billing_review_periods FROM PUBLIC,anon,authenticated,service_role;

-- Called only by the server after a fresh authenticated MP GET and signed inbox verification.
-- A signed webhook alone is not payment proof. No browser input or public client access.
CREATE FUNCTION cithela_private.mp_record_billing_review(p_intent uuid,p_evidence jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE i cithela_private.cithela_mp_real_intents%rowtype;
 w cithela_private.cithela_mp_webhook_inbox%rowtype;
 old cithela_private.cithela_mp_billing_review_periods%rowtype;
 baseline cithela_private.cithela_mp_real_payments%rowtype;
 last_end timestamptz; x record; adverse boolean; stamp timestamptz:=statement_timestamp();
BEGIN
 IF jsonb_typeof(p_evidence) IS DISTINCT FROM 'object' THEN RETURN jsonb_build_object('ok',false,'code','invalid_evidence'); END IF;
 SELECT * INTO x FROM jsonb_to_record(p_evidence) AS v(
 payment_id text,invoice_id text,event_id bigint,subscription_id text,collector_id text,payer_id text,
 amount_minor bigint,currency_id text,approved_at timestamptz,debit_at timestamptz,period_end timestamptz,
 checked_at timestamptz,payment_status text,payment_detail text,refunded_minor bigint,chargeback_open boolean,
 live_mode boolean,provider_verified boolean,history_complete boolean);
 IF x.payment_id IS NULL OR x.payment_id !~ '^[0-9]{1,30}$' OR x.invoice_id IS NULL OR x.invoice_id !~ '^[0-9]{1,30}$'
 OR x.event_id IS NULL OR x.live_mode IS DISTINCT FROM true OR x.provider_verified IS DISTINCT FROM true
 OR x.checked_at IS NULL OR NOT isfinite(x.checked_at) OR x.checked_at>stamp OR x.checked_at<stamp-interval '15 minutes'
 OR x.approved_at IS NULL OR NOT isfinite(x.approved_at) OR x.approved_at>stamp+interval '5 minutes'
 OR x.debit_at IS NULL OR NOT isfinite(x.debit_at) OR x.period_end IS NULL OR NOT isfinite(x.period_end)
 OR x.period_end<=x.approved_at OR x.period_end<=x.debit_at OR x.period_end>x.debit_at+interval '32 days'
 OR x.refunded_minor IS NULL OR x.refunded_minor<0 OR x.chargeback_open IS NULL
 THEN RETURN jsonb_build_object('ok',false,'code','invalid_evidence'); END IF;
 SELECT * INTO i FROM cithela_private.cithela_mp_real_intents WHERE intent_id=p_intent AND stage='linked' AND mode='production' FOR UPDATE;
 IF NOT FOUND OR i.payer_id IS NULL OR x.subscription_id IS DISTINCT FROM i.provider_subscription_id
 OR x.collector_id IS DISTINCT FROM i.collector_id OR x.payer_id IS DISTINCT FROM i.payer_id
 OR x.amount_minor IS DISTINCT FROM i.amount_minor::bigint OR x.currency_id IS DISTINCT FROM i.currency_id
 OR x.refunded_minor>i.amount_minor OR x.approved_at<i.consented_at OR x.debit_at<i.consented_at-interval '1 day'
 THEN RETURN jsonb_build_object('ok',false,'code','contract_mismatch'); END IF;
 SELECT * INTO w FROM cithela_private.cithela_mp_webhook_inbox WHERE id=x.event_id
 AND live_mode AND event_id LIKE 'commercial_%' AND merchant_user_id=i.collector_id
 AND received_at>=i.consented_at AND received_at>=x.approved_at-interval '5 minutes' AND received_at<=x.checked_at
 AND processing_status IN ('received','reconciled')
 AND ((topic='payment' AND resource_id=x.payment_id) OR (topic='subscription_authorized_payment' AND resource_id=x.invoice_id));
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','signed_event_required'); END IF;
 adverse:=coalesce(x.payment_status IN ('refunded','charged_back','partially_refunded'),false) OR x.refunded_minor>0 OR x.chargeback_open;
 IF NOT adverse AND (x.payment_status IS DISTINCT FROM 'approved' OR x.payment_detail IS DISTINCT FROM 'accredited')
 THEN RETURN jsonb_build_object('ok',false,'code','payment_not_accredited'); END IF;
 SELECT * INTO old FROM cithela_private.cithela_mp_billing_review_periods
 WHERE payment_id=x.payment_id OR invoice_id=x.invoice_id ORDER BY payment_id LIMIT 1;
 IF FOUND THEN
  IF old.intent_id<>i.intent_id OR old.payment_id<>x.payment_id OR old.invoice_id<>x.invoice_id
    OR old.approved_at<>x.approved_at OR old.debit_at<>x.debit_at OR old.period_end<>x.period_end
    OR old.amount_minor<>x.amount_minor OR old.currency_id<>x.currency_id
  THEN RETURN jsonb_build_object('ok',false,'code','payment_or_invoice_conflict'); END IF;
  IF x.checked_at<old.last_checked_at THEN RETURN jsonb_build_object('ok',false,'code','stale_observation'); END IF;
  -- Adverse state is sticky; later approval cannot silently restore a candidate.
  UPDATE cithela_private.cithela_mp_billing_review_periods SET last_checked_at=x.checked_at,
    review_state=CASE WHEN adverse THEN 'reversal_review' ELSE old.review_state END WHERE payment_id=old.payment_id;
  RETURN jsonb_build_object('ok',true,'code',CASE WHEN adverse OR old.review_state='reversal_review' THEN 'reversal_review' ELSE 'already_recorded' END);
 END IF;
 IF adverse THEN RETURN jsonb_build_object('ok',false,'code','unrecorded_reversal_requires_review'); END IF;
 IF x.history_complete IS DISTINCT FROM true THEN RETURN jsonb_build_object('ok',false,'code','history_incomplete'); END IF;
 IF EXISTS(SELECT 1 FROM cithela_private.cithela_mp_billing_review_periods WHERE first_event_id=x.event_id)
 THEN RETURN jsonb_build_object('ok',false,'code','event_conflict'); END IF;
 SELECT max(period_end) INTO last_end FROM cithela_private.cithela_mp_billing_review_periods WHERE intent_id=i.intent_id;
 IF last_end IS NOT NULL AND x.debit_at<>last_end THEN RETURN jsonb_build_object('ok',false,'code','period_gap_or_overlap'); END IF;
 -- Existing one-payment pilot ledger is the baseline when seeding review.
 -- The review ledger never changes the original.
 IF last_end IS NULL THEN
  SELECT * INTO baseline FROM cithela_private.cithela_mp_real_payments WHERE intent_id=i.intent_id ORDER BY debit_at LIMIT 1;
  IF FOUND AND (baseline.payment_id<>x.payment_id OR baseline.invoice_id<>x.invoice_id OR baseline.approved_at<>x.approved_at
    OR baseline.debit_at<>x.debit_at OR baseline.period_end<>x.period_end)
  THEN RETURN jsonb_build_object('ok',false,'code','baseline_required'); END IF;
 END IF;
 INSERT INTO cithela_private.cithela_mp_billing_review_periods
 (payment_id,invoice_id,intent_id,first_event_id,approved_at,debit_at,period_end,amount_minor,currency_id,last_checked_at,review_state)
 VALUES(x.payment_id,x.invoice_id,i.intent_id,w.id,x.approved_at,x.debit_at,x.period_end,x.amount_minor,x.currency_id,x.checked_at,'credited');
 RETURN jsonb_build_object('ok',true,'code','recorded_for_review','payout_enabled',false);
EXCEPTION WHEN unique_violation THEN RETURN jsonb_build_object('ok',false,'code','identity_conflict');
 WHEN invalid_text_representation OR datetime_field_overflow OR numeric_value_out_of_range THEN RETURN jsonb_build_object('ok',false,'code','invalid_evidence');
END $$;
CREATE FUNCTION public.cithela_mp_record_billing_review(p_intent uuid,p_evidence jsonb)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT cithela_private.mp_record_billing_review(p_intent,p_evidence);
$$;
REVOKE ALL ON FUNCTION cithela_private.mp_record_billing_review(uuid,jsonb),public.cithela_mp_record_billing_review(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT USAGE ON SCHEMA cithela_private TO service_role;
GRANT EXECUTE ON FUNCTION cithela_private.mp_record_billing_review(uuid,jsonb),public.cithela_mp_record_billing_review(uuid,jsonb) TO service_role;

-- Administrative review only. No seller-facing balance and no automatic payout.
-- Row numbers include reversed periods: never replace a reversed month with a fourth.
CREATE VIEW cithela_private.cithela_partner_commission_review AS
WITH periods AS (
 SELECT b.*,row_number() OVER(PARTITION BY intent_id ORDER BY debit_at) AS period_number
 FROM cithela_private.cithela_mp_billing_review_periods b
)
SELECT p.payment_id,p.invoice_id,p.intent_id,r.partner_id,p.period_number,p.currency_id,p.amount_minor,p.debit_at,p.period_end,p.last_checked_at,
 CASE WHEN p.review_state='credited' AND p.last_checked_at>=statement_timestamp()-interval '15 minutes'
 THEN round(p.amount_minor::numeric*0.30)::bigint ELSE NULL END AS candidate_minor,
 CASE WHEN p.review_state='reversal_review' THEN 'reversal_review'
 WHEN p.last_checked_at<statement_timestamp()-interval '15 minutes' THEN 'verification_expired' ELSE 'candidate_only' END AS review_state
FROM periods p JOIN cithela_private.cithela_mp_real_intents i ON i.intent_id=p.intent_id
JOIN cithela_private.cithela_partner_referrals r ON r.owner_user_id=i.owner_user_id AND r.claimed_at<=i.consented_at AND r.consent_version='partner-v1'
JOIN cithela_private.cithela_selfservice_admissions a ON a.user_id=i.owner_user_id AND a.accepted_at>=r.claimed_at
JOIN cithela_private.cithela_commercial_entitlements e ON e.tenant_id=i.tenant_id AND e.owner_user_id=i.owner_user_id
 AND e.created_at>=r.claimed_at AND e.plan_code IN ('cithela-monthly','cithela_monthly')
WHERE p.period_number<=3 AND NOT EXISTS(
 SELECT 1 FROM cithela_private.cithela_commercial_entitlements e2
 WHERE e2.owner_user_id=i.owner_user_id AND e2.created_at>=r.claimed_at
 AND (e2.created_at,e2.tenant_id)<(e.created_at,e.tenant_id)
);
REVOKE ALL ON cithela_private.cithela_partner_commission_review FROM PUBLIC,anon,authenticated,service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
