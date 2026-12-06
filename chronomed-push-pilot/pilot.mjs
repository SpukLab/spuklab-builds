/**
 * ChronoMed Web Push proof, SYNTHETIC ONLY.
 * Node 22+: in this folder install web-push (npm install --no-save web-push).
 * Generate test VAPID keys with npx web-push generate-vapid-keys. Configure
 * VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto: contact),
 * PILOT_CODE (random, >=20 characters) and PILOT_ORIGIN (dedicated HTTPS
 * origin; never reuse the published CITHELA or ChronoMed origins).
 * Start with node pilot.mjs behind HTTPS on one continuously running
 * instance; PORT defaults to 8080. Only an ephemeral test slot per device.
 * A restart clears all slots. No automatic retry or clinical data.
 * iPhone: add to Home Screen, open the icon, activate, schedule for 60s
 * then lock; retest replacing (after 3s) and cancelling before dispatch.
 * Accepted is not a delivery receipt. Confirm on the device.
 */
const html = "<!doctype html><html lang=\"es\"><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><link rel=\"manifest\" href=\"/manifest.json\"><title>ChronoMed: prueba</title><h1>ChronoMed: aviso de prueba</h1><p>En iPhone, agregá la página a Inicio y abrila desde el ícono. No uses el piloto para tomas reales.</p><p><label>Código del piloto <input id=\"code\" type=\"password\" autocomplete=\"off\"></label></p><hr><section aria-labelledby=\"demo-title\"><h2 id=\"demo-title\">Horario ficticio de ChronoMed</h2><p>Una toma de demostración. El servidor recibe solo la hora del aviso y la suscripción del dispositivo, no el listado de tomas.</p><p id=\"demo-state\">Sin toma ficticia.</p><button id=\"demo-add\" disabled>Crear toma de prueba (+2 min)</button> <button id=\"demo-edit\" disabled>Posponer 1 minuto</button> <button id=\"demo-taken\" disabled>Marcar como tomada</button> <button id=\"demo-skip\" disabled>Omitir toma</button></section><hr><details><summary>Diagnóstico manual</summary><p><label>Segundos <input id=\"sec\" type=\"number\" min=\"30\" max=\"600\" value=\"60\"></label></p><button id=\"enable\" disabled>Activar</button> <button id=\"schedule\" disabled>Programar o reemplazar</button> <button id=\"cancel\" disabled>Cancelar</button> <button id=\"local\" disabled>Probar aviso en pantalla</button></details><p><button id=\"status\" disabled>Estado del envío</button></p><p id=\"result\" role=\"status\">Preparando…</p><script src=\"/ui.js\" defer></script></html>";
import './chronomed-occurrences.js';
import {readFileSync} from 'node:fs';
import {fileQueue} from './queue-store.mjs';
const dateScript=readFileSync(new URL('./chronomed-occurrences.js',import.meta.url),'utf8');
const {nextChronoDose}=globalThis.ChronoOccurrences;
export {nextChronoDose};
const ui = dateScript+'\n'+"let reg,key,sub;\nconst el=id=>document.getElementById(id), show=t=>el('result').textContent=t;\nlet busy=false;\nlet demo=null;\nconst fmt=at=>new Date(at).toLocaleTimeString('es-AR',{hour:'2-digit',minute:'2-digit'});\nconst controls=()=>{\n  ['schedule','cancel','status','local','demo-add'].forEach(k=>el(k).disabled=!sub||busy);\n  ['demo-edit','demo-taken','demo-skip'].forEach(k=>el(k).disabled=!sub||busy||!demo||demo.state!=='pending');\n};\nconst labels={empty:'Sin aviso',queued:'Programado',cancelled:'Cancelado',sending:'Enviando',uncertain:'No se pudo confirmar el envío tras un reinicio.',accepted:'Aceptado por el servicio push. Verificá el teléfono.',failed:'Falló el envío',expired:'Aviso vencido'};\nel('enable').onclick=async()=>{\n  try{sub=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});el('enable').disabled=true;controls();show('Listo para programar.');}\n  catch{show('No se activaron los avisos. Revisá el permiso del teléfono.');}\n};\nel('local').onclick=async()=>{try{await reg.showNotification('ChronoMed',{body:'Aviso local de prueba.',tag:'chronomed-local'});show('Aviso local solicitado al iPhone.');}catch{show('El iPhone no permitió mostrar el aviso local.');}};\nasync function request(k, extras={}){\n  if(!sub||busy)return null;\n  if(!el('code').value){show('Ingresá el código del piloto.');return null;}\n  busy=true;controls();\n\n  try{\n    const r=await fetch('/'+k,{method:'POST',headers:{'Content-Type':'application/json','X-Pilot-Code':el('code').value},body:JSON.stringify({sub:sub.toJSON(),...extras})});\n    const j=await r.json();show(r.ok?labels[j.state]+(j.state==='queued'?' para '+new Date(j.at).toLocaleTimeString('es-AR'):'')+(j.code?' (HTTP '+j.code+')':''):j.error);\n    return r.ok?j:null;\n  }catch{show('No se pudo confirmar el cambio. Tocá Estado del envío antes de repetir.');return null;}\n  finally{busy=false;controls();}\n}\nel('schedule').onclick=async()=>{if(await request('schedule',{seconds:Number(el('sec').value)})){saveDemo(null);}};\nel('cancel').onclick=async()=>{if(await request('cancel')){saveDemo(null);}};\nel('status').onclick=()=>request('status');\nfunction renderDemo(){\n  const names={pending:'Pendiente',taken:'Tomada',skip:'Omitida'};\n  el('demo-state').textContent=demo?'Toma ficticia · '+fmt(demo.at)+' · '+names[demo.state]:'Sin toma ficticia.';\n  controls();\n}\nfunction saveDemo(value){\n  demo=value;renderDemo();\n  try{localStorage.setItem('cm-synthetic-schedule-v1',JSON.stringify(demo));}catch{}\n}\nfunction restoreDemo(){\n  try{\n    const x=JSON.parse(localStorage.getItem('cm-synthetic-schedule-v1'));\n    if(x&&Number.isSafeInteger(x.at)&&['pending','taken','skip'].includes(x.state))demo={at:x.at,state:x.state};\n  }catch{}\n  renderDemo();\n}\nasync function syncDemo(at,state){\n  const d=new Date(at), pad=x=>String(x).padStart(2,'0');\n  const iso=ChronoOccurrences.dateKey(d);\n  const time=pad(d.getHours())+':'+pad(d.getMinutes());\n  const doseKey=ChronoOccurrences.occurrenceKey(d,'demo',time);\n  // Same fields as ChronoMed: meds[].times/days/endDate and doses[date_id_time].\n  const db={meds:[{id:'demo',days:[d.getDay()],times:[time],endDate:iso}],doses:{[doseKey]:state}};\n  const next=ChronoOccurrences.nextChronoDose(db,d,Date.now());\n  if(state==='pending'&&next===null){show('El horario ya pasó. Creá una toma nueva.');return;}\n  const result=next!==null?await request('schedule',{at:next}):await request('cancel');\n  if(result)saveDemo({at,state});\n}\nel('demo-add').onclick=()=>{\n  const d=new Date();d.setMinutes(d.getMinutes()+2,0,0);return syncDemo(d.getTime(),'pending');\n};\nel('demo-edit').onclick=()=>syncDemo(Math.max(demo.at+60_000,Math.floor(Date.now()/60_000)*60_000+120_000),'pending');\nel('demo-taken').onclick=()=>syncDemo(demo.at,'taken');\nel('demo-skip').onclick=()=>syncDemo(demo.at,'skip');\nrestoreDemo();\n(async()=>{\n  if(!('PushManager' in window)||!('serviceWorker' in navigator))throw Error();\n  const [j]=await Promise.all([fetch('/key').then(r=>r.json()),navigator.serviceWorker.register('/sw.js')]);\n  reg=await navigator.serviceWorker.ready;const k=j.key.replace(/-/g,'+').replace(/_/g,'/');\n  key=Uint8Array.from(atob(k.padEnd(Math.ceil(k.length/4)*4,'=')),c=>c.charCodeAt(0));\n  sub=await reg.pushManager.getSubscription();el('enable').disabled=!!sub;controls();show(sub?'Suscripción lista.':'Tocá Activar.');\n})().catch(()=>show('Web Push no está disponible en esta vista.'));\ndocument.addEventListener('visibilitychange',()=>{if(!document.hidden&&sub&&el('code').value)void el('status').onclick();});";
const sw = "self.addEventListener('install',()=>self.skipWaiting());\nself.addEventListener('activate',e=>e.waitUntil(clients.claim()));\nself.addEventListener('push',e=>{\n  let d={};try{d=e.data.json()||{}}catch{}\n  const tag=typeof d.id==='string'&&/^[a-f0-9-]{36}$/.test(d.id)?d.id:'chronomed-pilot';\n  e.waitUntil(self.registration.showNotification('ChronoMed',{body:'Tenés un recordatorio de prueba.',tag}));\n});\nself.addEventListener('notificationclick',e=>{\n  e.notification.close();e.waitUntil(clients.matchAll({type:'window'}).then(cs=>{\n    const c=cs.find(w=>w.url===self.location.origin+'/');\n    return c?c.focus():clients.openWindow('/');\n  }));\n});";
const icon = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 192 192\"><rect width=\"192\" height=\"192\" rx=\"35\" fill=\"#1a56db\"/><circle cx=\"96\" cy=\"96\" r=\"57\" fill=\"none\" stroke=\"white\" stroke-width=\"12\"/><path d=\"M96 55v43l28 20\" stroke=\"white\" fill=\"none\" stroke-width=\"12\"/></svg>";
import {createServer} from 'node:http';
import {createHash, timingSafeEqual, randomUUID} from 'node:crypto';
import {fileURLToPath} from 'node:url';

