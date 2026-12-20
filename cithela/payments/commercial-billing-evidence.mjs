// Server-only, read-only adapter. get(path) must issue authenticated GETs;
// events must originate in the signature-verified server inbox, never a browser.
const fail=code=>({ok:false,code,evidence:[],payout_enabled:false});
const id=v=>typeof v==='number'&&!Number.isSafeInteger(v)?null:/^\d{1,30}$/.test(String(v??''))?String(v):null;
const key=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(v);
const time=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(v)?Date.parse(v):NaN;
const iso=v=>new Date(time(v)).toISOString();
function minor(v){const m=/^(0|[1-9]\d{0,10})(?:\.(\d{1,2}))?$/.exec(String(v??''));return m?Number(m[1])*100+Number((m[2]||'').padEnd(2,'0')):null}
const monthly=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&b-a>=27*86400000&&b-a<=32*86400000;
const adverse=p=>['refunded','charged_back','in_mediation'].includes(p.status)||/refund|mediati|chargeback|bpp_/i.test(p.status_detail||'');
function valid(c){return c?.mode==='production'&&c.stage==='linked'&&key(c.intent_id)&&key(c.provider_subscription_id)&&id(c.collector_id)&&id(c.payer_id)&&c.currency_id==='ARS'&&Number.isSafeInteger(c.amount_minor)&&c.amount_minor>0&&key(c.external_reference)&&Number.isFinite(time(c.consented_at))}
async function list(get,c){
 const ids=[],seen=new Set();let total=null;
 for(let page=0;page<5;page++){
  const offset=ids.length,r=await get('/authorized_payments/search?preapproval_id='+encodeURIComponent(c.provider_subscription_id)+'&limit=20&offset='+offset),p=r?.paging;
  if(!Array.isArray(r?.results)||!Number.isSafeInteger(p?.total)||p.total<0||p.total>100||p.offset!==offset||(total!==null&&total!==p.total)||r.results.length!==Math.min(20,p.total-offset))return null;
  total=p.total;
  for(const row of r.results){const n=id(row?.id);if(!n||seen.has(n)||row.preapproval_id!==c.provider_subscription_id)return null;seen.add(n);ids.push(n)}
  if(ids.length===total)return ids;
 }
 return null;
}
function eventFor(events,c,i,p,now){
 return events.filter(e=>Number.isSafeInteger(e.id)&&e.id>0&&typeof e.event_id==='string'&&e.event_id.startsWith('commercial_')&&e.live_mode===true&&id(e.merchant_user_id)===id(c.collector_id)&&['received','reconciled'].includes(e.processing_status)&&time(e.received_at)>=time(c.consented_at)&&time(e.received_at)>=time(p.date_approved)-300000&&time(e.received_at)<=now&&((e.topic==='payment'&&id(e.resource_id)===id(p.id))||(e.topic==='subscription_authorized_payment'&&id(e.resource_id)===id(i.id)))).sort((a,b)=>time(b.received_at)-time(a.received_at)||b.id-a.id)[0];
}
export async function collectBillingReviewEvidence({contract:c,events,get,clock=()=>new Date().toISOString()}={}){
 if(!valid(c)||!Array.isArray(events)||typeof get!=='function')return fail('invalid_trusted_snapshot');
 try{
  const seller=await get('/users/me'),s=await get('/preapproval/'+encodeURIComponent(c.provider_subscription_id)),r=s?.auto_recurring;
  if(id(seller?.id)!==id(c.collector_id)||s?.id!==c.provider_subscription_id||id(s.collector_id)!==id(c.collector_id)||id(s.payer_id)!==id(c.payer_id)||s.external_reference!==c.external_reference||s.live_mode===false||!['authorized','paused','cancelled','canceled'].includes(s.status)||r?.frequency!==1||r.frequency_type!=='months'||r.currency_id!=='ARS'||minor(r.transaction_amount)!==c.amount_minor||r.billing_day_proportional===true)return fail('subscription_identity_mismatch');
  const ids=await list(get,c);if(!ids)return fail('invoice_history_incomplete');
  const invoices=[];
  for(const n of ids){const i=await get('/authorized_payments/'+n);if(id(i?.id)!==n||i.preapproval_id!==c.provider_subscription_id||i.external_reference!==c.external_reference||i.currency_id!=='ARS'||minor(i.transaction_amount)!==c.amount_minor||i.type!=='scheduled'||!Number.isFinite(time(i.debit_date))||time(i.debit_date)<time(c.consented_at)-86400000)return fail('invoice_identity_mismatch');invoices.push(i)}
  const again=await list(get,c);if(!again||[...ids].sort().join(',')!==[...again].sort().join(','))return fail('invoice_history_changed');
  invoices.sort((a,b)=>time(a.debit_date)-time(b.debit_date));
  const evidence=[],seen=new Set();let pending=false;
  for(let j=0;j<invoices.length;j++){
   const i=invoices[j],next=invoices[j+1],start=time(i.debit_date);
   if(next&&!monthly(start,time(next.debit_date)))return fail('period_boundary_ambiguous');
   const n=id(i.payment?.id);if(!n){pending=true;continue}
   if(seen.has(n))return fail('duplicate_provider_payment');seen.add(n);
   const p=await get('/v1/payments/'+n);
   if(id(p?.id)!==n||id(p.collector_id)!==id(c.collector_id)||id(p.payer?.id)!==id(c.payer_id)||p.live_mode!==true||p.currency_id!=='ARS'||minor(p.transaction_amount)!==c.amount_minor||(p.external_reference!=null&&p.external_reference!==c.external_reference))return fail('payment_identity_mismatch');
   const refund=minor(p.transaction_amount_refunded);if(refund===null||refund>c.amount_minor)return fail('refund_evidence_missing');
   const credited=p.status==='approved'&&p.status_detail==='accredited',reversed=adverse(p)||refund>0||(Array.isArray(p.refunds)&&p.refunds.length>0);
   if(!credited&&!reversed){pending=true;continue}
   if(pending)return fail('unresolved_prior_period');
   if(credited&&!reversed&&i.payment.status!=='approved')return fail('invoice_payment_state_mismatch');
   const checked=clock(),now=time(checked),approved=time(p.date_approved);
   if(!Number.isFinite(now)||!Number.isFinite(approved)||approved<time(c.consented_at)||approved>now+300000)return fail('payment_date_invalid');
   // Historical end comes from the next invoice; global next_payment_date
   // is usable only for the latest invoice while authorized, never for history.
   const end=next?time(next.debit_date):s.status==='authorized'?time(s.next_payment_date):NaN;
   if(!monthly(start,end)||end<=approved)return fail('period_boundary_ambiguous');
   const event=eventFor(events,c,i,p,now);if(!event)return fail('signed_event_required');
   evidence.push({payment_id:n,invoice_id:id(i.id),event_id:event.id,subscription_id:c.provider_subscription_id,collector_id:id(c.collector_id),payer_id:id(c.payer_id),amount_minor:c.amount_minor,currency_id:'ARS',approved_at:iso(p.date_approved),debit_at:iso(i.debit_date),period_end:new Date(end).toISOString(),checked_at:iso(checked),payment_status:reversed?(p.status==='refunded'||p.status==='charged_back'?p.status:p.status==='in_mediation'?'in_mediation':'partially_refunded'):p.status,payment_detail:String(p.status_detail||''),refunded_minor:refund,chargeback_open:['in_mediation','charged_back'].includes(p.status),live_mode:true,provider_verified:true,history_complete:true});
  }
  return {ok:true,code:'billing_review_evidence',evidence,payout_enabled:false,subscription_status:s.status};
 }catch{return fail('provider_or_storage_unavailable')}
}
