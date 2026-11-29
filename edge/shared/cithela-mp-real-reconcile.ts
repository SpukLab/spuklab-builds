import {processRealPayment} from "../../payments/mercadopago-real-payment-worker.mjs";
import {inspectProductionConfig,inspectProductionSeller} from "../../payments/mercadopago-production-readiness.mjs";
const env=(n:string)=>Deno.env.get(n)?.trim()||"";
export async function reconcileRealPayment(db:any,topic:string|null=null,resource:string|null=null){
 const fail=(code:string)=>({ok:false,code});
 const token=env("CITHELA_MP_PROD_ACCESS_TOKEN"),merchant=env("CITHELA_MP_PROD_MERCHANT_USER_ID"),secret=env("CITHELA_MP_PROD_WEBHOOK_SECRET");
 const config=inspectProductionConfig({token,merchant,secret,testToken:env("CITHELA_MP_TEST_ACCESS_TOKEN"),testSecret:env("CITHELA_MP_WEBHOOK_SECRET")});
 if(!config.tokenConfigured||!config.secretConfigured||!config.merchantConfigured||merchant!=="530436523")return fail("commercial_config_missing");
 try{
  const {data:snapshot,error}=await db.rpc("cithela_mp_real_processing_snapshot",{p_topic:topic,p_resource_id:resource});
  if(error)return fail("storage_unavailable");
  return await processRealPayment({
   snapshot,
   async get(path:string){
    if(!/^\/(users|preapproval|authorized_payments|v1\/payments)(\/|\?|$)/.test(path)||path.includes(".."))throw Error("invalid_path");
    const res=await fetch("https://api.mercadopago.com"+path,{headers:{Authorization:"Bearer "+token,Accept:"application/json"},signal:AbortSignal.timeout(8000),redirect:"error"});
    if(!res.ok)throw Error("provider_read_unavailable");const value=await res.json();
    if(path==="/users/me"&&!inspectProductionSeller(value,merchant))throw Error("seller_not_verified");
    return value;
   },
   async activate({intent,event,proof,payerId}:any){
    const {data,error}=await db.rpc("cithela_mp_real_activate",{p_intent_id:intent.intent_id,p_payment_id:proof.payment_id,p_invoice_id:proof.invoice_id,p_event_id:event.id,p_approved_at:proof.approved_at,p_debit_at:proof.debit_at,p_period_end:proof.period_end,p_payer_id:payerId});
    if(error)return fail("activation_storage_unavailable");return data;
   }
  });
 }catch{return fail("provider_or_storage_unavailable");}
}
