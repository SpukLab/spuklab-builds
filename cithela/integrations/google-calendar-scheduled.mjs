import {processCalendarJob} from './google-calendar-worker.mjs';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const send=(status,code)=>Response.json({ok:status===200,code},{status,headers:{'Cache-Control':'no-store'}});
const safeSecret=s=>typeof s==='string'&&/^[A-Za-z0-9_-]{43}$/.test(s);
async function matches(a,b){
 if(!safeSecret(a)||!safeSecret(b))return false;
 const enc=new TextEncoder(),digest=s=>crypto.subtle.digest('SHA-256',enc.encode(s));
 const [x,y]=await Promise.all([digest(a),digest(b)]);const l=new Uint8Array(x),r=new Uint8Array(y);
 let diff=0;for(let i=0;i<l.length;i++)diff|=l[i]^r[i];return diff===0;
}
// Separate non-browser endpoint. All scope comes from server configuration.
// One existing queue lease at a time; no historical backfill or new connection.
export async function handleCalendarScheduled(req,deps){
 if(req.method!=='POST'||req.headers.has('origin'))return send(403,'request_denied');
 if(!await matches(req.headers.get('x-cithela-calendar-cron'),deps.secret))return send(403,'request_denied');
 if(deps.enabled!==true)return send(503,'scheduled_sync_disabled');
 const {actorId,tenantId,resourceId}=deps;
 if(![actorId,tenantId,resourceId].every(x=>typeof x==='string'&&UUID.test(x)))return send(503,'scheduled_scope_invalid');
 try{
  // Never permit request body to select another tenant, resource or operation.
  if((await req.text()).trim()!=='{}')return send(400,'invalid_request');
  const claim=await deps.rpc('cithela_calendar_claim_job',{p_actor:actorId,p_tenant:tenantId,p_resource:resourceId});
  if(claim?.ok&&claim.code==='empty')return send(200,'queue_empty');
  if(!claim?.ok)return send(claim?.code==='busy'?200:409,claim?.code==='busy'?'worker_busy':'sync_unavailable');
  const job=claim.job;
  if(claim.code!=='claimed'||!job||job.connection?.actorId!==actorId||job.connection?.tenantId!==tenantId||job.connection?.resourceId!==resourceId)return send(503,'invalid_job_scope');
  const args=x=>({p_actor:actorId,p_connection:x.connectionId,p_appointment:x.appointmentId,p_lease:x.leaseId,p_generation:x.generation});
  const result=await processCalendarJob({job,settings:deps.settings,encryptionKey:deps.encryptionKey,request:deps.request,
   confirmLease:async x=>await deps.rpc('cithela_calendar_confirm_job',{...args(x),p_rotated:x.rotated})===true,
   finish:async x=>await deps.rpc('cithela_calendar_finish_job',{...args(x),p_ok:x.result.ok,p_retry:x.result.retryable===true,p_code:x.result.code})===true});
  return result.ok?send(200,'appointment_synchronized'):send(409,'sync_requires_review');
 }catch{return send(503,'scheduled_sync_unavailable')}
}
