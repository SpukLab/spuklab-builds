import {createClient} from 'npm:@supabase/supabase-js@2.117.2';
import {handleCalendarConnection} from '../../integrations/google-calendar-connection-handler.mjs';
const env=(name:string)=>Deno.env.get(name)?.trim()||'';
Deno.serve(async(req:Request)=>{
 const enabled=env('CITHELA_GOOGLE_CALENDAR_PILOT_ENABLED')==='true';
 let key='';try{key=JSON.parse(env('SUPABASE_SECRET_KEYS')||'{}').default||''}catch{}
 key=key||env('SUPABASE_SERVICE_ROLE_KEY');
 const db=enabled&&key&&env('SUPABASE_URL')?createClient(env('SUPABASE_URL'),key,{auth:{persistSession:false,autoRefreshToken:false}}):null;
 return handleCalendarConnection(req,{
  enabled:!!db,allowedActor:env('CITHELA_GOOGLE_CALENDAR_PILOT_OWNER_ID'),
  syncEnabled:env('CITHELA_GOOGLE_CALENDAR_SYNC_PILOT_ENABLED')==='true',
  allowedTenant:env('CITHELA_GOOGLE_CALENDAR_PILOT_TENANT_ID'),allowedResource:env('CITHELA_GOOGLE_CALENDAR_PILOT_RESOURCE_ID'),
  settings:{clientId:env('CITHELA_GOOGLE_CALENDAR_CLIENT_ID'),clientSecret:env('CITHELA_GOOGLE_CALENDAR_CLIENT_SECRET')},
  encryptionKey:env('CITHELA_GOOGLE_CALENDAR_ENCRYPTION_KEY'),
  async user(jwt:string){if(!db)return null;const {data,error}=await db.auth.getUser(jwt);return error||!data.user?null:{id:data.user.id,emailConfirmed:!!data.user.email_confirmed_at}},
  async rpc(name:string,args:Record<string,unknown>){if(!db)throw Error('unavailable');const {data,error}=await db.rpc(name,args);if(error)throw Error('unavailable');return data},
  async request(url:string,options:RequestInit){
   const u=new URL(url);
   const calendarEvent=u.origin==='https://www.googleapis.com'&&/^\/calendar\/v3\/calendars\/[A-Za-z0-9._%+-]+\/events(?:\/[a-v0-9]{5,1024})?$/.test(u.pathname)&&(!u.search||u.search==='?sendUpdates=none');
   if(!['https://oauth2.googleapis.com/token','https://oauth2.googleapis.com/revoke','https://www.googleapis.com/calendar/v3/calendars'].includes(url)&&!calendarEvent)throw Error('invalid_endpoint');
   return fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(10000)});
  }
 });
});