export function canSend(j, now) {
  return j.state==='queued' && now>=j.at && now<j.at+60_000;
}
function validate(s) {
  try {
    const {endpoint, keys:{p256dh,auth}}=s, u=new URL(endpoint);
    const accepted=['web.push.apple.com','fcm.googleapis.com','updates.push.services.mozilla.com'];
    if(u.protocol!=='https:'||u.port||u.username||u.password||u.hash||endpoint.length>2048||
      !(accepted.includes(u.hostname)||u.hostname.endsWith('.push.apple.com'))||
      !/^[A-Za-z0-9_-]{87}$/.test(p256dh)||!/^[A-Za-z0-9_-]{22}$/.test(auth))return null;
    return {endpoint,keys:{p256dh,auth}};
  } catch {return null;}
}
const hash=s=>createHash('sha256').update(s).digest();
export function makePilot({origin,code,key,push,now=Date.now,store=null}){
  const jobs=store?store.load():new Map();
  // If a process stopped after claiming a send, delivery is unknown. Never resend it blindly.
  let repaired=false;
  for(const [id,j] of jobs) if(j.state==='sending'){
    jobs.set(id,{...j,state:'uncertain'});repaired=true;
  }
  if(repaired)store?.save(jobs);
  function transact(id, val){
    const prior=jobs.get(id);
    if(val===undefined)jobs.delete(id);else jobs.set(id,val);
    try{store?.save(jobs);}
    catch{if(prior===undefined)jobs.delete(id);else jobs.set(id,prior);throw new Error('Queue unavailable');}
  }
  function prune(){for(const [id,j] of jobs) if(j.state!=='sending'&&now()>j.at+900000)transact(id,undefined);}
  async function tick(){
    prune();
    for(const [id,j] of Array.from(jobs.entries())){
      if(jobs.get(id)!==j||j.state!=='queued'||now()<j.at)continue;
      const {sub,...safe}=j;
      if(!canSend(j,now())){transact(id,{...safe,state:'expired'});continue;}
      transact(id,{...safe,state:'sending'});
      let result, status;
      try{
        await push(sub,j.id,Math.max(1,60-Math.ceil((now()-j.at)/1000)));
        result='accepted';
      }catch(err){
        const n=Number(err?.statusCode);
        if(Number.isInteger(n)&&n>=400&&n<=599)status=n;
        result=status?'failed':'uncertain';
      }
      transact(id,{...safe,state:result,code:status});
      console.info('chronomed-pilot: push '+result,status??'');
    }
  }
  const server=createServer(async(req,res)=>{
    const out=(n,data,type='application/json')=>{
      res.writeHead(n,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
       'Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'self'; script-src 'self'; frame-ancestors 'none'; base-uri 'none'"});
      res.end(type==='application/json'?JSON.stringify(data):data);
    };
    const p=req.url;
    if(req.method==='GET'){
      if(p==='/')return out(200,html,'text/html');
      if(p==='/ui.js')return out(200,ui,'text/javascript');
      if(p==='/sw.js')return out(200,sw,'text/javascript');
      if(p==='/icon.svg')return out(200,icon,'image/svg+xml');
      if(p==='/key')return out(200,{key});
      if(p==='/manifest.json')return out(200,{name:'ChronoMed: prueba',short_name:'CM prueba',start_url:'/',scope:'/',id:'/cm-pilot',display:'standalone',icons:[{src:'/icon.svg',sizes:'any',type:'image/svg+xml'}]});
    }
    if(req.method!=='POST'||!['/status','/cancel','/schedule'].includes(p))return out(404,{error:'No encontrado'});
    if(req.headers.origin!==origin||!req.headers['content-type']?.startsWith('application/json')||
       !timingSafeEqual(hash(req.headers['x-pilot-code']||''),hash(code)))return out(403,{error:'Código u origen incorrecto'});
    try{
      let n=0;const buf=[];
      for await(const c of req){n+=c.length;if(n>4096)return out(413,{error:'Solicitud demasiado grande'});buf.push(c);}
      const b=JSON.parse(Buffer.concat(buf)),sub=validate(b.sub);
      if(!sub)return out(400,{error:'Suscripción inválida'});
      prune();
      const id=hash(JSON.stringify(sub)).toString('hex');
      let j=jobs.get(id);
      if(p==='/cancel'&&['sending','accepted','uncertain'].includes(j?.state))return out(409,{error:'El aviso ya salió o está saliendo; no se puede retirar.'});
      if(p==='/cancel'&&j?.state==='queued'){
        const {sub:removed,...safe}=j;j={...safe,state:'cancelled'};transact(id,j);
      }
      if(p==='/schedule'){
        if(j?.state==='sending')return out(409,{error:'El envío ya empezó'});
        const t=now();
        if(b.at===undefined&&(!Number.isInteger(b.seconds)||b.seconds<30||b.seconds>600))return out(400,{error:'Elegí entre 30 y 600 segundos'});
        const at=b.at===undefined?t+b.seconds*1000:b.at;
        if(!Number.isSafeInteger(at)||at<t+30_000||at>t+600_000)return out(400,{error:'Elegí un horario de prueba entre 30 segundos y 10 minutos desde ahora.'});
        if((!j&&jobs.size>=20)||(j&&now()-j.changed<3000))return out(429,{error:'Esperá antes de programar de nuevo'});
        j={state:'queued',at,changed:t,sub,id:randomUUID()};transact(id,j);
      }
      return out(200,j?{state:j.state,at:j.at,code:j.code}:{state:'empty'});
    }catch(err){
      if(err.message==='Queue unavailable')return out(503,{error:'No se guardó el cambio; revisá el estado del aviso.'});
      return out(400,{error:'Solicitud inválida'});
    }
  });
  return {server,tick};
}

async function main(){
  const {PILOT_ORIGIN:origin,PILOT_CODE:code,VAPID_PUBLIC_KEY:key,VAPID_PRIVATE_KEY:secret,VAPID_SUBJECT:subject,PILOT_QUEUE_FILE,PILOT_QUEUE_KEY,PORT='8080'}=process.env;
  if(!origin||new URL(origin).origin!==origin||!origin.startsWith('https://')||!code||code.length<20||!key||!secret||!subject)throw Error('Configure dedicated HTTPS PILOT_ORIGIN, random PILOT_CODE (20+), and VAPID credentials.');
  const wp=(await import('web-push')).default;
  wp.setVapidDetails(subject,key,secret);
  if(Boolean(PILOT_QUEUE_FILE)!==Boolean(PILOT_QUEUE_KEY))throw Error('Configure both queue settings or neither.');
  const store=PILOT_QUEUE_FILE?fileQueue(PILOT_QUEUE_FILE,PILOT_QUEUE_KEY):null;
  const p=makePilot({origin,code,key,store,push:(s,id,TTL)=>wp.sendNotification(s,JSON.stringify({id}),{TTL,urgency:'high',timeout:8000})});
  let running=false;
  setInterval(async()=>{
    if(running)return;
    running=true;
    try{await p.tick();}
    catch{console.error('chronomed-pilot: queue unavailable');}
    finally{running=false;}
  },1000);
  p.server.listen(Number(PORT));
}
if(process.argv[1]===fileURLToPath(import.meta.url))await main();

export {html,ui,sw,icon};
