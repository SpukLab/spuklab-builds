import {createClient} from "npm:@supabase/supabase-js@2.117.2";
import {prepareCommercialCheckout,SELLER} from "../../payments/mercadopago-commercial-core.mjs";
import {inspectProductionConfig,inspectProductionSeller} from "../../payments/mercadopago-production-readiness.mjs";
const origin="https://spuklab.github.io";
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info","Access-Control-Allow-Methods":"POST,OPTIONS","Cache-Control":"no-store","Vary":"Origin"};
const reply=(status:number,data:object)=>Response.json(data,{status,headers});
const fail=(status:number,code:string)=>reply(status,{ok:false,code});
const env=(name:string)=>Deno.env.get(name)?.trim()||"";
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return fail(405,"method_not_allowed");
 if(req.headers.get("origin")!==origin)return fail(403,"origin_not_allowed");
 // This flag remains absent/false until a separately authorized live pilot.
 if(env("CITHELA_MP_REAL_PILOT_ENABLED")!=="true")return fail(503,"checkout_disabled");
 const jwt=/^Bearer\s+(\S+)$/i.exec(req.headers.get("authorization")||"")?.[1];
 if(!jwt)return fail(401,"unauthenticated");
 try{
  const raw=await req.text();if(raw.length>512)return fail(413,"request_too_large");
  const body=JSON.parse(raw);
  if(!body||Object.keys(body).sort().join(",")!=="amountMinor,consent,tenantId,termsVersion"||body.consent!==true||!uuid.test(body.tenantId)||!Number.isSafeInteger(body.amountMinor)||body.amountMinor<=0||typeof body.termsVersion!=="string"||body.termsVersion.length>120)return fail(400,"explicit_consent_required");
  const keys=JSON.parse(env("SUPABASE_SECRET_KEYS")||"{}");
  const db=createClient(env("SUPABASE_URL"),keys.default||env("SUPABASE_SERVICE_ROLE_KEY"),{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:{user},error}=await db.auth.getUser(jwt);
  if(error||!user?.email_confirmed_at||!user.email)return fail(401,"verified_owner_required");
  const token=env("CITHELA_MP_PROD_ACCESS_TOKEN"),secret=env("CITHELA_MP_PROD_WEBHOOK_SECRET"),merchant=env("CITHELA_MP_PROD_MERCHANT_USER_ID");
  const fields=inspectProductionConfig({token,secret,merchant,testToken:env("CITHELA_MP_TEST_ACCESS_TOKEN"),testSecret:env("CITHELA_MP_WEBHOOK_SECRET")});
  if(merchant!==SELLER||!fields.tokenConfigured||!fields.secretConfigured||!fields.merchantConfigured)return fail(503,"commercial_config_missing");
  async function get(path:string,body?:object){
   const res=await fetch("https://api.mercadopago.com"+path,{method:body?"POST":"GET",headers:{Authorization:"Bearer "+token,Accept:"application/json","Content-Type":"application/json"},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(10000),redirect:"error"});
   if(!res.ok){console.info("cithela_real_checkout_provider",body?"create":path.startsWith("/preapproval/search?")?"search":"read",res.status);throw Error("provider_unavailable");}return await res.json();
  }
  async function rpc(name:string,args:Record<string,unknown>){
   const {data,error}=await db.rpc(name,args);if(error)throw Error("storage_unavailable");return data;
  }
  if(!inspectProductionSeller(await get("/users/me"),SELLER))return fail(403,"seller_not_verified");
  const intent=await rpc("cithela_mp_real_prepare",{p_tenant_id:body.tenantId,p_owner_user_id:user.id,p_amount_minor:body.amountMinor,p_terms_version:body.termsVersion});
  if(!intent?.ok||intent.payer_email!==user.email.toLowerCase())return fail(403,"pilot_not_authorized");
  const result=await prepareCommercialCheckout({
   intent,
   claim:()=>rpc("cithela_mp_real_claim",{p_intent_id:intent.intent_id,p_owner_user_id:user.id}),
   create:(data:object)=>get("/preapproval",data),
   read:(id:string)=>get("/preapproval/"+encodeURIComponent(id)),
   async recover(reference:string,payer:string){
    const results:any[]=[];let total:number|null=null;
    for(let offset=0;offset<1000;offset+=100){
     const page=await get("/preapproval/search?"+new URLSearchParams({payer_email:payer,limit:"100",offset:String(offset)}));
     if(!Array.isArray(page?.results)||!Number.isSafeInteger(page?.paging?.total)||page.paging.total<0)return {complete:false,results:[]};
     const n=Number(page.paging.total);if(total===null)total=n;if(total!==n)return {complete:false,results:[]};
     results.push(...page.results);
     if(results.length>=n){const matches=results.filter(s=>s.external_reference===reference);console.info("cithela_real_checkout_recovery",JSON.stringify({complete:results.length===n,matches:matches.length}));return {complete:results.length===n,results:matches};}
     if(page.results.length!==100)return {complete:false,results:[]};
    }
    return {complete:false,results:[]};
   },
   link:(_intent:unknown,proof:{subscription_id:string;payer_id:string|null})=>rpc("cithela_mp_real_link",{p_intent_id:intent.intent_id,p_owner_user_id:user.id,p_subscription_id:proof.subscription_id,p_payer_id:proof.payer_id})
  });
  console.info("cithela_real_checkout_result","code" in result?result.code:"unknown","failed_checks" in result?JSON.stringify(result.failed_checks):"[]");return reply(result.ok?200:409,result);
 }catch(error){console.info("cithela_real_checkout_failed",error instanceof Error&&["provider_unavailable","storage_unavailable"].includes(error.message)?error.message:"unexpected");return fail(503,"checkout_unavailable");}
});
