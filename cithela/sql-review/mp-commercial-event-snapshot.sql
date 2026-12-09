-- REVIEW ONLY. Not deployed. Service-only read adapter for signed-event routing.
-- A subscription ID must come from an authenticated provider invoice lookup;
-- this RPC does not verify the payment and cannot activate any subscription.
CREATE OR REPLACE FUNCTION public.cithela_mp_commercial_event_snapshot(p_event_id bigint,p_subscription_id text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path TO ''
AS $function$
DECLARE
 w cithela_private.cithela_mp_webhook_inbox%ROWTYPE;
 i cithela_private.cithela_mp_real_intents%ROWTYPE;
 event_data jsonb;
BEGIN
 IF p_event_id IS NULL OR p_event_id<=0 THEN RETURN jsonb_build_object('ok',false,'code','invalid_request'); END IF;
 SELECT * INTO w FROM cithela_private.cithela_mp_webhook_inbox
 WHERE id=p_event_id AND left(event_id,11)='commercial_' AND live_mode IS TRUE
   AND topic IN ('payment','subscription_authorized_payment')
   AND processing_status IN ('received','reconciled') AND resource_id ~ '^[1-9][0-9]{0,29}$';
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','signed_event_required'); END IF;
 event_data:=jsonb_build_object('id',w.id::text,'event_id',w.event_id,'topic',w.topic,'resource_id',w.resource_id,
   'merchant_user_id',w.merchant_user_id,'live_mode',w.live_mode,'processing_status',w.processing_status,'received_at',w.received_at);
 IF p_subscription_id IS NULL THEN RETURN jsonb_build_object('ok',true,'event',event_data); END IF;
 IF p_subscription_id !~ '^[A-Za-z0-9_-]{1,100}$' THEN RETURN jsonb_build_object('ok',false,'code','invalid_request'); END IF;
 SELECT * INTO i FROM cithela_private.cithela_mp_real_intents
 WHERE provider_subscription_id=p_subscription_id AND stage='linked' AND mode='production'
   AND collector_id=w.merchant_user_id AND consented_at<=w.received_at;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','linked_intent_required'); END IF;
 RETURN jsonb_build_object('ok',true,'intent',to_jsonb(i),'events',jsonb_build_array(event_data));
END
$function$;
REVOKE ALL ON FUNCTION public.cithela_mp_commercial_event_snapshot(bigint,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cithela_mp_commercial_event_snapshot(bigint,text) TO service_role;
