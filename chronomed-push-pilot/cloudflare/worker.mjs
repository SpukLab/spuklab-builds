import { DurableObject } from 'cloudflare:workers';
import { createHash, timingSafeEqual } from 'node:crypto';
import { buildPushPayload } from '@block65/webcrypto-web-push';
import { assets } from './generated-assets.mjs';

const windowMs=60_000, retention=900_000, claimMs=12_000;
const digest=(s)=>createHash('sha256').update(s).digest();
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
function checkSub(x) {
  try {
    const {endpoint,keys:{p256dh,auth}}=x, u=new URL(endpoint);
    const allowed=['web.push.apple.com','fcm.googleapis.com','updates.push.services.mozilla.com'];
    if(typeof endpoint!=='string'||u.protocol!=='https:'||u.port||u.username||u.password||u.hash||endpoint.length>2048||
       !(allowed.includes(u.hostname)||u.hostname.endsWith('.push.apple.com'))||
       typeof p256dh!=='string'||typeof auth!=='string'||
       !/^[A-Za-z0-9_-]{87}$/.test(p256dh)||!/^[A-Za-z0-9_-]{22}$/.test(auth))return null;
    return {endpoint,keys:{p256dh,auth}};
  } catch{return null;}
}
async function boundedJSON(req) {
  const reader=req.body?.getReader();
  if(!reader)throw Error();
  const slices=[];let total=0;
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;
      total+=value.length;if(total>4096){await reader.cancel();throw Error();}
      slices.push(value);
    }
  }finally{reader.releaseLock();}
  const bytes=new Uint8Array(total);let i=0;
  for(const s of slices){bytes.set(s,i);i+=s.length;}
  return JSON.parse(new TextDecoder().decode(bytes));
}
const secure={
  'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
  'Content-Security-Policy':"default-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'"
};
const manifest={name:'ChronoMed: prueba Cloudflare',short_name:'CM Cloudflare',start_url:'/',scope:'/',id:'/cm-alarm-pilot',display:'standalone',icons:[{src:'/icon.svg',sizes:'any',type:'image/svg+xml'}]};
export default {
  async fetch(req,env){
    const url=new URL(req.url), path=url.pathname;
    if(!env.PILOT_ORIGIN||!env.VAPID_PUBLIC_KEY||!env.VAPID_PRIVATE_KEY||!env.VAPID_SUBJECT||!env.PILOT_CODE||env.PILOT_CODE.length<20){
      return json({error:'Piloto sin configurar'},503);
    }
    if(url.origin!==env.PILOT_ORIGIN)return json({error:'Origen no habilitado'},403);
    if(req.method==='GET') {
      if(Object.hasOwn(assets,path)){
        const [body,type]=assets[path];return new Response(body,{headers:{...secure,'Content-Type':type+'; charset=utf-8'}});
      }
      if(path==='/key')return json({key:env.VAPID_PUBLIC_KEY});
      if(path==='/manifest.json')return json(manifest);
    }
    if(req.method!=='POST'||!['/schedule','/cancel','/status'].includes(path))return json({error:'No encontrado'},404);
    if(req.headers.get('Origin')!==env.PILOT_ORIGIN||
       !req.headers.get('content-type')?.startsWith('application/json')||
       !timingSafeEqual(digest(req.headers.get('X-Pilot-Code')||''),digest(env.PILOT_CODE)))return json({error:'Código u origen incorrecto'},403);
    let body,sub;
    try{body=await boundedJSON(req);sub=checkSub(body.sub);}
    catch{return json({error:'Solicitud inválida'},400);}
    if(!sub)return json({error:'Suscripción inválida'},400);
    const slot=body.slot;
    if(slot!==undefined&&!['A','B','C'].includes(slot))return json({error:'Aviso ficticio inválido'},400);
    const device=digest(JSON.stringify(sub)).toString('hex');
    const id=slot===undefined?device:device+':'+slot;
    const data=await env.PILOT_QUEUE.getByName('isolated-synthetic-v1').command(path,id,sub,body.at,body.seconds,slot);
    return json(data.body,data.status);
  }
};

