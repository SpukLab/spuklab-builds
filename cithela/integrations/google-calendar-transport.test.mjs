import test from 'node:test';
import assert from 'node:assert/strict';
import {synchronizeAppointment as sync} from './google-calendar-transport.mjs';
import {projectAppointment,CALENDAR_SCOPE} from './google-calendar-projection.mjs';
const tenantId='11111111-1111-4111-8111-111111111111',resourceId='22222222-2222-4222-8222-222222222222';
const connection={id:'44444444-4444-4444-8444-444444444444',tenantId,resourceId,scope:CALENDAR_SCOPE,appCreated:true,state:'active',calendarId:'opaque@group.calendar.google.com'};
const appointment={id:'33333333-3333-4333-8333-333333333333',tenant_id:tenantId,resource_id:resourceId,status:'confirmed',starts_at:'2026-12-21T10:00:00-03:00',ends_at:'2026-12-21T10:30:00-03:00',person_id:'secret-person',reason:'secret-reason',service_name:'secret-service'};
const eventId=projectAppointment(appointment,connection).eventId;
const owned={id:eventId,etag:'"v1"',status:'confirmed',extendedProperties:{private:{cithelaConnection:connection.id,cithelaEvent:eventId}}};
const response=(status,body={})=>({status,ok:status>=200&&status<300,json:async()=>body});
const scenario=responses=>{const calls=[];return {calls,request:async(url,opts)=>{calls.push({url,...opts});if(!responses.length)throw Error('unexpected');return responses.shift()}}};
test('creates privacy-safe event in app-created calendar',async()=>{
 const s=scenario([response(404),response(200,owned)]);const r=await sync({connection,appointment,request:s.request});assert.equal(r.code,'created');assert.equal(s.calls[1].method,'POST');assert.match(s.calls[1].url,/sendUpdates=none$/);assert.equal(s.calls[1].body.summary,'CITHELA · Turno');assert.equal(s.calls[1].body.visibility,'private');assert.equal(s.calls[1].body.reminders.useDefault,false);assert.doesNotMatch(JSON.stringify(s.calls[1].body),/secret-|attendees|description/);
});
test('reschedule, duplicate insert conflict and cancellation preserve ownership',async()=>{
 let s=scenario([response(200,owned),response(200,owned)]);assert.equal((await sync({connection,appointment,request:s.request})).code,'updated');assert.equal(s.calls[1].headers['If-Match'],'"v1"');
 s=scenario([response(404),response(409),response(200,owned),response(200,owned)]);assert.equal((await sync({connection,appointment,request:s.request})).code,'updated');
 s=scenario([response(200,owned),response(204)]);assert.equal((await sync({connection,appointment:{...appointment,status:'cancelled'},request:s.request})).code,'deleted');assert.equal(s.calls[1].method,'DELETE');
 s=scenario([response(404)]);assert.equal((await sync({connection,appointment:{...appointment,status:'cancelled'},request:s.request})).code,'already_absent');
});
test('fails closed on unrelated event, wrong scope or foreign appointment',async()=>{
 let s=scenario([response(200,{...owned,extendedProperties:{}})]);assert.equal((await sync({connection,appointment,request:s.request})).code,'event_ownership_conflict');assert.equal(s.calls.length,1);
 for(const c of [{...connection,calendarId:'primary'},{...connection,scope:'https://www.googleapis.com/auth/calendar'},{...connection,appCreated:false}]){
  s=scenario([]);assert.equal((await sync({connection:c,appointment,request:s.request})).code,'invalid_connection');assert.equal(s.calls.length,0);
 }
 s=scenario([]);assert.equal((await sync({connection,appointment:{...appointment,tenant_id:resourceId},request:s.request})).code,'invalid_appointment');assert.equal(s.calls.length,0);
});
test('provider failures are sanitized and not a successful sync',async()=>{
 for(const [status,code,retryable] of [[401,'authorization_expired',false],[429,'provider_temporarily_unavailable',true],[503,'provider_temporarily_unavailable',true]]){
  const s=scenario([response(status,{error:'secret'})]);assert.deepEqual(await sync({connection,appointment,request:s.request}),{ok:false,code,retryable});
 }
 const s=scenario([response(200,owned),response(412)]);assert.equal((await sync({connection,appointment,request:s.request})).code,'event_changed_retry');
});
