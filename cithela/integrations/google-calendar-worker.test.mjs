import test from 'node:test';
import assert from 'node:assert/strict';
import {sealCalendarSecret} from './google-calendar-oauth.mjs';
import {CALENDAR_SCOPE,projectAppointment} from './google-calendar-projection.mjs';
import {processCalendarJob,refreshCalendarAccess,revokeCalendarAccess} from './google-calendar-worker.mjs';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),key='AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const ctx={actorId:id(1),tenantId:id(2),resourceId:id(3),connectionId:id(4)},settings={clientId:'test.apps.googleusercontent.com',clientSecret:'fake-secret-only'};
const response=(status,body={})=>({status,ok:status>=200&&status<300,json:async()=>body});
async function fixture(){
 const c={id:ctx.connectionId,actorId:ctx.actorId,tenantId:ctx.tenantId,resourceId:ctx.resourceId,state:'active',scope:CALENDAR_SCOPE,appCreated:true,calendarId:'demo@group.calendar.google.com',sealedRefreshToken:await sealCalendarSecret('private-refresh',key,ctx,'refresh')};
 const appointment={id:id(5),tenant_id:c.tenantId,resource_id:c.resourceId,status:'confirmed',starts_at:'2027-01-01T10:00:00Z',ends_at:'2027-01-01T10:30:00Z',person_id:'private-person'};
 const eventId=projectAppointment(appointment,c).eventId,owned={id:eventId,etag:'"v1"',extendedProperties:{private:{cithelaConnection:c.id,cithelaEvent:eventId}}};
 const calls=[],acks=[],leases=[];
 const request=async(url,o)=>{calls.push({url,o});if(url.endsWith('/token'))return response(200,{access_token:'private-access',token_type:'Bearer',scope:CALENDAR_SCOPE});if(o.method==='GET')return response(404);return response(200,owned)};
 return {job:{connection:c,appointment,leaseId:id(6),generation:1},settings,encryptionKey:key,request,confirmLease:async x=>{leases.push(x);return true},finish:async x=>{acks.push(x);return true},calls,acks,leases}
}
test('worker refreshes access, uses owned event and acknowledges only leased generation',async()=>{
 const f=await fixture(),r=await processCalendarJob(f);
 assert.equal(r.code,'created');assert.equal(f.calls.length,3);assert.equal(f.acks.length,1);
 assert.equal(f.acks[0].generation,1);assert.equal(f.calls[1].o.headers.Authorization,'Bearer private-access');
 assert.doesNotMatch(f.calls[2].o.body,/private-person|private-refresh/);assert.doesNotMatch(JSON.stringify(r),/private-access|private-refresh/);
});
test('stale lease and token revocation cannot write an appointment',async()=>{
 let f=await fixture();f.confirmLease=async()=>false;
 assert.equal((await processCalendarJob(f)).code,'lease_changed');assert.equal(f.calls.length,1);assert.equal(f.acks.length,0);
 f=await fixture();f.request=async()=>response(400,{error:'invalid_grant'});
 assert.equal((await processCalendarJob(f)).code,'authorization_expired');assert.equal(f.acks[0].result.ok,false);
});
test('rotated credentials are staged before provider write; broader scope is rejected',async()=>{
 const f=await fixture(),base=f.request;
 f.request=async(url,o)=>url.endsWith('/token')?response(200,{access_token:'private-access',token_type:'Bearer',refresh_token:'rotated-refresh',scope:CALENDAR_SCOPE}):base(url,o);
 assert.equal((await processCalendarJob(f)).code,'created');assert.match(f.leases[0].rotated,/^v1\./);
 const bad=await refreshCalendarAccess({settings,context:ctx,encryptionKey:key,sealedRefreshToken:f.job.connection.sealedRefreshToken,request:async()=>response(200,{access_token:'private',token_type:'Bearer',scope:CALENDAR_SCOPE+' extra'})});
 assert.equal(bad.code,'calendar_scope_review');
});
test('disconnect revokes token without deleting any calendar or event',async()=>{
 const f=await fixture(),r=await revokeCalendarAccess({context:ctx,encryptionKey:key,sealedRefreshToken:f.job.connection.sealedRefreshToken,request:async(url,o)=>{assert.equal(url,'https://oauth2.googleapis.com/revoke');assert.equal(o.method,'POST');assert.equal(new URLSearchParams(o.body).get('token'),'private-refresh');return response(200)}});
 assert.deepEqual(r,{ok:true,code:'revoked'});
});
