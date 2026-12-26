import {createClient} from 'npm:@supabase/supabase-js@2.117.2';
import {handleCalendarScheduled} from '../../integrations/google-calendar-scheduled.mjs';
const env=(name:string)=>Deno.env.get(name)?.trim()||'';
Deno.serve(async(req:Request)=>{
 const enabled=['CITHELA_GOOGLE_CALENDAR_PILOT_ENABLED','CITHELA_GOOGLE_CALENDAR_SYNC_PILOT_ENABLED','CITHELA_GOOGLE_CALENDAR_AUTO_PILOT_ENABLED'].every(n=>env(n)==='true');
 let key='';try{key=JSON.parse(env('SUPABASE_SECRET_KEYS')||'{}').default||''}catch{}
 key=key||env('SUPABASE_SERVICE_ROLE_KEY');
 const db=enabled&&key&&env('SUPABASE_URL')?createClient(env('SUPABASE_URL'),key,{auth:{persistSession:false,autoRefreshToken:false}}):null;
 return handleCalendarScheduled(req,{enabled:!!db,secret:env('CITHELA_GOOGLE_CALENDAR_CRON_SECRET'),
  actorId:env('CITHELA_GOOGLE_CALENDAR_PILOT_OWNER_ID'),tenantId:env('CITHELA_GOOGLE_CALENDAR_PILOT_TENANT_ID'),resourceId:env('CITHELA_GOOGLE_CALENDAR_PILOT_RESOURCE_ID'),
  settings:{clientId:env('CITHELA_GOOGLE_CALENDAR_CLIENT_ID'),clientSecret:env('CITHELA_GOOGLE_CALENDAR_CLIENT_SECRET')},
  encryptionKey:env('CITHELA_GOOGLE_CALENDAR_ENCRYPTION_KEY'),
  async rpc(name:string,args:Record<string,unknown>){if(!db)throw Error('unavailable');const {data,error}=await db.rpc(name,args);if(error)throw Error('unavailable');return data},
  async request(url:string,options:RequestInit){
   const u=new URL(url);
   const event=u.origin==='https://www.googleapis.com'&&/^\/calendar\/v3\/calendars\/[A-Za-z0-9._%+-]+\/events(?:\/[a-v0-9]{5,1024})?$/.test(u.pathname)&&(!u.search||u.search==='?sendUpdates=none');
   if(url!=='https://oauth2.googleapis.com/token'&&!event)throw Error('invalid_endpoint');
   return fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(10000)});
  }
 });
});
