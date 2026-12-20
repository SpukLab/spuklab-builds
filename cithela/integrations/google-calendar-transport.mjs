import {projectAppointment,CALENDAR_SCOPE} from './google-calendar-projection.mjs';
const BASE='https://www.googleapis.com/calendar/v3';
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail=(code,retryable=false)=>({ok:false,code,retryable});
function valid(c){
 return c?.state==='active'&&UUID.test(c.id||'')&&UUID.test(c.tenantId||'')&&UUID.test(c.resourceId||'')&&
 c.scope===CALENDAR_SCOPE&&c.appCreated===true&&typeof c.calendarId==='string'&&c.calendarId.length<=512&&
 /^[a-z0-9._%+-]+@group\.calendar\.google\.com$/i.test(c.calendarId);
}
function result(r){
 if(r.status===401)return fail('authorization_expired');
 if(r.status===403||r.status===429||r.status>=500)return fail(r.status===403?'permission_or_quota_review':'provider_temporarily_unavailable',r.status!==403);
 if(r.status===412)return fail('event_changed_retry',true);
 return fail('provider_response_review');
}
// Only a trusted server worker may invoke this. The supplied connection must
// come from an authorized database row, not from a browser request.
// request receives only our fixed Google URL; it adds the token server-side.
export async function synchronizeAppointment({connection:c,appointment,request}={}){
 if(!valid(c)||typeof request!=='function')return fail('invalid_connection');
 let projection;
 try{projection=projectAppointment(appointment,{tenantId:c.tenantId,resourceId:c.resourceId})}
 catch{return fail('invalid_appointment')}
 const base=BASE+'/calendars/'+encodeURIComponent(c.calendarId)+'/events',url=base+'/'+projection.eventId;
 const marker=c.id.toLowerCase();
 const owned=e=>e?.id===projection.eventId&&e.extendedProperties?.private?.cithelaConnection===marker&&e.extendedProperties?.private?.cithelaEvent===projection.eventId;
 const body=projection.operation==='upsert'?{...projection.event,extendedProperties:{private:{cithelaConnection:marker,cithelaEvent:projection.eventId}},reminders:{useDefault:false}}:null;
 const absent=r=>r.status===404||r.status===410;
 async function current(){const r=await request(url,{method:'GET'});if(absent(r))return {absent:true};if(!r.ok)return {error:result(r)};const e=await r.json();if(!owned(e))return {error:fail('event_ownership_conflict')};if(typeof e.etag!=='string'||!e.etag)return {error:fail('missing_event_version')};return {event:e}}
 async function update(found){
  if(found.event.status==='cancelled')return fail('deleted_event_requires_review');
  const {id:unused,...patch}=body;
  const r=await request(url+'?sendUpdates=none',{method:'PATCH',headers:{'If-Match':found.event.etag},body:patch});
  if(!r.ok)return result(r);const e=await r.json();return owned(e)?{ok:true,code:'updated'}:fail('event_response_mismatch');
 }
 try{
  const found=await current();if(found.error)return found.error;
  if(projection.operation==='delete'){
   if(found.absent||found.event.status==='cancelled')return {ok:true,code:'already_absent'};
   const r=await request(url+'?sendUpdates=none',{method:'DELETE',headers:{'If-Match':found.event.etag}});
   return r.ok||absent(r)?{ok:true,code:'deleted'}:result(r);
  }
  if(!found.absent)return update(found);
  const r=await request(base+'?sendUpdates=none',{method:'POST',body});
  if(r.status===409){
   const retry=await current();if(retry.error)return retry.error;if(retry.absent)return fail('event_conflict_retry',true);return update(retry);
  }
  if(!r.ok)return result(r);const e=await r.json();return owned(e)?{ok:true,code:'created'}:fail('event_response_mismatch');
 }catch{return fail('provider_unavailable',true)}
}
