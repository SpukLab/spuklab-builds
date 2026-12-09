// Pure pricing policy candidate. No DB access, authorization, redemption or billing.
// Inputs must be resolved by an authorized server; never accept browser-supplied eligibility or price.
const MAX_MINOR=100_000_000_000;
const CURRENCIES=new Set(["ARS","USD"]);
const KINDS=new Set(["promotion","agreement","membership","coupon"]);
const MODES=new Set(["fixed_price","fixed_discount","percent_discount"]);
const validId=v=>typeof v==="string"&&v.length>0&&v.length<=128;
const minor=v=>Number.isSafeInteger(v)&&v>=0&&v<=MAX_MINOR;
const instant=v=>Number.isSafeInteger(v)&&v>=0;
function requireValue(ok,code){if(!ok)throw new RangeError(code);}
export function priceService({service,condition=null,eligibleConditionIds=[],now}){
  requireValue(service&&validId(service.tenantId)&&validId(service.id)&&
    Number.isSafeInteger(service.version)&&service.version>0&&
    CURRENCIES.has(service.currency)&&minor(service.baseMinor)&&service.active===true,"invalid_service");
  requireValue(instant(now),"invalid_clock");
  const base=service.baseMinor;
  let total=base,applied=null;
  if(condition!==null){
    const c=condition;
    requireValue(c&&validId(c.id)&&Number.isSafeInteger(c.version)&&c.version>0&&
      KINDS.has(c.kind)&&MODES.has(c.mode)&&minor(c.value)&&
      c.tenantId===service.tenantId&&c.serviceId===service.id&&
      c.currency===service.currency,"invalid_condition");
    requireValue(c.active===true&&instant(c.startsAt)&&
      (c.endsAt===null||instant(c.endsAt)&&c.endsAt>c.startsAt)&&
      now>=c.startsAt&&(c.endsAt===null||now<c.endsAt),"condition_unavailable");
    // All conditions require eligibility from trusted context, even public promotions.
    requireValue(Array.isArray(eligibleConditionIds)&&eligibleConditionIds.includes(c.id),"not_eligible");
    if(c.mode==="fixed_price"){
      requireValue(c.value<=base,"invalid_price");
      total=c.value;
    }else if(c.mode==="fixed_discount"){
      requireValue(c.value<=base,"discount_exceeds_base");
      total=base-c.value;
    }else{
      requireValue(c.value<=10000,"invalid_percentage");
      // Basis points; exact integer arithmetic, round discount half up in minor units.
      const discount=Number((BigInt(base)*BigInt(c.value)+5000n)/10000n);
      total=base-discount;
    }
    applied=Object.freeze({id:c.id,version:c.version,kind:c.kind,mode:c.mode,value:c.value});
  }
  return Object.freeze({
    tenantId:service.tenantId,serviceId:service.id,serviceVersion:service.version,
    currency:service.currency,baseMinor:base,discountMinor:base-total,totalMinor:total,
    evaluatedAt:now,condition:applied
  });
}
