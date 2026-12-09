// Candidate server-only router. Do not pass browser-supplied events or IDs.
// Dependencies read the signed-event ledger and Mercado Pago's authenticated API.
// No payment creation, entitlement writes or fallback to the first tenant.
const fail=code=>({ok:false,code});
const numeric=x=>typeof x==='number'&&Number.isSafeInteger(x)&&x>0?String(x):typeof x==='string'&&/^[1-9][0-9]{0,29}$/.test(x)?x:null;
const subscriptionId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x)?x:null;
function validEvent(e,id,seller){
 return !!e&&numeric(e.id)===id&&e.live_mode===true&&String(e.merchant_user_id)===seller&&
 typeof e.event_id==='string'&&e.event_id.startsWith('commercial_')&&
 ['payment','subscription_authorized_payment'].includes(e.topic)&&!!numeric(e.resource_id)&&
 ['received','reconciled'].includes(e.processing_status)&&Number.isFinite(Date.parse(e.received_at));
}
export async function routeCommercialEvent({eventId,sellerId,readEvent,get,readSnapshot,process}={}){
 const id=numeric(eventId),seller=numeric(sellerId);
 if(!id||!seller||[readEvent,get,readSnapshot,process].some(fn=>typeof fn!=='function'))return fail('invalid_request');
 try{
  const event=await readEvent(id);
  if(!validEvent(event,id,seller))return fail('signed_event_required');
  const resource=numeric(event.resource_id);
  let invoiceId;
  if(event.topic==='subscription_authorized_payment')invoiceId=resource;
  else{
   const page=await get('/authorized_payments/search?'+new URLSearchParams({payment_id:resource}));
   if(!Array.isArray(page?.results)||page.results.length>20||page.paging?.total!==page.results.length)return fail('invoice_lookup_incomplete');
   const matches=page.results.filter(r=>numeric(r?.payment?.id)===resource);
   if(matches.length!==1)return fail('invoice_lookup_ambiguous');
   invoiceId=numeric(matches[0].id);
  }
  if(!invoiceId)return fail('invoice_lookup_incomplete');
  const invoice=await get('/authorized_payments/'+invoiceId);
  const subscription=subscriptionId(invoice?.preapproval_id);
  if(numeric(invoice?.id)!==invoiceId||!subscription||!numeric(invoice?.payment?.id)||
    (event.topic==='payment'&&numeric(invoice.payment.id)!==resource))return fail('invoice_mismatch');
  const snapshot=await readSnapshot(id,subscription);
  const intent=snapshot?.intent;
  if(snapshot?.ok!==true||!intent?.intent_id||!intent.tenant_id||!intent.owner_user_id||
    intent.stage!=='linked'||intent.mode!=='production'||intent.provider_subscription_id!==subscription||
    String(intent.collector_id)!==seller||!Array.isArray(snapshot.events)||snapshot.events.length!==1)return fail('linked_intent_required');
  const bound=snapshot.events[0];
  if(!validEvent(bound,id,seller)||bound.event_id!==event.event_id||bound.topic!==event.topic||
    numeric(bound.resource_id)!==resource||bound.received_at!==event.received_at||
    !Number.isFinite(Date.parse(intent.consented_at))||Date.parse(bound.received_at)<Date.parse(intent.consented_at))
   return fail('event_scope_mismatch');
  // Existing worker independently re-reads subscription, payment, seller,
  // buyer and invoice; its transactional activation remains authoritative.
  return await process({snapshot,get});
 }catch{return fail('provider_or_storage_unavailable')}
}
