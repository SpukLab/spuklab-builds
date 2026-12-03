import test from 'node:test';
import assert from 'node:assert/strict';
import {APP,SELLER,buildCommercialPreapproval,prepareCommercialCheckout,verifyCommercialPayment} from './mercadopago-commercial-core.mjs';
function fixture(){
 const intent={mode:'production',stage:'linked',collector_id:SELLER,application_id:APP,currency_id:'ARS',amount_minor:100000,external_reference:'cithela_prod_'+ 'a'.repeat(32),payer_email:'customer@example.invalid',payer_id:'90000001',provider_subscription_id:'sub-1',consented_at:'2026-11-29T14:00:00Z'};
 const subscription={id:'sub-1',application_id:APP,collector_id:SELLER,external_reference:intent.external_reference,payer_id:intent.payer_id,status:'authorized',next_payment_date:'2026-12-29T14:01:00Z',auto_recurring:{frequency:1,frequency_type:'months',transaction_amount:1000,currency_id:'ARS'}};
 return {intent,subscription,invoice:{id:'21',preapproval_id:'sub-1',currency_id:'ARS',transaction_amount:'1000.00',debit_date:'2026-11-29T14:01:00Z',payment:{id:'22',status:'approved'}},payment:{id:'22',live_mode:true,status:'approved',status_detail:'accredited',collector_id:SELLER,payer:{id:intent.payer_id},currency_id:'ARS',transaction_amount:1000,transaction_amount_refunded:0,refunds:[],date_approved:'2026-11-29T14:01:00Z'},event:{event_id:'commercial_fixture',topic:'payment',resource_id:'22',live_mode:true,merchant_user_id:SELLER,received_at:'2026-11-29T14:01:02Z'},seller:{id:SELLER,site_id:'MLA',tags:['normal']},buyer:{id:intent.payer_id,site_id:'MLA',tags:['normal'],email:intent.payer_email}};
}
test('strict real payment proof requires matching subscription, invoice, payment and signed event',()=>{
 const f=fixture();assert.equal(verifyCommercialPayment(f).ok,true);
 f.event.topic='subscription_authorized_payment';f.event.resource_id='21';assert.equal(verifyCommercialPayment(f).ok,true);
});
test('test events, identities, wrong amounts, refunds and another subscription never qualify',()=>{
 for(const mutate of [f=>f.event.live_mode=false,f=>f.event.event_id='pilot_test',f=>f.event.resource_id='23',f=>f.subscription.application_id='8696856635112318',f=>f.payment.live_mode=false,f=>f.payment.transaction_amount=999,f=>f.payment.transaction_amount_refunded=1,f=>f.payment.status='pending',f=>f.invoice.preapproval_id='other',f=>f.buyer.tags=['test_user'],f=>f.seller.tags=['test_user'],f=>f.payment.payer.id=SELLER,f=>f.intent.consented_at='2026-12-01T00:00:00Z']){
 const f=fixture();mutate(f);assert.equal(verifyCommercialPayment(f).ok,false);
 }
});
test('checkout is pending, consent amount from stored intent and real mode only',()=>{
 const f=fixture();f.intent.stage='claimed';const built=buildCommercialPreapproval(f.intent);
 assert.equal(built.body.status,'pending');assert.equal(built.body.auto_recurring.transaction_amount,1000);assert.equal('card_token_id' in built.body,false);
 f.intent.mode='test';assert.equal(buildCommercialPreapproval(f.intent).ok,false);
});
test('ambiguous POST never creates twice; recover only exact reference',async()=>{
 const f=fixture();const intent={...f.intent,stage:'prepared',provider_subscription_id:null,payer_id:null};
 let posts=0,claims=0,links=0;
 const args={intent,claim:async()=>({code:++claims===1?'claimed':'recover_only'}),create:async()=>{posts++;throw Error('timeout');},recover:async()=>({complete:true,results:[f.subscription]}),read:async()=>({...f.subscription,status:'pending',init_point:'https://www.mercadopago.com.ar/checkout/v1/subscription/test'}),link:async()=>{links++;return {ok:true};}};
 assert.equal((await prepareCommercialCheckout(args)).code,'provider_outcome_pending');
 assert.equal((await prepareCommercialCheckout(args)).code,'checkout_ready');
 assert.equal(posts,1);assert.equal(links,1);
 args.recover=async()=>({complete:false,results:[f.subscription]});assert.equal((await prepareCommercialCheckout(args)).code,'provider_outcome_pending');assert.equal(posts,1);
});

