import {CALENDAR_SCOPE} from './google-calendar-projection.mjs';
import {openCalendarSecret,sealCalendarSecret} from './google-calendar-oauth.mjs';
import {synchronizeAppointment} from './google-calendar-transport.mjs';
const TOKEN='https://oauth2.googleapis.com/token',REVOKE='https://oauth2.googleapis.com/revoke';
const fail=(code,retryable=false)=>({ok:false,code,retryable});
// Trusted worker only. Dependencies are server-held; never accept browser tokens.
export async function refreshCalendarAccess({settings,context,encryptionKey,sealedRefreshToken,request}={}){
 try{
  const refresh=await openCalendarSecret(sealedRefreshToken,encryptionKey,context,'refresh');
  const r=await request(TOKEN,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:settings.clientId,client_secret:settings.clientSecret,grant_type:'refresh_token',refresh_token:refresh}).toString()});
  if(!r.ok){if(r.status===400){const e=await r.json().catch(()=>null);if(e?.error==='invalid_grant')return fail('authorization_expired')}return fail('token_refresh_failed',r.status===429||r.status>=500)}
  const t=await r.json();
  if(typeof t.access_token!=='string'||!t.access_token||t.token_type?.toLowerCase()!=='bearer'||(t.scope!==undefined&&t.scope.trim()!==CALENDAR_SCOPE))return fail('calendar_scope_review');
  const rotated=typeof t.refresh_token==='string'&&t.refresh_token&&t.refresh_token!==refresh?await sealCalendarSecret(t.refresh_token,encryptionKey,context,'refresh'):null;
  return {ok:true,accessToken:t.access_token,rotated};
 }catch{return fail('token_refresh_unavailable',true)}
}
export async function revokeCalendarAccess({context,encryptionKey,sealedRefreshToken,request}={}){
 try{
  const refresh=await openCalendarSecret(sealedRefreshToken,encryptionKey,context,'refresh');
  const r=await request(REVOKE,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token:refresh}).toString()});
  return r.ok?{ok:true,code:'revoked'}:fail('revocation_requires_review',r.status===429||r.status>=500);
 }catch{return fail('revocation_unavailable',true)}
}
// Lease supplied by privileged RPC; callback validates lease and stores rotated
// refresh token atomically before the worker touches Calendar. A stale job
// cannot acknowledge a newer generation. No credentials leave this function.
export async function processCalendarJob({job,settings,encryptionKey,request,confirmLease,finish}={}){
 if(!job?.connection||!job.appointment||!job.leaseId||!Number.isSafeInteger(job.generation)||typeof confirmLease!=='function'||typeof finish!=='function')return fail('invalid_job');
 const {connection:c,appointment:a,leaseId,generation}=job;
 const ctx={actorId:c.actorId,tenantId:c.tenantId,resourceId:c.resourceId,connectionId:c.id};
 const identity={connectionId:c.id,appointmentId:a.id,leaseId,generation};
 let result;
 try{
  const token=await refreshCalendarAccess({settings,context:ctx,encryptionKey,sealedRefreshToken:c.sealedRefreshToken,request});
  if(!token.ok)result=token;
  else{
   if(!await confirmLease({...identity,rotated:token.rotated}))return fail('lease_changed',true);
   const prefix='https://www.googleapis.com/calendar/v3/calendars/'+encodeURIComponent(c.calendarId)+'/events';
   const authed=async(url,options)=>{
    if(!(url===prefix+'?sendUpdates=none'||url.startsWith(prefix+'/')))throw Error('invalid_calendar_endpoint');
    // Check just before each provider request; cannot finish a revoked/stale lease.
    if(!await confirmLease({...identity,rotated:null}))throw Error('lease_changed');
    const headers={...options.headers,Authorization:'Bearer '+token.accessToken};
    const init={...options,headers};
    if(options.body!==undefined){headers['Content-Type']='application/json';init.body=JSON.stringify(options.body)}
    return request(url,init);
   };
   result=await synchronizeAppointment({connection:c,appointment:a,request:authed});
  }
 }catch{result=fail('worker_unavailable',true)}
 try{if(!await finish({...identity,result}))return fail('lease_changed',true)}
 catch{return fail('acknowledgement_unavailable',true)}
 return result;
}
