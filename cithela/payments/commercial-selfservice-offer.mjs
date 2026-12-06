// Server-side preflight only. Inputs must be loaded from verified Auth and the
// private database, never from the browser. This module does not authorize a
// checkout, create a subscription, or change an entitlement.
const reject=code=>({ok:false,code,checkout_enabled:false});
const eligible=new Set(['trialing','payment_pending','past_due']);
// Existing entitlement and price ledgers deliberately use different codes.
const pricePlan=code=>code==='cithela-monthly'||code==='cithela_monthly'?'cithela_monthly':null;
export function commercialOffer({actor,tenant,membership,entitlement,prices,intents,termsVersion,enabled=false}={}){
 if(!actor?.id||actor.emailVerified!==true)return reject('verified_owner_required');
 if(!tenant?.id||tenant.status!=='active'||membership?.role!=='owner'||
    membership.user_id!==actor.id||membership.tenant_id!==tenant.id||
    entitlement?.tenant_id!==tenant.id||entitlement.owner_user_id!==actor.id)return reject('forbidden');
 if(!Array.isArray(intents)||intents.some(i=>i.tenant_id!==tenant.id||i.owner_user_id!==actor.id))return reject('intent_scope_invalid');
 if(entitlement.provider_subscription_id||entitlement.has_provider_subscription===true||intents.some(i=>i.stage!=='abandoned'))return reject('existing_subscription_review');
 if(!eligible.has(entitlement.status)||!pricePlan(entitlement.plan_code))return reject('not_eligible');
 if(enabled!==true)return reject('commercial_launch_closed');
 if(!Array.isArray(prices))return reject('offer_unavailable');
 const selected=prices.filter(p=>p.plan_code===pricePlan(entitlement.plan_code)&&p.is_selected===true);
 if(selected.length!==1)return reject('offer_unavailable');
 const p=selected[0];
 if(p.is_published!==true||!p.price_id||p.currency_id!=='ARS'||p.interval_unit!=='month'||
    !Number.isSafeInteger(p.amount_minor)||p.amount_minor<=0||
    typeof termsVersion!=='string'||!termsVersion.trim())return reject('offer_unavailable');
 return {ok:true,code:'offer_preview',tenant_id:tenant.id,price_id:p.price_id,amount_minor:p.amount_minor,currency_id:p.currency_id,interval_unit:p.interval_unit,terms_version:termsVersion,checkout_enabled:false};
}
