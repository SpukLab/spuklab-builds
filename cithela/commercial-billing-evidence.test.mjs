import test from 'node:test';
import assert from 'node:assert/strict';
import {collectBillingReviewEvidence as collect} from './payments/commercial-billing-evidence.mjs';
const c={intent_id:'intent1',provider_subscription_id:'sub1',collector_id:'100',payer_id:'200',currency_id:'ARS',amount_minor:1500000,external_reference:'ref1',mode:'production',stage:'linked',consented_at:'2026-01-01T00:00:00Z'};
const dates=['2026-01-01T00:00:00Z','2026-02-01T00:00:00Z','2026-03-01T00:00:00Z','2026-04-01T00:00:00Z'];
const now='2026-03-02T00:00:00Z';
function fixture({patchSub={},patchInvoice={},patchPayment={},patchPage={},eventsPatch={}}={}){
 const subscription={id:'sub1',collector_id:100,payer_id:200,external_reference:'ref1',live_mode:true,status:'authorized',next_payment_date:dates[3],auto_recurring:{frequency:1,frequency_type:'months',currency_id:'ARS',transaction_amount:15000},...patchSub};
 const invoices=[0,1,2].map(i=>({id:10+i,preapproval_id:'sub1',external_reference:'ref1',type:'scheduled',currency_id:'ARS',transaction_amount:'15000.00',debit_date:dates[i],payment:{id:20+i,status:'approved'},...(patchInvoice[i]||{})}));
 const payments=invoices.map((_,i)=>({id:20+i,collector_id:100,payer:{id:200},live_mode:true,currency_id:'ARS',transaction_amount:15000,transaction_amount_refunded:0,status:'approved',status_detail:'accredited',date_approved:dates[i],refunds:[],...(patchPayment[i]||{})}));
 const events=invoices.map((_,i)=>({id:100+i,event_id:'commercial_'+i,live_mode:true,merchant_user_id:'100',topic:'payment',resource_id:String(20+i),received_at:dates[i],processing_status:'received',...(eventsPatch[i]||{})}));
 const calls=[];
 const get=async path=>{calls.push(path);if(path==='/users/me')return {id:100};if(path==='/preapproval/sub1')return subscription;if(path.startsWith('/authorized_payments/search?'))return {paging:{total:invoices.length,offset:0},results:invoices.map(i=>({id:i.id,preapproval_id:i.preapproval_id})),...patchPage};if(path.startsWith('/authorized_payments/'))return invoices.find(i=>String(i.id)===path.split('/').at(-1));if(path.startsWith('/v1/payments/'))return payments.find(i=>String(i.id)===path.split('/').at(-1));throw Error('unexpected path')};
 return {contract:c,events,get,clock:()=>now,calls};
}
test('historical invoice boundaries and latest next debit',async()=>{
 const f=fixture(),r=await collect(f);assert.equal(r.code,'billing_review_evidence');assert.deepEqual(r.evidence.map(e=>e.period_end),dates.slice(1).map(d=>new Date(d).toISOString()));assert.deepEqual(r.evidence.map(e=>e.event_id),[100,101,102]);assert.equal(r.payout_enabled,false);assert.equal(f.calls.filter(p=>p.startsWith('/authorized_payments/search?')).length,2);
});
test('incomplete, cross-account or unsigned evidence is rejected',async()=>{
 for(const f of [fixture({patchPage:{paging:{total:4,offset:0}}}),fixture({patchSub:{payer_id:999}}),fixture({patchPayment:{1:{collector_id:999}}}),fixture({eventsPatch:{1:{live_mode:false}}}),fixture({patchPayment:{1:{transaction_amount_refunded:undefined}}})]){const r=await collect(f);assert.equal(r.ok,false);assert.deepEqual(r.evidence,[])}
});
test('reversal and pending periods never become clean credits',async()=>{
 let r=await collect(fixture({patchPayment:{0:{status:'refunded',status_detail:'refunded',transaction_amount_refunded:15000}}}));assert.equal(r.code,'billing_review_evidence');assert.equal(r.evidence[0].payment_status,'refunded');assert.equal(r.evidence[0].refunded_minor,1500000);
 r=await collect(fixture({patchPayment:{1:{status:'in_mediation',status_detail:'pending'}}}));assert.equal(r.evidence[1].chargeback_open,true);
 r=await collect(fixture({patchInvoice:{2:{payment:null}}}));assert.equal(r.evidence.length,2);
 r=await collect(fixture({patchInvoice:{1:{payment:null}}}));assert.equal(r.code,'unresolved_prior_period');
});
test('missing, cancelled and ambiguous boundaries are not guessed',async()=>{
 for(const f of [fixture({patchSub:{next_payment_date:undefined}}),fixture({patchSub:{status:'cancelled'}}),fixture({patchInvoice:{1:{debit_date:'2026-02-10T00:00:00Z'}}})]){const r=await collect(f);assert.equal(r.code,'period_boundary_ambiguous');assert.deepEqual(r.evidence,[])}
});
