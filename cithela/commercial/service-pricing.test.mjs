import test from "node:test";
import assert from "node:assert/strict";
import {priceService} from "./service-pricing.mjs";
const service={tenantId:"tenant-a",id:"service-a",version:3,currency:"ARS",baseMinor:2500000,active:true};
const rule={id:"rule-a",version:2,tenantId:"tenant-a",serviceId:"service-a",currency:"ARS",kind:"promotion",mode:"percent_discount",value:1500,startsAt:1000,endsAt:2000,active:true};
const price=(overrides={},changes={})=>priceService({service,condition:{...rule,...overrides},eligibleConditionIds:["rule-a"],now:1500,...changes});
test("base price without commercial condition",()=>{
 const r=priceService({service,now:1500});
 assert.equal(r.totalMinor,2500000);assert.equal(r.condition,null);assert.equal(r.discountMinor,0);
});
test("promotion applies exact minor-unit percent discount",()=>{
 const r=price();assert.equal(r.totalMinor,2125000);assert.equal(r.discountMinor,375000);
 assert.equal(r.serviceVersion,3);assert.equal(r.condition.version,2);
 assert.ok(Object.isFrozen(r)&&Object.isFrozen(r.condition));
});
test("agreement and membership support fixed price and fixed discount",()=>{
 assert.equal(price({kind:"agreement",mode:"fixed_price",value:2000000}).totalMinor,2000000);
 assert.equal(price({kind:"membership",mode:"fixed_discount",value:500000}).totalMinor,2000000);
});
test("coupon requires resolved eligibility, not the mere existence of a code",()=>{
 assert.throws(()=>price({kind:"coupon"},{eligibleConditionIds:[]}),/not_eligible/);
 assert.equal(price({kind:"coupon"}).totalMinor,2125000);
});
test("condition start inclusive, end exclusive; no inactive or premature rule",()=>{
 assert.equal(price({}, {now:1000}).totalMinor,2125000);
 for(const now of [999,2000,2001])assert.throws(()=>price({},{now}),/condition_unavailable/);
 assert.throws(()=>price({active:false}),/condition_unavailable/);
 assert.equal(price({endsAt:null},{now:5000}).totalMinor,2125000);
});
test("cross tenant, service, currency and health rules cannot be applied",()=>{
 for(const change of [{tenantId:"tenant-b"},{serviceId:"service-b"},{currency:"USD"},{kind:"obra_social"}])
  assert.throws(()=>price(change),/invalid_condition/);
});
test("discounts cannot exceed base or be negative",()=>{
 assert.throws(()=>price({value:10001}),/invalid_percentage/);
 assert.throws(()=>price({mode:"fixed_discount",value:2500001}),/discount_exceeds_base/);
 assert.throws(()=>price({mode:"fixed_price",value:2500001}),/invalid_price/);
 assert.throws(()=>price({value:-1}),/invalid_condition/);
 assert.equal(price({value:10000}).totalMinor,0);
});
test("rounding and maximum money amount are exact",()=>{
 assert.equal(price({value:5000},{service:{...service,baseMinor:101}}).totalMinor,50);
 assert.equal(price({value:10000},{service:{...service,baseMinor:100000000000}}).totalMinor,0);
});
test("a single explicit condition, no stacking or automatic best discount",()=>{
 assert.throws(()=>priceService({service,condition:[rule,rule],eligibleConditionIds:["rule-a"],now:1500}),/invalid_condition/);
 assert.equal(priceService({service,eligibleConditionIds:["rule-a"],now:1500}).totalMinor,2500000);
});
test("invalid service version, unavailable base or missing trusted timestamp rejected",()=>{
 for(const s of [{...service,version:0},{...service,active:false},{...service,baseMinor:1.5},{...service,currency:"XXX"}])
  assert.throws(()=>priceService({service:s,now:1500}),/invalid_service/);
 assert.throws(()=>priceService({service}),/invalid_clock/);
});
