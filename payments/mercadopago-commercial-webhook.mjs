import {handleMercadoPagoWebhook} from './mercadopago-webhook-handler.mjs';
export const COMMERCIAL_SELLER='530436523';
// Receiving a signed notification is not proof of payment. This receiver only
// stores an inbox entry. No checkout, provider mutation or entitlement writes.
export async function handleCommercialWebhook(request,config){
 const enabled=config?.merchantUserId===COMMERCIAL_SELLER &&
 typeof config?.secret==='string'&&config.secret.length>=16&&
 config.secret!==config.testSecret&&typeof config?.storeSignedEvent==='function';
 if(request.method==='GET')return handleMercadoPagoWebhook(request,{...config,enabled,liveMode:true});
 if(request.method!=='POST'||!enabled)return handleMercadoPagoWebhook(request,{...config,enabled,liveMode:true});
 // Choose a diagnostic lane for false-mode messages. The shared handler still
 // checks HMAC, timestamp, merchant and resource before any storage.
 let liveMode=true;
 try{
  if(Number(request.headers.get('content-length')||0)>16384)return new Response(null,{status:413});
  const raw=await request.clone().text();
  if(raw.length>16384)return new Response(null,{status:413});
  if(JSON.parse(raw)?.live_mode===false)liveMode=false;
 }catch{/* shared handler rejects malformed payload */}
 return handleMercadoPagoWebhook(request,{
  enabled,secret:config.secret,merchantUserId:COMMERCIAL_SELLER,liveMode,nowMs:config.nowMs,
  async storeSignedEvent(event){
   // Distinct provider deliveries on the same subscription can represent a
   // renewal or cancellation. Do not deduplicate them solely by resource.
   const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([event.requestId,event.topic,event.resourceId,event.liveMode]))));
   const eventId='commercial_'+Array.from(digest).map(x=>x.toString(16).padStart(2,'0')).join('');
   return config.storeSignedEvent({...event,eventId});
  }
 });
}
