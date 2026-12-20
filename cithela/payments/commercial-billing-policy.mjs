// Server-side policy only: no network, DB mutation, checkout or payout.
// Inputs must come from verified provider reads + signed-event storage, never a browser.
const goodId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(v);
const money=v=>Number.isSafeInteger(v)&&v>0;
const instant=v=>typeof v==='string'&&/^\d{4}-\d\d-\d\dT/.test(v)&&Number.isFinite(Date.parse(v))?Date.parse(v):NaN;
const bad=code=>({ok:false,action:'review',code});
const fields=['intent_id','subscription_id','collector_id','payer_id','currency_id','amount_minor'];
function validContract(c){
 return c?.mode==='production'&&['cithela_monthly','cithela-monthly'].includes(c.plan_code)&&
 fields.slice(0,4).every(k=>goodId(c[k]))&&c.currency_id==='ARS'&&money(c.amount_minor)&&Number.isFinite(instant(c.consented_at));
}
function validPeriod(p,c){
 return !!p&&fields.every(k=>p[k]===c[k])&&goodId(p.payment_id)&&goodId(p.invoice_id)&&
 Number.isFinite(instant(p.debit_at))&&Number.isFinite(instant(p.period_end))&&Number.isFinite(instant(p.approved_at))&&
 instant(p.debit_at)>=instant(c.consented_at)-86400000&&instant(p.approved_at)>=instant(c.consented_at)&&
 instant(p.period_end)>instant(p.debit_at)&&instant(p.period_end)>instant(p.approved_at)&&
 instant(p.period_end)-instant(p.debit_at)<=32*86400000;
}
function samePeriod(a,b){
 return fields.every(k=>a[k]===b[k])&&a.payment_id===b.payment_id&&a.invoice_id===b.invoice_id&&
 ['debit_at','period_end','approved_at'].every(k=>instant(a[k])===instant(b[k]));
}
function historyOrder(history,c){
 if(!Array.isArray(history)||history.some(p=>!validPeriod(p,c)))return null;
 const sorted=[...history].sort((a,b)=>instant(a.debit_at)-instant(b.debit_at));
 const payments=new Set(),invoices=new Set();
 for(let i=0;i<sorted.length;i++){
  const p=sorted[i];
  if(payments.has(p.payment_id)||invoices.has(p.invoice_id)||i&&instant(p.debit_at)<instant(sorted[i-1].period_end))return null;
  payments.add(p.payment_id);invoices.add(p.invoice_id);
 }
 return sorted;
}
function verifiedFresh(e,now){
 const checked=instant(e?.checked_at),event=instant(e?.event_received_at);
 return e?.provider_verified===true&&e?.signed_event_verified===true&&e.live_mode===true&&goodId(e.event_id)&&
 Number.isFinite(now)&&Number.isFinite(checked)&&checked<=now&&now-checked<=15*60000&&
 Number.isFinite(event)&&event<=now&&event>=instant(e.approved_at)-5*60000&&
 instant(e.approved_at)<=now+5*60000;
}
// A reconciled invoice defines its billing interval. Never infer the interval
// from today's date or a webhook alone. Gaps/overlaps go to review.
export function classifyBillingEvidence({contract,history,evidence,now,historyComplete=false}={}){
 const t=instant(now);
 if(!validContract(contract)||historyComplete!==true)return bad('contract_or_history_unverified');
 const rows=historyOrder(history,contract);
 if(!rows||!validPeriod(evidence,contract)||!verifiedFresh(evidence,t))return bad('evidence_unverified');
 const old=rows.find(p=>p.payment_id===evidence.payment_id||p.invoice_id===evidence.invoice_id);
 if(old&&!samePeriod(old,evidence))return bad('payment_or_invoice_conflict');
 if(['refunded','charged_back','partially_refunded'].includes(evidence.payment_status)||
    Number.isSafeInteger(evidence.refunded_minor)&&evidence.refunded_minor>0)
  return {ok:false,action:'review_reversal',code:'reversal_requires_review',known_payment:!!old};
 if(evidence.payment_status!=='approved'||evidence.payment_detail!=='accredited'||evidence.refunded_minor!==0||evidence.chargeback_open!==false)
  return bad('payment_not_accredited');
 if(old)return {ok:true,action:'duplicate',code:'already_recorded'};
 if(instant(evidence.period_end)<=t)return bad('historical_period_requires_review');
 const last=rows.at(-1);
 if(last&&instant(evidence.debit_at)!==instant(last.period_end))return bad('period_gap_or_overlap');
 return {ok:true,action:last?'record_renewal':'record_first',code:'verified_period_candidate',
  payment_id:evidence.payment_id,invoice_id:evidence.invoice_id,period_end:evidence.period_end,
  amount_minor:contract.amount_minor,renewal_number:rows.length};
}
// Preview only. The first three distinct paid billing intervals are considered,
// including reversed intervals (no silent replacement). No wallet or liability.
// Basis proposed: credited gross subscription amount, before fees; reversals go
// to review instead of guessing the net or clawback. Never send a payout here.
export function previewPartnerCommission({contract,history,referral,now,historyComplete=false}={}){
 const t=instant(now),rows=validContract(contract)?historyOrder(history,contract):null;
 if(!rows||!Number.isFinite(t)||historyComplete!==true)return {ok:false,code:'history_requires_review',payout_enabled:false};
 if(!referral||referral.consent_version!=='partner-v1'||!goodId(referral.partner_id)||referral.owner_user_id!==contract.owner_user_id||
 !goodId(contract.owner_user_id)||!Number.isFinite(instant(referral.claimed_at))||instant(referral.claimed_at)>instant(contract.consented_at))
  return {ok:true,code:'no_eligible_referral',items:[],payout_enabled:false};
 // Require contiguous verified history; missing or duplicate periods must not
 // accidentally create another commission window.
 if(rows.some((p,i)=>i&&instant(p.debit_at)!==instant(rows[i-1].period_end)))
  return {ok:false,code:'history_requires_review',payout_enabled:false};
 const items=rows.slice(0,3).map((p,i)=>{
  const fresh=verifiedFresh(p,t);
  const credited=fresh&&p.payment_status==='approved'&&p.payment_detail==='accredited'&&p.refunded_minor===0&&p.chargeback_open===false;
  const amount=credited?Number((BigInt(p.amount_minor)*30n+50n)/100n):null;
  return {period_number:i+1,payment_id:p.payment_id,invoice_id:p.invoice_id,currency_id:'ARS',
   review_state:credited?'candidate':'requires_review',candidate_minor:amount};
 });
 return {ok:true,code:'commission_review_only',partner_id:referral.partner_id,items,payout_enabled:false};
}
