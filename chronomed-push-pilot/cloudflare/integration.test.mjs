import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createECDH, randomBytes} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
import webpush from 'web-push';
import {runInNewContext} from 'node:vm';

const dir=await mkdtemp(join(tmpdir(),'cm-alarm-test-'));
const origin='https://pilot.example', code='synthetic-code-only-for-tests';
const {publicKey,privateKey}=webpush.generateVAPIDKeys(), calls=[];
function subscription(path){
  const e=createECDH('prime256v1');e.generateKeys();
  return {endpoint:'https://web.push.apple.com/'+path,keys:{p256dh:e.getPublicKey().toString('base64url'),auth:randomBytes(16).toString('base64url')}};
}
const first=subscription('integration-test-first'), second=subscription('integration-test-second');
let mf;
function boot(){
  mf=new Miniflare(convertV4MiniflareOptions({
    name:'chronomed-integration',modules:true,scriptPath:'dist/worker.js',compatibilityDate:'2026-11-01',compatibilityFlags:['nodejs_compat'],
    durableObjects:{PILOT_QUEUE:{className:'PilotQueue',useSQLite:true}},resourcePersistencePath:dir,
    bindings:{PILOT_ORIGIN:origin,PILOT_CODE:code,VAPID_PUBLIC_KEY:publicKey,VAPID_PRIVATE_KEY:privateKey,VAPID_SUBJECT:'mailto:pilot@example.com'},
    serviceBindings:{PUSH_TEST_SINK:async req=>{
      calls.push({url:req.url,at:Date.now(),encoding:req.headers.get('content-encoding'),auth:!!req.headers.get('authorization'),
        size:(await req.arrayBuffer()).byteLength});
      return new Response(null,{status:201});
    }}
  }));
}
async function request(path,sub,extras={},key=code){
  const r=await mf.dispatchFetch(origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,'X-Pilot-Code':key},body:JSON.stringify({sub,...extras})});
  return {status:r.status,...await r.json()};
}
try{
  boot();
  const page=await mf.dispatchFetch(origin+'/');assert.equal(page.status,200);
  const html=await page.text();
  assert.match(html,/piloto Cloudflare/);
  assert.ok(html.indexOf('id="enable"')<html.indexOf('<details>'));
  for(const slot of ['A','B','C'])assert.ok(html.includes('id="cm-set-'+slot+'"'));
  const sw=await mf.dispatchFetch(origin+'/sw.js');
  const handlers={}, notifications=[];
  runInNewContext(await sw.text(),{self:{
    addEventListener:(k,v)=>{handlers[k]=v;},
    registration:{showNotification:async(title,data)=>notifications.push({title,...data})}
  }});
  const ids=['00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002'];
  for(const [k,slot] of ['A','C'].entries()){
    let result;
    handlers.push({data:{json:()=>({slot,id:ids[k]})},waitUntil:p=>{result=p;}});
    await result;
  }
  assert.equal(notifications[0].body,'Recordatorio de prueba A.');
  assert.equal(notifications[1].body,'Recordatorio de prueba C.');
  assert.notEqual(notifications[0].tag,notifications[1].tag);
  assert.equal((await request('schedule',first,{seconds:30},'invalid')).status,403);
  assert.equal((await request('schedule',first,{seconds:6000})).status,400);
  assert.equal((await request('schedule',first,{seconds:30,slot:'other'})).status,400);
  const at=(await request('schedule',first,{seconds:30,slot:'A'})).at;
  const atC=(await request('schedule',first,{seconds:34,slot:'C'})).at;
  assert.equal((await request('schedule',first,{seconds:32,slot:'B'})).state,'queued');
  assert.equal((await request('cancel',first,{slot:'B'})).state,'cancelled');
  assert.equal((await request('status',first)).state,'empty');
  assert.equal((await request('status',second,{slot:'A'})).state,'empty');
  assert.ok(at>Date.now()+25_000);
  assert.equal((await request('schedule',second,{seconds:30})).state,'queued');
  assert.equal((await request('cancel',second)).state,'cancelled');
  await delay(3100);
  const edited=await request('schedule',first,{at:at+8000,slot:'A'});
  assert.equal(edited.at,at+8000);
  await mf.dispose();boot();
  assert.equal((await request('status',first,{slot:'A'})).at,edited.at);
  assert.equal((await request('status',second)).state,'cancelled');
  assert.equal((await request('status',first,{slot:'B'})).state,'cancelled');
  assert.equal((await request('status',first,{slot:'C'})).at,atC);
  await delay(Math.max(0,at+1000-Date.now()));
  assert.equal(calls.length,0);
  // Nothing is calling the Worker at the rescheduled due time.
  for(let t=0;t<50&&calls.length<2;t++)await delay(500);
  assert.equal(calls.length,2);
  assert.ok(calls[0].at>=atC-50);
  assert.ok(calls[1].at>=edited.at-50);
  for(const c of calls){
    assert.equal(c.url,first.endpoint);
    assert.equal(c.encoding,'aes128gcm');assert.ok(c.auth);assert.ok(c.size>70);
  }
  await delay(350);
  assert.equal((await request('status',first,{slot:'A'})).state,'accepted');
  await mf.dispose();boot();
  await delay(500);assert.equal(calls.length,2);
  assert.equal((await request('status',first,{slot:'B'})).state,'cancelled');
  assert.equal((await request('status',first,{slot:'C'})).state,'accepted');
  assert.equal((await request('status',first,{slot:'A'})).state,'accepted');
  console.log('Cloudflare emulator: A and C sent exactly once; B and the other device cancelled; alarms, restart, distinct notifications and encrypted payload verified.');
}finally{
  if(mf)await mf.dispose();
  await rm(dir,{recursive:true,force:true});
}
