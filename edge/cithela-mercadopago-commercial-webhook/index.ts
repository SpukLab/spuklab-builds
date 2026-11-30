import {createClient} from "npm:@supabase/supabase-js@2.117.2";
import {handleCommercialWebhook} from "../../payments/mercadopago-commercial-webhook.mjs";
import {reconcileRealPayment} from "../shared/cithela-mp-real-reconcile.ts";
const env=(name:string)=>Deno.env.get(name)?.trim()||"";
Deno.serve(async(req:Request)=>{
 let key=env("SUPABASE_SERVICE_ROLE_KEY");
 try{key=JSON.parse(env("SUPABASE_SECRET_KEYS")||"{}").default||key;}catch{}
 const url=env("SUPABASE_URL");
 const secret=env("CITHELA_MP_PROD_WEBHOOK_SECRET");
 const merchantUserId=env("CITHELA_MP_PROD_MERCHANT_USER_ID");
 return handleCommercialWebhook(req,{
  secret:url&&key?secret:"",testSecret:env("CITHELA_MP_WEBHOOK_SECRET"),merchantUserId,
  async storeSignedEvent(event:{eventId:string;topic:string;resourceId:string;requestId:string;merchantUserId:string;liveMode:boolean;occurredAt:string|null}){
   const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
   const {data,error}=await db.rpc("cithela_mp_record_signed_event",{
    p_event_id:event.eventId,p_topic:event.topic,p_resource_id:event.resourceId,
    p_request_id:event.requestId,p_merchant_user_id:event.merchantUserId,
    p_live_mode:event.liveMode,p_occurred_at:event.occurredAt
   });
   if(error)throw Error("storage_unavailable");
   if(data?.ok){
    console.info("cithela_mp_commercial_inbox",event.liveMode?"live_received":"diagnostic_received");
    if(event.liveMode===true&&["payment","subscription_authorized_payment"].includes(event.topic)&&env("CITHELA_MP_REAL_PILOT_ENABLED")==="true"){
     const runtime=(globalThis as unknown as {EdgeRuntime?:{waitUntil:(p:Promise<unknown>)=>void}}).EdgeRuntime;
     if(runtime?.waitUntil)runtime.waitUntil(reconcileRealPayment(db,event.topic,event.resourceId).then(result=>{console.info("cithela_mp_real_reconcile",result?.ok?"processed":"pending");}).catch(()=>{console.info("cithela_mp_real_reconcile","pending");}));
    }
   }
   return data;
  }
 });
});
