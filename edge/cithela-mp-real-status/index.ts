import {createClient} from "npm:@supabase/supabase-js@2.117.2";
import {reconcileRealPayment} from "../shared/cithela-mp-real-reconcile.ts";
const origin="https://spuklab.github.io";
const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info","Access-Control-Allow-Methods":"POST,OPTIONS","Cache-Control":"no-store","Vary":"Origin"};
const reply=(status:number,data:object)=>Response.json(data,{status,headers});
const env=(name:string)=>Deno.env.get(name)?.trim()||"";
Deno.serve(async(req:Request)=>{
 if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(req.method!=="POST"||req.headers.get("origin")!==origin)return reply(403,{ok:false,code:"not_allowed"});
 const jwt=/^Bearer\s+(\S+)$/i.exec(req.headers.get("authorization")||"")?.[1];
 if(!jwt)return reply(401,{ok:false,code:"unauthenticated"});
 try{
  const raw=await req.text();if(raw.length>128)return reply(400,{ok:false,code:"invalid_request"});
  const body=JSON.parse(raw);if(!body||Object.keys(body).join(",")!=="action"||!["status","reconcile"].includes(body.action))return reply(400,{ok:false,code:"invalid_request"});
  const keys=JSON.parse(env("SUPABASE_SECRET_KEYS")||"{}");const db=createClient(env("SUPABASE_URL"),keys.default||env("SUPABASE_SERVICE_ROLE_KEY"),{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:{user},error}=await db.auth.getUser(jwt);if(error||!user?.email_confirmed_at)return reply(401,{ok:false,code:"verified_owner_required"});
  const status=async()=>{const {data,error}=await db.rpc("cithela_mp_real_pilot_status",{p_owner_user_id:user.id});if(error)throw Error("storage_unavailable");return data;};
  let state=await status();if(!state?.ok)return reply(403,{ok:false,code:"pilot_not_authorized"});
  const enabled=env("CITHELA_MP_REAL_PILOT_ENABLED")==="true";
  if(body.action==="reconcile"&&state.stage==="linked"&&enabled){
    const result=await reconcileRealPayment(db);state=await status();
    return reply(200,{...state,checkout_enabled:enabled&&state.enabled&&!state.paid,reconcile_code:result?.code||"pending"});
  }
  return reply(200,{...state,checkout_enabled:enabled&&state.enabled&&!state.paid});
 }catch{return reply(503,{ok:false,code:"status_unavailable"});}
});
