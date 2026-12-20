import {CALENDAR_SCOPE} from './google-calendar-projection.mjs';
const enc=new TextEncoder(),dec=new TextDecoder();
const auth='https://accounts.google.com/o/oauth2/v2/auth',token='https://oauth2.googleapis.com/token';
const callback='https://mcqknmqhtmihegmifuka.supabase.co/functions/v1/cithela-google-calendar-callback';
export const CALENDAR_CALLBACK=callback;
const b64=bytes=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
function unb64(s){if(typeof s!=='string'||!/^[A-Za-z0-9_-]+$/.test(s))throw Error('invalid_ciphertext');return Uint8Array.from(atob(s.replaceAll('-','+').replaceAll('_','/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0))}
const digest=async s=>b64(new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(s))));
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const scopeMatches=s=>typeof s==='string'&&s.trim()===CALENDAR_SCOPE;
const random=()=>b64(crypto.getRandomValues(new Uint8Array(32)));
function config(c){return typeof c?.clientId==='string'&&/^[a-z0-9._-]+\.apps\.googleusercontent\.com$/i.test(c.clientId)&&typeof c.clientSecret==='string'&&c.clientSecret.length>=12}
function context(c,purpose){if(!uuid.test(c?.actorId||'')||!uuid.test(c.tenantId||'')||!uuid.test(c.resourceId||'')||!uuid.test(c.connectionId||''))throw Error('invalid_context');return enc.encode(['cithela-calendar-v1',purpose,c.actorId,c.tenantId,c.resourceId,c.connectionId].map(x=>x.toLowerCase()).join('|'))}
async function key(secret){const bytes=unb64(secret);if(bytes.length!==32)throw Error('invalid_encryption_key');return crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['encrypt','decrypt'])}
export async function sealCalendarSecret(value,secret,c,purpose){
 if(typeof value!=='string'||value.length===0||value.length>8192)throw Error('invalid_secret');
 const iv=crypto.getRandomValues(new Uint8Array(12));const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:context(c,purpose),tagLength:128},await key(secret),enc.encode(value));
 return 'v1.'+b64(iv)+'.'+b64(new Uint8Array(encrypted));
}
export async function openCalendarSecret(value,secret,c,purpose){
 const parts=typeof value==='string'?value.split('.'):[];
 if(parts.length!==3||parts[0]!=='v1')throw Error('invalid_ciphertext');
 const iv=unb64(parts[1]);if(iv.length!==12)throw Error('invalid_ciphertext');
 const bytes=await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:context(c,purpose),tagLength:128},await key(secret),unb64(parts[2]));return dec.decode(bytes);
}
// Persist only stateHash and sealed verifier on server, along with actor/tenant/resource,
// connection ID, expiry and single-use consumption. No session token in redirect.
export async function startCalendarAuthorization({settings,context:c,encryptionKey}={}){
 if(!config(settings))throw Error('oauth_not_configured');
 const state=random(),verifier=random(),challenge=await digest(verifier);
 const url=new URL(auth);
 for(const [k,v] of Object.entries({client_id:settings.clientId,redirect_uri:callback,response_type:'code',scope:CALENDAR_SCOPE,access_type:'offline',prompt:'consent select_account',include_granted_scopes:'false',state,code_challenge:challenge,code_challenge_method:'S256'}))url.searchParams.set(k,v);
 return {authorizationUrl:url.toString(),stateHash:await digest(state),sealedVerifier:await sealCalendarSecret(verifier,encryptionKey,c,'pkce')};
}
export async function hashCalendarState(state){if(typeof state!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(state))throw Error('invalid_state');return digest(state)}
export async function exchangeCalendarCode({settings,context:c,encryptionKey,sealedVerifier,code,request}={}){
 if(!config(settings)||typeof code!=='string'||code.length<1||code.length>2048||typeof request!=='function')return {ok:false,code:'invalid_exchange'};
 try{
  const verifier=await openCalendarSecret(sealedVerifier,encryptionKey,c,'pkce');
  const body=new URLSearchParams({client_id:settings.clientId,client_secret:settings.clientSecret,redirect_uri:callback,grant_type:'authorization_code',code,code_verifier:verifier});
  const response=await request(token,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:body.toString()});
  if(!response.ok)return {ok:false,code:'authorization_failed'};
  const r=await response.json();
  if(!scopeMatches(r.scope)||typeof r.access_token!=='string'||!r.access_token||typeof r.refresh_token!=='string'||!r.refresh_token||r.token_type?.toLowerCase()!=='bearer')return {ok:false,code:'calendar_scope_or_offline_access_missing'};
  return {ok:true,accessToken:r.access_token,sealedRefreshToken:await sealCalendarSecret(r.refresh_token,encryptionKey,c,'refresh')};
 }catch{return {ok:false,code:'authorization_unavailable'}}
}
export async function createPrivateCalendar({accessToken,request}={}){
 if(typeof accessToken!=='string'||!accessToken||typeof request!=='function')return {ok:false,code:'calendar_token_missing'};
 try{
  const r=await request('https://www.googleapis.com/calendar/v3/calendars',{method:'POST',headers:{Authorization:'Bearer '+accessToken,'Content-Type':'application/json'},body:JSON.stringify({summary:'CITHELA · Turnos'})});
  if(!r.ok)return {ok:false,code:'calendar_create_review'};
  const item=await r.json();
  if(typeof item.id!=='string'||item.id.length>512||!/^[a-z0-9._%+-]+@group\.calendar\.google\.com$/i.test(item.id))return {ok:false,code:'calendar_identity_review'};
  return {ok:true,calendarId:item.id};
 }catch{return {ok:false,code:'calendar_creation_unknown'}}
}
