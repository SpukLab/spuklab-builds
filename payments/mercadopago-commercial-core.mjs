// Production core. Deliberately independent of the fictitious-account adapters.
export const SELLER='530436523', APP='1991128674423369';
const id=x=>typeof x==='number'&&Number.isSafeInteger(x)&&x>0?String(x):typeof x==='string'&&/^\d{1,30}$/.test(x)?x:'';
const subId=x=>typeof x==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(x);
const email=x=>typeof x==='string'&&x.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x)?x.trim().toLowerCase():'';
const minor=x=>{const s=String(x??'');if(!/^\d{1,10}(\.\d{1,2})?$/.test(s))return null;const [a,b='']=s.split('.');return Number(a)*100+Number(b.padEnd(2,'0'));};
const fail=code=>({ok:false,code});
const url=x=>{try{const u=new URL(x);return u.protocol==='https:'&&!u.username&&!u.password&&['www.mercadopago.com.ar','mercadopago.com.ar','www.mercadopago.com','mercadopago.com'].includes(u.hostname)?u.href:null;}catch{return null;}};
const validIntent=i=>i?.mode==='production'&&i.collector_id===SELLER&&i.application_id===APP&&i.currency_id==='ARS'&&Number.isSafeInteger(i.amount_minor)&&i.amount_minor>0&&typeof i.external_reference==='string'&&/^cithela_prod_[a-f0-9]{32}$/.test(i.external_reference)&&!!email(i.payer_email)&&!email(i.payer_email).includes('@testuser.')&&Number.isFinite(Date.parse(i.consented_at));
export function buildCommercialPreapproval(intent){
 if(!validIntent(intent)||intent.stage!=='claimed')return fail('invalid_commercial_intent');
 return {ok:true,body:{reason:'CITHELA — suscripción mensual',external_reference:intent.external_reference,payer_email:email(intent.payer_email),auto_recurring:{frequency:1,frequency_type:'months',transaction_amount:intent.amount_minor/100,currency_id:'ARS'},back_url:'https://spuklab.github.io/spuklab-builds/cithela/contratacion-piloto.html',status:'pending'}};
}
// Field names only; never expose provider data or identities in diagnostics.
export function commercialSubscriptionChecks(intent,sub){
 return {
  intent:validIntent(intent),
  subscription_id:!!subId(sub?.id)&&(!intent?.provider_subscription_id||sub.id===intent.provider_subscription_id),
  application:String(sub?.application_id)===APP,
  seller:id(sub?.collector_id)===SELLER,
  reference:sub?.external_reference===intent?.external_reference,
  mode:sub?.live_mode!==false,
  amount:minor(sub?.auto_recurring?.transaction_amount)===intent?.amount_minor,
  currency:sub?.auto_recurring?.currency_id==='ARS',
  frequency:Number(sub?.auto_recurring?.frequency)===1&&sub?.auto_recurring?.frequency_type==='months',
  // The provider may return an empty string instead of an omitted email.
  // Neither is identity evidence; payment verification independently requires a match.
  payer_email:sub?.payer_email==null||sub.payer_email===''||email(sub.payer_email)===email(intent?.payer_email),
  payer_id:(!intent?.payer_id||id(sub?.payer_id)===id(intent.payer_id))&&(!id(sub?.payer_id)||id(sub.payer_id)!==SELLER)
 };
}
export function verifyCommercialSubscription(intent,sub){
 const failed_checks=Object.entries(commercialSubscriptionChecks(intent,sub)).filter(([,ok])=>!ok).map(([key])=>key);
 if(failed_checks.length)return {...fail('subscription_mismatch'),failed_checks};
 return {ok:true,subscription_id:sub.id,payer_id:id(sub.payer_id)||null,status:sub.status,checkout_url:sub.status==='pending'?url(sub.init_point):null};
}
export async function prepareCommercialCheckout({intent,claim,create,read,recover,link}){
 if(!validIntent(intent))return fail('invalid_commercial_intent');
 // Atomic DB claim is the only authority to issue one POST. Ambiguous results
 // must be recovered by exact external reference; never repeat creation.
 let candidate;
 if(intent.provider_subscription_id){candidate={id:intent.provider_subscription_id};}
 else{
  const c=await claim(intent);
  if(c?.code==='claimed'){
   const built=buildCommercialPreapproval({...intent,stage:'claimed'});
   if(!built.ok)return built;
   try{candidate=await create(built.body);}catch{return fail('provider_outcome_pending');}
  }else if(c?.code==='recover_only'){
   const result=await recover(intent.external_reference,intent.payer_email);
   const matches=result?.complete===true&&Array.isArray(result.results)?result.results.filter(s=>s.external_reference===intent.external_reference):[];
   if(matches.length!==1)return fail('provider_outcome_pending');
   candidate=matches[0];
  }else return fail('claim_unavailable');
 }
 if(!subId(candidate?.id))return fail('provider_outcome_pending');
 const detail=await read(candidate.id);
 if(detail?.id!==candidate.id)return fail('subscription_mismatch');
 const proof=verifyCommercialSubscription(intent,detail);
 if(!proof.ok)return proof;
 if(!['pending','authorized'].includes(proof.status))return fail('subscription_not_payable');
 if(proof.status==='pending'&&!proof.checkout_url)return fail('checkout_url_unavailable');
 const linked=await link(intent,proof);
 if(linked?.ok!==true)return fail('link_unavailable');
 return {ok:true,code:proof.status==='pending'?'checkout_ready':'already_authorized',checkout_url:proof.checkout_url};
}
export function verifyCommercialPayment({intent,subscription,invoice,payment,event,seller,buyer}){
 const check=verifyCommercialSubscription(intent,subscription);
 if(!check.ok||intent.stage!=='linked'||!intent.provider_subscription_id||!id(intent.payer_id)||check.payer_id!==id(intent.payer_id))return fail('subscription_mismatch');
 // Buyer profiles can omit tags. The signed event and payment must still be live.
 const buyerIsTest=Array.isArray(buyer?.tags)&&buyer.tags.includes('test_user');
 if(id(seller?.id)!==SELLER||seller.site_id!=='MLA'||!Array.isArray(seller.tags)||seller.tags.includes('test_user')||id(buyer?.id)!==id(intent.payer_id)||buyer.site_id!=='MLA'||buyerIsTest||id(buyer.id)===SELLER)return fail('account_mismatch');
 if(![subscription.payer_email,payment?.payer?.email,buyer?.email].some(v=>email(v)===email(intent.payer_email))||[subscription.payer_email,payment?.payer?.email,buyer?.email].some(v=>email(v)&&email(v)!==email(intent.payer_email)))return fail('payer_email_unverified');
 if(subscription.status!=='authorized')return fail('subscription_not_authorized');
 const paymentId=id(payment?.id),invoiceId=id(invoice?.id);
 if(!paymentId||!invoiceId||invoice.preapproval_id!==intent.provider_subscription_id||id(invoice.payment?.id)!==paymentId||invoice.payment?.status!=='approved'||invoice.currency_id!=='ARS'||minor(invoice.transaction_amount)!==intent.amount_minor)return fail('invoice_mismatch');
 if(payment.live_mode!==true||payment.status!=='approved'||payment.status_detail!=='accredited'||id(payment.collector_id)!==SELLER||id(payment.payer?.id)!==id(intent.payer_id)||payment.currency_id!=='ARS'||minor(payment.transaction_amount)!==intent.amount_minor||minor(payment.transaction_amount_refunded)!==0||payment.refunds?.length>0)return fail('payment_mismatch');
 const approved=Date.parse(payment.date_approved),debit=Date.parse(invoice.debit_date),consented=Date.parse(intent.consented_at),received=Date.parse(event?.received_at);
 if(!Number.isFinite(approved)||!Number.isFinite(debit)||approved<consented||debit<consented-86400000||approved>received+300000||debit>approved+86400000)return fail('date_mismatch');
 if(!event||event.live_mode!==true||event.merchant_user_id!==SELLER||!String(event.event_id||'').startsWith('commercial_')||!Number.isFinite(received)||received<consented||!((event.topic==='payment'&&event.resource_id===paymentId)||(event.topic==='subscription_authorized_payment'&&event.resource_id===invoiceId)))return fail('signed_event_required');
 const end=Date.parse(subscription.next_payment_date);
 if(!Number.isFinite(end)||end<=approved||end<=debit||end>debit+32*86400000)return fail('billing_period_unverified');
 return {ok:true,code:'verified_commercial_payment',payment_id:paymentId,invoice_id:invoiceId,approved_at:payment.date_approved,debit_at:invoice.debit_date,period_end:subscription.next_payment_date,amount_minor:intent.amount_minor,currency_id:'ARS'};
}
