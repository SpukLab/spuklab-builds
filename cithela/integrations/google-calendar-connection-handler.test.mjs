import test from 'node:test';
import assert from 'node:assert/strict';
import {handleCalendarConnection as handle} from './google-calendar-connection-handler.mjs';
import {openCalendarSecret} from './google-calendar-oauth.mjs';
import {CALENDAR_SCOPE} from './google-calendar-projection.mjs';
import {readFileSync} from 'node:fs';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const actor=id(1),tenant=id(2),resource=id(3),other=id(4);
const key='AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const req=(body,origin='https://spuklab.github.io',jwt='test')=>new Request('https://example.invalid',{method:'POST',headers:{origin,authorization:'Bearer '+jwt},body:JSON.stringify(body)});
const start={action:'start',tenantId:tenant,resourceId:resource,confirmed:true};
const fixture=()=>{
 const calls=[],provider=[];let saved,consumed=false,phase=[];
 const deps={enabled:true,allowedActor:actor,allowedTenant:tenant,allowedResource:resource,settings:{clientId:'test.apps.googleusercontent.com',clientSecret:'test-secret-only'},encryptionKey:key,user:async()=>({id:actor,emailConfirmed:true}),
  rpc:async(name,p)=>{calls.push({name,p});
   if(name==='cithela_calendar_begin'){saved=p;return {ok:true}}
   if(name==='cithela_calendar_status')return {ok:true,resources:[{tenantId:tenant,resourceId:resource,tenantName:'Demo',resourceName:'Agenda',state:'not_connected',sealedRefreshToken:'never-expose'}]};
   if(name==='cithela_calendar_consume'){
    if(!saved||consumed||p.p_hash!==saved.p_hash||p.p_actor!==saved.p_actor)return {ok:false};
    consumed=true;return {ok:true,actorId:p.p_actor,tenantId:saved.p_tenant,resourceId:saved.p_resource,connectionId:saved.p_connection,sealedVerifier:saved.p_verifier}
   }
   if(name==='cithela_calendar_provision'){phase.push(p.p_phase);return {ok:true}}
   throw Error('unexpected RPC')
  },
  request:async(url,options)=>{provider.push({url,options});
   if(url==='https://oauth2.googleapis.com/token')return {ok:true,json:async()=>({scope:CALENDAR_SCOPE,access_token:'private-access',refresh_token:'private-refresh',token_type:'Bearer'})};
   if(url==='https://www.googleapis.com/calendar/v3/calendars')return {ok:true,json:async()=>({id:'demo@group.calendar.google.com'})};
   throw Error('unexpected endpoint')
  }
 };
 return {deps,calls,provider,phase}
};
test('pilot off, wrong origin and other user cannot invoke provider or storage',async()=>{
 const f=fixture();
 assert.equal((await handle(req(start),{...f.deps,enabled:false})).status,503);
 assert.equal((await handle(req(start,'https://other.invalid'),f.deps)).status,403);
 assert.equal((await handle(req(start),{...f.deps,user:async()=>({id:other,emailConfirmed:true})})).status,403);
 assert.equal((await handle(req({...start,confirmed:false}),f.deps)).status,400);
 assert.equal((await handle(req({...start,actorId:actor}),f.deps)).status,400);
 assert.equal(f.calls.length,0);assert.equal(f.provider.length,0)
});
test('status filters credentials, reports sync off',async()=>{
 const f=fixture(),r=await handle(req({action:'status'}),f.deps),j=await r.json();
 assert.equal(r.status,200);assert.equal(j.syncEnabled,false);assert.equal(j.resources[0].state,'not_connected');assert.doesNotMatch(JSON.stringify(j),/never-expose/);
});
test('complete authorization persists encrypted token before calendar and rejects replay',async()=>{
 const f=fixture(),r=await handle(req(start),f.deps),j=await r.json();
 assert.equal(r.status,200);
 const u=new URL(j.authorizationUrl),p={action:'complete',state:u.searchParams.get('state'),code:'test-code'};
 assert.equal(f.provider.length,0);
 const completed=await handle(req(p),f.deps),body=await completed.json();
 assert.equal(completed.status,200);assert.equal(body.code,'calendar_connected');assert.equal(body.syncEnabled,false);
 assert.deepEqual(f.phase,['token','calendar']);assert.equal(f.provider.length,2);
 const tokenCall=f.calls.find(x=>x.p.p_phase==='token'),begin=f.calls.find(x=>x.name==='cithela_calendar_begin').p;
 assert.equal(await openCalendarSecret(tokenCall.p.p_token,key,{actorId:actor,tenantId:tenant,resourceId:resource,connectionId:begin.p_connection},'refresh'),'private-refresh');
 assert.doesNotMatch(JSON.stringify(body),/private-access|private-refresh/);
 assert.equal((await handle(req(p),f.deps)).status,409);assert.equal(f.provider.length,2)
});
test('ambiguous provider creation moves to review, no repeat or fake success',async()=>{
 const f=fixture(),r=await handle(req(start),f.deps),j=await r.json();
 const original=f.deps.request;f.deps.request=async(url,options)=>url.includes('/calendars')?{ok:false}:original(url,options);
 const p={action:'complete',state:new URL(j.authorizationUrl).searchParams.get('state'),code:'test-code'};
 assert.equal((await handle(req(p),f.deps)).status,409);assert.deepEqual(f.phase,['token','review']);
 assert.equal((await handle(req(p),f.deps)).status,409)
});
test('settings return strips fragment before auth SDK, requires same tab and explicit confirmation',()=>{
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 const callback=readFileSync(new URL('./google-calendar-return.js',import.meta.url),'utf8');
 assert.match(callback,/history\.replaceState/);assert.match(callback,/window\.CithelaCalendarReturn=/);
 assert.ok(html.indexOf('integrations/google-calendar-return.js')>=0&&html.indexOf('integrations/google-calendar-return.js')<html.indexOf('commercial/auth-captcha.js'));
 assert.match(html,/id="cfg-section-calendar"/);assert.match(html,/id="calendar-complete"/);
 assert.match(html,/expected\?\.state!==p\.state\|\|expected\.key!==calendarUiKey/);
 assert.match(html,/sessionStorage\.setItem\('cithela-calendar-pending-v1'/);
 assert.doesNotMatch(html,/sessionStorage\.setItem\([^;\n]*calendarCode/);
 assert.match(html,/calendarConnectionCommand\(\{action:'complete'/);
});

test('supervised sync requires explicit resource gate and exposes no queue tokens',async()=>{
 const f=fixture(),enable={action:'enable_sync',tenantId:tenant,resourceId:resource,confirmed:true};
 assert.equal((await handle(req(enable),f.deps)).status,403);
 const rpc=f.deps.rpc;
 f.deps.syncEnabled=true;
 f.deps.rpc=async(n,p)=>n==='cithela_calendar_sync_enable'?{ok:true}:n==='cithela_calendar_claim_job'?{ok:true,code:'empty'}:rpc(n,p);
 assert.equal((await handle(req({...enable,resourceId:other}),f.deps)).status,403);
 assert.equal((await handle(req(enable),f.deps)).status,200);
 const r=await handle(req({action:'sync_once',tenantId:tenant,resourceId:resource}),f.deps);
 assert.deepEqual(await r.json(),{ok:true,code:'queue_empty'});
 assert.equal(f.provider.length,0);
});
test('disconnect never exposes encrypted token or deletes user calendar',async()=>{
 const f=fixture(),r=await handle(req(start),f.deps);
 const u=new URL((await r.json()).authorizationUrl);
 await handle(req({action:'complete',state:u.searchParams.get('state'),code:'test-code'}),f.deps);
 const begin=f.calls.find(x=>x.name==='cithela_calendar_begin').p,token=f.calls.find(x=>x.p.p_phase==='token').p.p_token;
 let finished=false;
 f.deps.rpc=async(n,p)=>{
  if(n==='cithela_calendar_disconnect_prepare')return {ok:true,code:'revocation_ready',actorId:actor,tenantId:tenant,resourceId:resource,connectionId:begin.p_connection,sealedRefreshToken:token};
  if(n==='cithela_calendar_disconnect_finish'){assert.equal(p.p_token,token);finished=true;return true}
  throw Error('unexpected RPC')
 };
 f.deps.request=async(url,o)=>{assert.equal(url,'https://oauth2.googleapis.com/revoke');assert.equal(o.method,'POST');return {ok:true,status:200}};
 const result=await handle(req({action:'disconnect',tenantId:tenant,resourceId:resource,confirmed:true}),f.deps);
 assert.deepEqual(await result.json(),{ok:true,code:'calendar_disconnected'});assert.equal(finished,true)
});

test('start diagnostics distinguish invalid OAuth configuration, encryption and storage without leaking values',async()=>{
 const f=fixture();
 const bad=await handle(req(start),{...f.deps,settings:{clientId:'incorrect',clientSecret:'never-disclose-secret'}});
 assert.deepEqual(await bad.json(),{ok:false,code:'oauth_credentials_invalid'});
 const enc=await handle(req(start),{...f.deps,encryptionKey:'not-a-valid-32-byte-key'});
 assert.deepEqual(await enc.json(),{ok:false,code:'encryption_key_invalid'});
 const db=await handle(req(start),{...f.deps,rpc:async()=>{throw Error('private storage error')}});
 assert.deepEqual(await db.json(),{ok:false,code:'authorization_storage_failed'});
 assert.equal(f.provider.length,0);assert.equal(f.calls.length,0);
});
