import {verifyCommercialSubscription,verifyCommercialPayment,SELLER} from './mercadopago-commercial-core.mjs';
const numberId=x=>/^\d{1,30}$/.test(String(x??''))?String(x):null;
const fail=code=>({ok:false,code});
/** Only GETs and a trusted DB transaction. No charge or subscription writes. */
export async function processRealPayment({snapshot,get,activate}){
 if(snapshot?.ok!==true||!snapshot.intent||!Array.isArray(snapshot.events))return fail(snapshot?.code||'no_linked_pilot');
 const intent=snapshot.intent;
 if(!snapshot.events.length)return fail('signed_event_required');
 const [seller,subscription]=await Promise.all([get('/users/me'),get('/preapproval/'+encodeURIComponent(intent.provider_subscription_id))]);
 const sub=verifyCommercialSubscription(intent,subscription);
 if(!sub.ok||!sub.payer_id||sub.status!=='authorized')return fail('subscription_not_authorized_or_mismatch');
 const buyer=await get('/users/'+encodeURIComponent(sub.payer_id));
 let last='invoice_not_found';
 for(const event of snapshot.events){
  if(event.live_mode!==true||event.merchant_user_id!==SELLER||!String(event.event_id).startsWith('commercial_'))continue;
  let invoiceId;
  if(event.topic==='subscription_authorized_payment')invoiceId=numberId(event.resource_id);
  else if(event.topic==='payment'&&numberId(event.resource_id)){
   const page=await get('/authorized_payments/search?'+new URLSearchParams({payment_id:event.resource_id}));
   if(!Array.isArray(page?.results)||page.paging?.total!==page.results.length||page.results.length>20){last='invoice_lookup_incomplete';continue;}
   const matches=page.results.filter(x=>x.preapproval_id===intent.provider_subscription_id&&numberId(x.payment?.id)===event.resource_id);
   if(matches.length!==1)continue;
   invoiceId=numberId(matches[0].id);
  }
  if(!invoiceId)continue;
  const invoice=await get('/authorized_payments/'+invoiceId);
  if(invoice.preapproval_id!==intent.provider_subscription_id||numberId(invoice.id)!==invoiceId)continue;
  const paymentId=numberId(invoice.payment?.id);
  if(!paymentId)continue;
  const payment=await get('/v1/payments/'+paymentId);
  const proof=verifyCommercialPayment({intent:{...intent,payer_id:sub.payer_id},subscription,invoice,payment,event,seller,buyer});
  if(!proof.ok){last=proof.code;continue;}
  return activate({intent,event,proof,payerId:sub.payer_id});
 }
 return fail(last);
}