export class PilotQueue extends DurableObject{
  // Read/modify/write only here, no external I/O in a storage transaction.
  change(fn){
    const store=this.ctx.storage;
    return store.transaction(async()=>{
      const jobs=await store.get('jobs')||{};
      const now=Date.now();let changed=false;
      for(const [id,j] of Object.entries(jobs)){
        if(j.state==='sending'&&j.claimUntil<=now){jobs[id]={...j,state:'uncertain'};changed=true;}
        if(j.state!=='sending'&&j.at+retention<=now){delete jobs[id];changed=true;}
      }
      const result=fn(jobs,now);
      if(changed||result.changed||result.rearm){
        const times=Object.values(jobs).map(j=>j.state==='queued'?j.at:j.state==='sending'?j.claimUntil:j.at+retention);
        const writes=[Object.keys(jobs).length?store.put('jobs',jobs):store.delete('jobs')];
        writes.push(times.length?store.setAlarm(Math.max(now+1,Math.min(...times))):store.deleteAlarm());
        await Promise.all(writes);
      }
      return result.value;
    });
  }
  command(path,id,sub,at,seconds,slot){
    return this.change((jobs,now)=>{
      let j=jobs[id], changed=false;
      const bad=(status,error)=>({value:{status,body:{error}}});
      if(path==='/cancel' && ['sending','accepted','uncertain'].includes(j?.state))
        return bad(409,'El aviso ya salió, está saliendo o su entrega es incierta.');
      if(path==='/cancel'&&j?.state==='queued'){
        const {sub:removed,...safe}=j;j=jobs[id]={...safe,state:'cancelled'};changed=true;
      }
      if(path==='/schedule'){
        if(j?.state==='sending')return bad(409,'El envío ya empezó');
        if(at===undefined){
          if(!Number.isInteger(seconds)||seconds<30||seconds>600)return bad(400,'Elegí entre 30 y 600 segundos');
          at=now+seconds*1000;
        }
        if(!Number.isSafeInteger(at)||at<now+30_000||at>now+600_000)return bad(400,'Elegí un horario de prueba entre 30 segundos y 10 minutos desde ahora.');
        if((!j&&Object.keys(jobs).length>=20)||(j&&now-j.changed<3000))return bad(429,'Esperá antes de programar de nuevo');
        j=jobs[id]={state:'queued',at,changed:now,sub,id:crypto.randomUUID(),...(slot?{slot}:{})};changed=true;
      }
      return {changed,value:{status:200,body:j?{state:j.state,at:j.at,code:j.code}:{state:'empty'}}};
    });
  }
  async alarm(){
    // A bounded batch. Persist claims before any provider call and never retry ambiguous sends.
    const items=await this.change((jobs,now)=>{
      const ready=[];
      for(const [slot,j] of Object.entries(jobs)){
        if(j.state!=='queued'||j.at>now)continue;
        const {sub,...safe}=j;
        if(j.at+windowMs<=now){jobs[slot]={...safe,state:'expired'};continue;}
        if(ready.length>=5)continue;
        jobs[slot]={...safe,state:'sending',claimUntil:now+claimMs};ready.push({slot,j,sub});
      }
      return {rearm:true,value:ready};
    });
    await this.ctx.storage.sync();
    await Promise.all(items.map(async({slot,j,sub})=>{
      let state='uncertain', code;
      try{
        const ttl=Math.max(1,60-Math.ceil((Date.now()-j.at)/1000));
        const payload=await buildPushPayload({data:JSON.stringify({id:j.id,...(j.slot?{slot:j.slot}:{})}),options:{ttl,urgency:'high'}},{...sub,expirationTime:null},{
          subject:this.env.VAPID_SUBJECT,publicKey:this.env.VAPID_PUBLIC_KEY,privateKey:this.env.VAPID_PRIVATE_KEY
        });
        const init={...payload,redirect:'manual',signal:AbortSignal.timeout(8000)};
        const res=await (this.env.PUSH_TEST_SINK?this.env.PUSH_TEST_SINK.fetch(sub.endpoint,init):fetch(sub.endpoint,init));
        state=res.ok?'accepted':'failed';if(!res.ok)code=res.status;
        if(res.body)await res.body.cancel();
      }catch{/* Outcome uncertain; never retry a potentially delivered notification. */}
      await this.change(jobs=>{
        const current=jobs[slot];
        if(current?.id!==j.id||current.state!=='sending')return {value:null};
        const {claimUntil,...remaining}=current;jobs[slot]={...remaining,state,...(code?{code}:{})};
        return {changed:true,value:null};
      });
    }));
  }
}
