import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import vm from 'node:vm';
import {makePilot,nextChronoDose} from './pilot.mjs';
import {fileQueue} from './queue-store.mjs';

const local=s=>new Date(s+'-03:00');
const {occurrences,occurrenceKey}=globalThis.ChronoOccurrences;
test('dashboard and reminders agree on the inclusive local end date and ignore ambiguous old keys',()=>{
  const f=local('2026-12-05T22:25:00'), end=local('2026-12-06T22:25:00');
  const after=local('2026-12-07T22:25:00');
  const db={meds:[{id:'demo',days:[0,1,2,3,4,5,6],times:['22:30','22:30'],endDate:'2026-12-06'}],doses:{'2026-12-07_demo_22:30':'taken'}};
  assert.equal(occurrences(db,f).length,1);
  const row=occurrences(db,end)[0];
  assert.equal(row.dd.toISOString(),'2026-12-07T01:30:00.000Z');
  assert.equal(row.status,'pending');
  assert.equal(row.dk,occurrenceKey(end,'demo','22:30'));
  assert.notEqual(row.dk,occurrenceKey(f,'demo','22:30'));
  assert.equal(nextChronoDose(db,end,+end),+row.dd);
  assert.equal(occurrences(db,after).length,0);
  db.doses[row.dk]='taken';
  const restored=JSON.parse(JSON.stringify(db));
  assert.equal(nextChronoDose(restored,end,+end),null);
  assert.equal(occurrences(restored,f)[0].status,'pending');
  assert.equal(restored.doses['2026-12-07_demo_22:30'],'taken');
  assert.doesNotMatch(occurrenceKey(end,'x"\\'+String.fromCharCode(39),'22:30'),/["'\\]/);
  const app=readFileSync(new URL('./chronomed-staging.html',import.meta.url),'utf8');
  assert.match(app,/ChronoOccurrences\.occurrences\(DB,n\)/);
  assert.match(app,/cm-staging-only-v1/);
  for(const script of app.matchAll(/<script>([\s\S]*?)<\/script>/g))new vm.Script(script[1]);
});

test('pilot HTTP: survives restart, replaces, cancels, expires, and avoids uncertain duplicate', async()=>{
  const dir=mkdtempSync(join(tmpdir(),'chronomed-stage-'));
  const file=join(dir,'queue.enc'), secret='13'.repeat(32);
  const sub={endpoint:'https://web.push.apple.com/fake',keys:{p256dh:'A'.repeat(87),auth:'B'.repeat(22)}};
  const code='entirely-fictitious-test-code',origin='https://pilot.example';
  let now=Date.parse('2026-12-07T01:25:00Z'), p, base, count=0;
  const open=async(push=async()=>count++)=>{
    if(p?.server.listening)await new Promise(r=>p.server.close(r));
    p=makePilot({store:fileQueue(file,secret),origin,code,key:'YWJj',now:()=>now,push});
    await new Promise(r=>p.server.listen(0,'127.0.0.1',r));
    base='http://127.0.0.1:'+p.server.address().port;
  };
  const req=async(path,b={})=>{
    const r=await fetch(base+'/'+path,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,'X-Pilot-Code':code},body:JSON.stringify({sub,...b})});
    return {code:r.status,...await r.json()};
  };
  try{
    await open();
    const ui=await (await fetch(base+'/ui.js')).text();
    assert.match(ui,/ChronoOccurrences\.occurrenceKey\(d,'demo',time\)/);
    new vm.Script(ui);
    const first=now+60_000;
    assert.equal((await req('schedule',{at:first})).state,'queued');
    assert.equal(statSync(file).mode&0o777,0o600);
    assert.equal(readFileSync(file).includes(Buffer.from(sub.endpoint)),false);
    assert.throws(()=>fileQueue(file,'42'.repeat(32)).load());
    await open();
    assert.equal((await req('status')).at,first);
    now+=5000;
    const second=first+60_000;
    assert.equal((await req('schedule',{at:second})).at,second);
    now=first;await p.tick();assert.equal(count,0);
    assert.equal((await req('cancel')).state,'cancelled');
    await open();now=second;await p.tick();assert.equal(count,0);
    assert.equal((await req('status')).state,'cancelled');
    assert.equal((await req('schedule',{seconds:60})).state,'queued');
    await open();now+=60_000;await p.tick();await p.tick();
    assert.equal(count,1);assert.equal((await req('status')).state,'accepted');
    assert.equal((await req('schedule',{seconds:60})).state,'queued');
    await open();now+=121_000;await p.tick();assert.equal(count,1);
    assert.equal((await req('status')).state,'expired');
    await open(async()=>{throw new Error('Simulated connection interruption');});
    assert.equal((await req('schedule',{seconds:60})).state,'queued');
    now+=60_000;await p.tick();
    await open();await p.tick();assert.equal(count,1);
    assert.equal((await req('status')).state,'uncertain');
    const store=fileQueue(file,secret), pending=store.load(), [id,row]=[...pending][0];
    pending.set(id,{...row,state:'sending',at:now});
    store.save(pending);
    await open();await p.tick();assert.equal(count,1);
    assert.equal((await req('status')).state,'uncertain');
  }finally{
    if(p?.server.listening)await new Promise(r=>p.server.close(r));
    rmSync(dir,{recursive:true,force:true});
  }
});
