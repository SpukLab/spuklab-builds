import {startCalendarAuthorization,hashCalendarState,exchangeCalendarCode,createPrivateCalendar} from './google-calendar-oauth.mjs';
import {processCalendarJob,revokeCalendarAccess} from './google-calendar-worker.mjs';
const ORIGIN='https://spuklab.github.io',UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const headers={'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Access-Control-Allow-Methods':'POST,OPTIONS','Cache-Control':'no-store','Vary':'Origin'};
const send=(status,code,extra={})=>Response.json({ok:status===200,code,...extra},{status,headers});
export async function handleCalendarConnection(req,deps){
 if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
 if(req.method!=='POST'||req.headers.get('origin')!==ORIGIN)return send(403,'origin_denied');
 // Hard off unless explicitly enabled for an approved pilot. Connection
 // creates a private calendar only; no appointment export yet.
 if(deps.enabled!==true||!UUID.test(deps.allowedActor||'')||!UUID.test(deps.allowedTenant||'')||!UUID.test(deps.allowedResource||''))return send(503,'calendar_pilot_unavailable');
 try{
  const jwt=/^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization')||'')?.[1];
  if(!jwt)return send(401,'unauthenticated');
  const actor=await deps.user(jwt);
  if(!actor?.emailConfirmed||actor.id!==deps.allowedActor)return send(403,'pilot_owner_required');
  const raw=await req.text();if(raw.length>4096)return send(413,'request_too_large');
  let p;try{p=JSON.parse(raw)}catch{return send(400,'invalid_request')}
  if(!p||typeof p!=='object'||Array.isArray(p))return send(400,'invalid_request');
  const shapes={status:'action',start:'action,confirmed,resourceId,tenantId',complete:'action,code,state',enable_sync:'action,confirmed,resourceId,tenantId',sync_once:'action,resourceId,tenantId',disconnect:'action,confirmed,resourceId,tenantId'};
  if(!Object.hasOwn(shapes,p.action)||Object.keys(p).sort().join(',')!==shapes[p.action])return send(400,'invalid_request');
  if(p.action==='status'){
   const r=await deps.rpc('cithela_calendar_status',{p_actor:actor.id});
   if(!r?.ok||!Array.isArray(r.resources))return send(503,'status_unavailable');
   return send(200,'calendar_status',{resources:r.resources.filter(x=>x.tenantId===deps.allowedTenant&&x.resourceId===deps.allowedResource).map(x=>({tenantId:x.tenantId,resourceId:x.resourceId,tenantName:x.tenantName,resourceName:x.resourceName,state:x.state,lastSyncedAt:x.lastSyncedAt,syncEnabled:x.syncEnabled===true})),syncEnabled:deps.syncEnabled===true});
  }
  if(p.action==='disconnect'){
   if(p.confirmed!==true||p.tenantId!==deps.allowedTenant||p.resourceId!==deps.allowedResource)return send(400,'consent_required');
   const ctx=await deps.rpc('cithela_calendar_disconnect_prepare',{p_actor:actor.id,p_tenant:p.tenantId,p_resource:p.resourceId});
   if(!ctx?.ok)return send(409,ctx?.code==='worker_draining'?'sync_draining':'disconnect_requires_review');
   if(ctx.code==='already_disconnected')return send(200,'calendar_disconnected');
   if(ctx.actorId!==actor.id||ctx.tenantId!==p.tenantId||ctx.resourceId!==p.resourceId)return send(409,'disconnect_requires_review');
   const revoked=await revokeCalendarAccess({context:ctx,encryptionKey:deps.encryptionKey,sealedRefreshToken:ctx.sealedRefreshToken,request:deps.request});
   if(!revoked.ok)return send(409,'disconnect_requires_review');
   const done=await deps.rpc('cithela_calendar_disconnect_finish',{p_actor:actor.id,p_connection:ctx.connectionId,p_token:ctx.sealedRefreshToken});
   return done===true?send(200,'calendar_disconnected'):send(409,'disconnect_requires_review');
  }
  if(p.action==='enable_sync'||p.action==='sync_once'){
   // Separate opt-in and exact pilot scope. Never accept an appointment or
   // a token from the browser, only select the authorized queue.
   if(deps.syncEnabled!==true||!UUID.test(deps.allowedTenant||'')||!UUID.test(deps.allowedResource||'')||
      p.tenantId!==deps.allowedTenant||p.resourceId!==deps.allowedResource)return send(403,'sync_pilot_unavailable');
   const scope={p_actor:actor.id,p_tenant:p.tenantId,p_resource:p.resourceId};
   if(p.action==='enable_sync'){
    if(p.confirmed!==true)return send(400,'consent_required');
    const r=await deps.rpc('cithela_calendar_sync_enable',scope);
    return r?.ok?send(200,'sync_enabled',{syncEnabled:true}):send(409,'connection_unavailable');
   }
   const claim=await deps.rpc('cithela_calendar_claim_job',scope);
   if(!claim?.ok)return send(409,claim?.code==='busy'?'sync_busy':'sync_unavailable');
   if(claim.code==='empty')return send(200,'queue_empty');
   const job=claim.job;
   if(!job||job.connection?.actorId!==actor.id||job.connection?.tenantId!==p.tenantId||job.connection?.resourceId!==p.resourceId)return send(503,'sync_unavailable');
   const args=x=>({p_actor:actor.id,p_connection:x.connectionId,p_appointment:x.appointmentId,p_lease:x.leaseId,p_generation:x.generation});
   const result=await processCalendarJob({job,settings:deps.settings,encryptionKey:deps.encryptionKey,request:deps.request,
    confirmLease:async x=>await deps.rpc('cithela_calendar_confirm_job',{...args(x),p_rotated:x.rotated})===true,
    finish:async x=>await deps.rpc('cithela_calendar_finish_job',{...args(x),p_ok:x.result.ok,p_retry:x.result.retryable===true,p_code:x.result.code})===true});
   return result.ok?send(200,'appointment_synchronized'):send(409,'sync_requires_review');
  }
  if(p.action==='start'){
   if(p.confirmed!==true||p.tenantId!==deps.allowedTenant||p.resourceId!==deps.allowedResource)return send(400,'consent_required');
   const ctx={actorId:actor.id,tenantId:p.tenantId,resourceId:p.resourceId,connectionId:crypto.randomUUID()};
   let a,r;
   try{a=await startCalendarAuthorization({settings:deps.settings,context:ctx,encryptionKey:deps.encryptionKey})}
   catch(e){
    const code=e?.message==='oauth_not_configured'?'oauth_credentials_invalid':
      ['invalid_ciphertext','invalid_encryption_key'].includes(e?.message)?'encryption_key_invalid':'authorization_crypto_failed';
    console.warn('[cithela-calendar] '+code);
    return send(503,code);
   }
   try{r=await deps.rpc('cithela_calendar_begin',{p_actor:actor.id,p_tenant:ctx.tenantId,p_resource:ctx.resourceId,p_connection:ctx.connectionId,p_hash:a.stateHash,p_verifier:a.sealedVerifier})}
   catch{console.warn('[cithela-calendar] authorization_storage_failed');return send(503,'authorization_storage_failed')}
   return r?.ok?send(200,'authorization_started',{authorizationUrl:a.authorizationUrl}):send(409,r?.code==='owner_required'?'owner_required':'connection_unavailable');
  }
  if(typeof p.state!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(p.state)||typeof p.code!=='string'||!p.code||p.code.length>2048)return send(400,'invalid_callback');
  const ctx=await deps.rpc('cithela_calendar_consume',{p_actor:actor.id,p_hash:await hashCalendarState(p.state)});
  if(!ctx?.ok||ctx.actorId!==actor.id||ctx.tenantId!==deps.allowedTenant||ctx.resourceId!==deps.allowedResource)return send(409,'invalid_or_expired_state');
  const provision=(phase,token=null,calendar=null)=>deps.rpc('cithela_calendar_provision',{p_actor:actor.id,p_connection:ctx.connectionId,p_token:token,p_calendar:calendar,p_phase:phase});
  const review=async()=>{try{await provision('review')}catch{}return send(409,'connection_requires_review')};
  const tokens=await exchangeCalendarCode({settings:deps.settings,context:ctx,encryptionKey:deps.encryptionKey,sealedVerifier:ctx.sealedVerifier,code:p.code,request:deps.request});
  if(!tokens.ok)return review();
  if(!(await provision('token',tokens.sealedRefreshToken))?.ok)return review();
  const calendar=await createPrivateCalendar({accessToken:tokens.accessToken,request:deps.request});
  if(!calendar.ok)return review();
  if(!(await provision('calendar',null,calendar.calendarId))?.ok)return review();
  return send(200,'calendar_connected',{syncEnabled:false});
 }catch{return send(503,'calendar_unavailable')}
}
