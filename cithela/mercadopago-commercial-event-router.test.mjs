import test from 'node:test';
import assert from 'node:assert/strict';
import {routeCommercialEvent} from './payments/mercadopago-commercial-event-router.mjs';
const event={id:'21',event_id:'commercial_evt_21',topic:'payment',resource_id:'101',merchant_user_id:'777',live_mode:true,processing_status:'received',received_at:'2026-12-05T18:00:00Z'};
const intent={intent_id:'intent-b',tenant_id:'tenant-b',owner_user_id:'owner-b',stage:'linked',mode:'production',provider_subscription_id:'sub-b',collector_id:'777',consented_at:'2026-12-01T00:00:00Z'};
function fixture(overrides={}){
 const calls=[];
 const opts={eventId:'21',sellerId:'777',readEvent:async id=>{calls.push(['event',id]);return event},get:async path=>{calls.push(['get',path]);return path.includes('/search?')?{results:[{id:'201',payment:{id:'101'}}],paging:{total:1}}:{id:'201',preapproval_id:'sub-b',payment:{id:'101'}}},readSnapshot:async(id,sub)=>{calls.push(['snapshot',id,sub]);return {ok:true,intent,events:[event]}},process:async({snapshot})=>{calls.push(['process',snapshot.intent.tenant_id]);return {ok:true,code:'verified'}},...overrides};
 return {opts,calls};
}
test('payment event routes to its own subscription, never a default tenant',async()=>{
 const {opts,calls}=fixture();assert.equal((await routeCommercialEvent(opts)).ok,true);
 assert.deepEqual(calls,[['event','21'],['get','/authorized_payments/search?payment_id=101'],['get','/authorized_payments/201'],['snapshot','21','sub-b'],['process','tenant-b']]);
});
test('signed invoice event needs no payment search',async()=>{
 const invoiceEvent={...event,topic:'subscription_authorized_payment',resource_id:'201'};
 const {opts,calls}=fixture({readEvent:async()=>invoiceEvent,readSnapshot:async()=>({ok:true,intent,events:[invoiceEvent]})});
 assert.equal((await routeCommercialEvent(opts)).ok,true);
 assert.deepEqual(calls,[['get','/authorized_payments/201'],['process','tenant-b']]);
});
test('missing or invalid event cannot trigger provider reads',async()=>{
 for(const bad of [null,{...event,live_mode:false},{...event,merchant_user_id:'778'},{...event,event_id:'untrusted'},{...event,processing_status:'failed'},{...event,id:'22'}]){
  const {opts,calls}=fixture({readEvent:async()=>bad});assert.equal((await routeCommercialEvent(opts)).code,'signed_event_required');assert.deepEqual(calls,[]);
 }
});
test('truncated or ambiguous invoice search fails closed',async()=>{
 for(const page of [{results:[],paging:{total:1}},{results:[{id:'201',payment:{id:'101'}},{id:'202',payment:{id:'101'}}],paging:{total:2}}]){
  const {opts,calls}=fixture({get:async()=>page});assert.equal((await routeCommercialEvent(opts)).ok,false);assert.deepEqual(calls,[['event','21']]);
 }
});
test('provider invoice must match payment and contain valid subscription',async()=>{
 for(const invoice of [{id:'202',preapproval_id:'sub-b',payment:{id:'101'}},{id:'201',preapproval_id:'sub-b',payment:{id:'999'}},{id:'201',preapproval_id:'../../x',payment:{id:'101'}}]){
  const {opts,calls}=fixture({get:async p=>p.includes('/search?')?{results:[{id:'201',payment:{id:'101'}}],paging:{total:1}}:invoice});
  assert.equal((await routeCommercialEvent(opts)).code,'invoice_mismatch');assert.deepEqual(calls,[['event','21']]);
 }
});
test('different subscription, seller or nonproduction intent never reaches processor',async()=>{
 for(const bad of [{...intent,provider_subscription_id:'sub-a'},{...intent,collector_id:'999'},{...intent,mode:'test'},{...intent,stage:'prepared'}]){
  const {opts,calls}=fixture({readSnapshot:async()=>({ok:true,intent:bad,events:[event]})});
  assert.equal((await routeCommercialEvent(opts)).code,'linked_intent_required');assert.ok(!calls.some(c=>c[0]==='process'));
 }
});
test('event must remain identical and postdate the specific consent',async()=>{
 for(const snapshot of [{ok:true,intent,events:[{...event,resource_id:'999'}]},{ok:true,intent:{...intent,consented_at:'2026-12-06T00:00:00Z'},events:[event]}]){
  const {opts,calls}=fixture({readSnapshot:async()=>snapshot});assert.equal((await routeCommercialEvent(opts)).code,'event_scope_mismatch');assert.ok(!calls.some(c=>c[0]==='process'));
 }
});
test('provider or database failures return safe retryable errors',async()=>{
 const {opts}=fixture({get:async()=>{throw Error('private detail')}});assert.deepEqual(await routeCommercialEvent(opts),{ok:false,code:'provider_or_storage_unavailable'});
});
test('invalid identifier rejected without IO',async()=>{
 const {opts,calls}=fixture({eventId:'../1'});assert.equal((await routeCommercialEvent(opts)).code,'invalid_request');assert.deepEqual(calls,[]);
});
