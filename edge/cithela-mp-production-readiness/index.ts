import {createClient} from "npm:@supabase/supabase-js@2.117.2";
import {checkProductionReadiness} from "../../payments/mercadopago-production-readiness.mjs";
import {commercialSubscriptionChecks} from "../../payments/mercadopago-commercial-core.mjs";
const origin="https://spuklab.github.io";
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info","Access-Control-Allow-Methods":"POST,OPTIONS","Cache-Control":"no-store","Vary":"Origin"};
const reply=(status:number,data:object)=>Response.json(data,{status,headers});
const fail=(status:number,code:string)=>reply(status,{ok:false,code,checkoutEnabled:false,chargeCreated:false});
const env=(name:string)=>Deno.env.get(name)?.trim()||"";
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST")return fail(405,"method_not_allowed");
 if(req.headers.get("origin")!==origin)return fail(403,"origin_not_allowed");
 const jwt=/^Bearer\s+(\S+)$/i.exec(req.headers.get("authorization")||"")?.[1];
 if(!jwt)return fail(401,"unauthenticated");
 try{
  const raw=await req.text();if(raw.length>128)return fail(400,"invalid_request");
  const body=JSON.parse(raw);if(!body||Object.keys(body).join(",")!=="action"||body.action!=="check")return fail(400,"invalid_request");
  const keys=JSON.parse(env("SUPABASE_SECRET_KEYS")||"{}");
  const secret=keys.default||env("SUPABASE_SERVICE_ROLE_KEY");if(!secret)return fail(503,"server_unavailable");
  const db=createClient(env("SUPABASE_URL"),secret,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:{user},error}=await db.auth.getUser(jwt);
  if(error||!user?.email_confirmed_at||user.email?.toLowerCase()!=="dentrix.8m@gmail.com")return fail(403,"internal_owner_only");
  const {data:snapshot,error:ownerError}=await db.rpc("cithela_mp_test_subscription_snapshot",{p_tenant_id:"50b3e3eb-77a5-413d-af3b-9aa5b56e833e",p_owner_user_id:user.id});
  if(ownerError||snapshot?.ok!==true||!["snapshot","no_subscription"].includes(snapshot.code))return fail(403,"not_tenant_owner");
  const config={token:env("CITHELA_MP_PROD_ACCESS_TOKEN"),secret:env("CITHELA_MP_PROD_WEBHOOK_SECRET"),merchant:env("CITHELA_MP_PROD_MERCHANT_USER_ID"),testToken:env("CITHELA_MP_TEST_ACCESS_TOKEN"),testSecret:env("CITHELA_MP_WEBHOOK_SECRET")};
  const result=await checkProductionReadiness(config,async()=>{
   const res=await fetch("https://api.mercadopago.com/users/me",{method:"GET",headers:{Authorization:"Bearer "+config.token,Accept:"application/json"},signal:AbortSignal.timeout(8000),redirect:"error"});
   if(!res.ok)throw Error("provider_unavailable");return await res.json();
  });
  let recovery:Record<string,unknown>={code:"not_checked"};
  if(result.configurationReady){
   try{
    const {data:snap,error}=await db.rpc("cithela_mp_real_recovery_diagnostic",{p_operator_id:user.id});
    if(error||!snap?.ok)recovery={code:"no_available_diagnostic"};
    else{
     const i=snap.intent;
     const get=async(path:string)=>{const res=await fetch("https://api.mercadopago.com"+path,{headers:{Authorization:"Bearer "+config.token,Accept:"application/json"},signal:AbortSignal.timeout(8000),redirect:"error"});if(!res.ok)throw Error("provider_read_"+res.status);return res.json();};
     const matches:any[]=[];let complete=false;let total:number|null=null;let count=0;
     for(let offset=0;offset<1000;offset+=100){
      const page=await get("/preapproval/search?"+new URLSearchParams({payer_email:i.payer_email,limit:"100",offset:String(offset)}));
      if(!Array.isArray(page?.results)||!Number.isSafeInteger(page?.paging?.total)||page.paging.total<0)break;
      if(total===null)total=page.paging.total;if(total!==page.paging.total)break;
      count+=page.results.length;matches.push(...page.results.filter((x:any)=>x.external_reference===i.external_reference));
      if(count>=Number(total)){complete=count===total;break;}if(page.results.length!==100)break;
     }
     if(!complete||matches.length!==1||typeof matches[0].id!=="string"||!/^[A-Za-z0-9_-]{1,100}$/.test(matches[0].id))recovery={code:"recovery_not_unique",complete,matches:matches.length};
     else{
      const sub=await get("/preapproval/"+encodeURIComponent(matches[0].id));
      const checks=commercialSubscriptionChecks(i,sub);
      recovery={code:"subscription_inspected",checks,status:["pending","authorized","paused","cancelled","canceled"].includes(sub.status)?sub.status:"unknown",payer_email_shape:sub.payer_email==null?"absent":sub.payer_email===""?"empty":typeof sub.payer_email==="string"&&sub.payer_email.includes("*")?"masked":"present",matched_id:sub.id===matches[0].id};
     }
    }
   }catch(e){recovery={code:e instanceof Error&&/^provider_read_\d{3}$/.test(e.message)?e.message:"diagnostic_unavailable"};}
  }
  return reply(200,{...result,recovery});
 }catch{return fail(503,"readiness_unavailable");}
});