test('no activation proof without a bounded billing date',()=>{const f=fixture();delete f.subscription.next_payment_date;assert.equal(verifyCommercialPayment(f).code,'billing_period_unverified');});

test('no activation without matching payer email evidence',()=>{const f=fixture();delete f.buyer.email;assert.equal(verifyCommercialPayment(f).code,'payer_email_unverified');});

test('worker reconciles exact signed invoice; simulated events never activate',async()=>{
 const {processRealPayment}=await import('./mercadopago-real-payment-worker.mjs');
 const f=fixture();f.event.id=1;
 let writes=0;
 const args={snapshot:{ok:true,intent:f.intent,events:[f.event]},
 get:async path=>{
  if(path==='/users/me')return f.seller;
  if(path==='/users/'+f.intent.payer_id)return f.buyer;
  if(path==='/preapproval/sub-1')return f.subscription;
  if(path==='/authorized_payments/search?payment_id=22')return {results:[f.invoice],paging:{total:1}};
  if(path==='/authorized_payments/21')return f.invoice;
  if(path==='/v1/payments/22')return f.payment;
  throw Error('unexpected path');
 },activate:async ({proof})=>{writes++;assert.equal(proof.payment_id,'22');return {ok:true,code:'activated'};}};
 assert.equal((await processRealPayment(args)).code,'activated');
 f.event.live_mode=false;assert.equal((await processRealPayment(args)).ok,false);assert.equal(writes,1);
});

test('mismatch diagnostics contain only failing field names and retain strict rejection',async()=>{const {verifyCommercialSubscription}=await import('./mercadopago-commercial-core.mjs');const f=fixture();f.subscription.payer_email='other@example.invalid';f.subscription.application_id='wrong';const out=verifyCommercialSubscription(f.intent,f.subscription);assert.equal(out.ok,false);assert.deepEqual(out.failed_checks,['application','payer_email']);assert.equal(JSON.stringify(out).includes(f.intent.payer_email),false);});

test('existing pending subscription with empty provider email recovers without creating another',async()=>{
 const f=fixture();const intent={...f.intent,stage:'claimed',provider_subscription_id:null,payer_id:null};
 const pending={...f.subscription,status:'pending',payer_email:'',init_point:'https://www.mercadopago.com.ar/checkout/v1/subscription/test'};
 let writes=0;
 const args={intent,claim:async()=>({code:'recover_only'}),create:async()=>{throw Error('must not POST');},recover:async()=>({complete:true,results:[pending]}),read:async()=>pending,link:async()=>{writes++;return {ok:true};}};
 assert.equal((await prepareCommercialCheckout(args)).code,'checkout_ready');
 assert.equal(writes,1);
 for(const patch of [{payer_email:'other@example.invalid'},{application_id:'wrong'},{id:'different'},{collector_id:'wrong'},{auto_recurring:{...pending.auto_recurring,transaction_amount:999}}]){
  args.read=async()=>({...pending,...patch});assert.equal((await prepareCommercialCheckout(args)).code,'subscription_mismatch');
 }
 assert.equal(writes,1);
});
test('empty subscription email is never sufficient for activation',()=>{
 const f=fixture();f.subscription.payer_email='';delete f.buyer.email;
 assert.equal(verifyCommercialPayment(f).code,'payer_email_unverified');
 f.buyer.email=f.intent.payer_email;assert.equal(verifyCommercialPayment(f).ok,true);
 f.subscription.payer_email='other@example.invalid';assert.equal(verifyCommercialPayment(f).ok,false);
});


test('buyer profile without tags still requires matching identity and a live payment',()=>{
 const f=fixture();
 delete f.buyer.tags;
 assert.equal(verifyCommercialPayment(f).ok,true);
 assert.equal(verifyCommercialPayment({...f,payment:{...f.payment,live_mode:false}}).ok,false);
 assert.equal(verifyCommercialPayment({...f,buyer:{...f.buyer,id:SELLER}}).ok,false);
});
