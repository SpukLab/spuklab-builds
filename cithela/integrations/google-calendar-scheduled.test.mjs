import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {handleCalendarScheduled as handle} from './google-calendar-scheduled.mjs';
import {sealCalendarSecret} from './google-calendar-oauth.mjs';
import {CALENDAR_SCOPE,projectAppointment} from './google-calendar-projection.mjs';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),secret='a'.repeat(43),key='AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const ctx={actorId:id(1),tenantId:id(2),resourceId:id(3),connectionId:id(4)};
const req=(body='{}',s=secret,origin=null)=>new Request('https://example.invalid',{method:'POST',headers:{'x-cithela-calendar-cron':s,...(origin?{origin}:{})},body});
const fixture=async()=>{
 const calls=[],http=[];
 const connection={id:ctx.connectionId,...ctx,state:'active',scope:CALENDAR_SCOPE,appCreated:true,calendarId:'test@group.calendar.google.com',sealedRefreshToken:await sealCalendarSecret('private-refresh',key,ctx,'refresh')};
 const appointment={id:id(5),tenant_id:ctx.tenantId,resource_id:ctx.resourceId,status:'confirmed',starts_at:'2027-01-01T10:00:00Z',ends_at:'2027-01-01T10:30:00Z'};
 const eventId=projectAppointment(appointment,connection).eventId;
 const owned={id:eventId,etag:'"v1"',extendedProperties:{private:{cithelaConnection:connection.id,cithelaEvent:eventId}}};
 const job={connection,appointment,leaseId:id(6),generation:1};
 const deps={...ctx,enabled:true,secret,encryptionKey:key,settings:{clientId:'test.apps.googleusercontent.com',clientSecret:'test-only'},
  rpc:async(name,args)=>{calls.push({name,args});return name.endsWith('claim_job')?{ok:true,code:'claimed',job}:true},
  request:async(url,o)=>{http.push({url,o});if(url.endsWith('/token'))return {ok:true,json:async()=>({access_token:'private-access',token_type:'Bearer',scope:CALENDAR_SCOPE})};if(o.method==='GET')return {ok:false,status:404};return {ok:true,status:200,json:async()=>owned}}
 };
 return {deps,job,calls,http};
};
test('scheduler fails closed before RPC without dedicated secret, flag or fixed scope',async()=>{
 const f=await fixture();
 assert.equal((await handle(req('{}','bad'),f.deps)).status,403);
 assert.equal((await handle(req('{}',secret,'https://spuklab.github.io'),f.deps)).status,403);
 assert.equal((await handle(req(),{...f.deps,enabled:false})).status,503);
 assert.equal((await handle(req(),{...f.deps,tenantId:''})).status,503);
 assert.equal((await handle(req('{"tenantId":"other"}'),f.deps)).status,400);
 assert.equal(f.calls.length,0);assert.equal(f.http.length,0);
});
test('scheduler processes one existing job with fixed scope, lease checks and no token in response',async()=>{
 const f=await fixture(),r=await handle(req(),f.deps),j=await r.json();
 assert.deepEqual(j,{ok:true,code:'appointment_synchronized'});
 assert.deepEqual(f.calls[0].args,{p_actor:ctx.actorId,p_tenant:ctx.tenantId,p_resource:ctx.resourceId});
 assert.equal(f.calls.filter(c=>c.name.endsWith('claim_job')).length,1);
 assert.equal(f.calls.filter(c=>c.name.endsWith('finish_job')).length,1);
 assert.equal(f.http.length,3);
 assert.doesNotMatch(JSON.stringify(j),/private-|calendarId|tenantId/);
});
test('empty or busy queue does not call Google and foreign job is rejected',async()=>{
 const f=await fixture();
 for(const [claim,code,status] of [[{ok:true,code:'empty'},'queue_empty',200],[{ok:false,code:'busy'},'worker_busy',200],[{ok:true,code:'claimed',job:{...f.job,connection:{...f.job.connection,tenantId:id(9)}}},'invalid_job_scope',503]]){
  const r=await handle(req(),{...f.deps,rpc:async()=>claim});assert.equal(r.status,status);assert.equal((await r.json()).code,code)
 }
 assert.equal(f.http.length,0)
});

test('cron example has non-operational scope placeholders and cannot expose production identity',()=>{const sql=readFileSync(new URL('./calendar-pilot-cron.example.sql',import.meta.url),'utf8');const ids=sql.match(/'[0-9a-f-]{36}'::uuid/g)||[];assert.equal(ids.length,3);assert.ok(ids.every(x=>x==="'00000000-0000-0000-0000-000000000000'::uuid"));assert.match(sql,/REVIEW ONLY/);assert.match(sql,/WHERE c.tenant_id/);assert.match(sql,/c.resource_id/);assert.match(sql,/c.actor_id/);});
