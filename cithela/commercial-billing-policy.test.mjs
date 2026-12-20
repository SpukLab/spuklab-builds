import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyBillingEvidence as classify,previewPartnerCommission as preview} from './payments/commercial-billing-policy.mjs';
const c={intent_id:'intent1',subscription_id:'sub1',collector_id:'merchant',payer_id:'payer',owner_user_id:'owner1',currency_id:'ARS',amount_minor:1500000,mode:'production',plan_code:'cithela-monthly',consented_at:'2026-01-01T00:00:00Z'};
const dates=['2026-01-01T00:00:00Z','2026-02-01T00:00:00Z','2026-03-01T00:00:00Z','2026-04-01T00:00:00Z','2026-05-01T00:00:00Z'];
const period=(i,checked=dates[i])=>({...c,payment_id:'payment'+i,invoice_id:'invoice'+i,event_id:'event'+i,debit_at:dates[i],period_end:dates[i+1],approved_at:dates[i],event_received_at:dates[i],checked_at:checked,provider_verified:true,signed_event_verified:true,live_mode:true,payment_status:'approved',payment_detail:'accredited',refunded_minor:0,chargeback_open:false});
const run=(history,evidence,now=evidence.checked_at)=>classify({contract:c,history,evidence,now,historyComplete:true});
const referral={partner_id:'seller1',owner_user_id:c.owner_user_id,claimed_at:c.consented_at,consent_version:'partner-v1'};
test('first payment and renewal advance distinct intervals; replays do not',()=>{
 assert.equal(run([],period(0)).action,'record_first');
 assert.equal(run([period(0)],period(1)).action,'record_renewal');
 assert.equal(run([period(0)],period(0)).action,'duplicate');
 assert.equal(run([period(0)],{...period(1),invoice_id:period(0).invoice_id}).code,'payment_or_invoice_conflict');
});
test('wrong owner contract, amount, environment, stale check, pending and unverified webhooks fail closed',()=>{
 for(const patch of [{subscription_id:'other'},{amount_minor:10},{live_mode:false},{signed_event_verified:false},{provider_verified:false},{payment_status:'pending'},{chargeback_open:true},{refunded_minor:null}]){
  assert.equal(run([], {...period(0),...patch}).ok,false);
 }
 assert.equal(run([],period(0),'2026-01-01T01:00:00Z').ok,false);
 assert.equal(run([], {...period(0),payment_status:'charged_back'}).action,'review_reversal');
});
test('missing and overlapping periods, duplicate history and incomplete history cannot advance billing',()=>{
 assert.equal(run([period(0)],period(2)).code,'period_gap_or_overlap');
 assert.equal(run([period(0),period(0)],period(1)).ok,false);
 assert.equal(run([period(0)],{...period(1),debit_at:'2026-01-31T00:00:00Z'}).code,'period_gap_or_overlap');
 assert.equal(classify({contract:c,history:[],evidence:period(0),now:dates[0]}).ok,false);
});
test('commission preview is 30 percent for at most three distinct verified intervals, no payout',()=>{
 const now=dates[3],history=[0,1,2,3].map(i=>period(i,now));
 const result=preview({contract:c,history,referral,now,historyComplete:true});
 assert.deepEqual(result.items.map(x=>x.candidate_minor),[450000,450000,450000]);assert.equal(result.payout_enabled,false);
 const stale=preview({contract:c,history:[period(0),period(1),period(2)],referral,now,historyComplete:true});
 assert.ok(stale.items.every(x=>x.candidate_minor===null));
 const reversal=preview({contract:c,history:history.map((p,i)=>i===0?{...p,payment_status:'refunded',refunded_minor:p.amount_minor}:p),referral,now,historyComplete:true});
 assert.deepEqual(reversal.items.map(x=>x.candidate_minor),[null,450000,450000]);
 assert.equal(preview({contract:c,history,referral:{...referral,claimed_at:dates[1]},now,historyComplete:true}).items.length,0);
 assert.equal(preview({contract:c,history,referral:{...referral,owner_user_id:'other'},now,historyComplete:true}).items.length,0);
});
