import test from 'node:test';
import assert from 'node:assert/strict';
import {startCalendarAuthorization,hashCalendarState,openCalendarSecret,sealCalendarSecret,exchangeCalendarCode,createPrivateCalendar,CALENDAR_CALLBACK} from './google-calendar-oauth.mjs';
import {CALENDAR_SCOPE} from './google-calendar-projection.mjs';
const settings={clientId:'test.apps.googleusercontent.com',clientSecret:'fake-secret-only-for-tests'};
const encryptionKey='AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const context={actorId:id(1),tenantId:id(2),resourceId:id(3),connectionId:id(4)};
test('OAuth requests only app-created calendar scope, fixed callback, PKCE and offline access',async()=>{
 const a=await startCalendarAuthorization({settings,context,encryptionKey});
 const u=new URL(a.authorizationUrl);assert.equal(u.origin,'https://accounts.google.com');
 assert.equal(u.searchParams.get('scope'),CALENDAR_SCOPE);
 assert.equal(u.searchParams.get('redirect_uri'),CALENDAR_CALLBACK);
 assert.equal(u.searchParams.get('code_challenge_method'),'S256');assert.equal(u.searchParams.get('access_type'),'offline');
 assert.equal(await hashCalendarState(u.searchParams.get('state')),a.stateHash);
 const verifier=await openCalendarSecret(a.sealedVerifier,encryptionKey,context,'pkce');assert.equal(await hashCalendarState(verifier),u.searchParams.get('code_challenge'));
 assert.ok(!a.authorizationUrl.includes(settings.clientSecret));assert.ok(!JSON.stringify(a).includes(verifier));
});
test('encrypted token is bound to owner, connection, tenant and secret purpose',async()=>{
 const value=await sealCalendarSecret('refresh-token',encryptionKey,context,'refresh');
 assert.equal(await openCalendarSecret(value,encryptionKey,context,'refresh'),'refresh-token');
 await assert.rejects(openCalendarSecret(value,encryptionKey,{...context,tenantId:id(9)},'refresh'));
 await assert.rejects(openCalendarSecret(value,encryptionKey,context,'pkce'));
});
test('code exchange validates exact grant, encrypts refresh token and rejects missing refresh',async()=>{
 const a=await startCalendarAuthorization({settings,context,encryptionKey});
 const f={settings,context,encryptionKey,sealedVerifier:a.sealedVerifier,code:'test-code'};
 const request=async(url,o)=>{assert.equal(url,'https://oauth2.googleapis.com/token');assert.equal(o.method,'POST');assert.equal(new URLSearchParams(o.body).get('redirect_uri'),CALENDAR_CALLBACK);return {ok:true,json:async()=>({scope:CALENDAR_SCOPE,access_token:'access',refresh_token:'refresh',token_type:'Bearer'})}};
 const r=await exchangeCalendarCode({...f,request});assert.equal(r.ok,true);assert.equal(await openCalendarSecret(r.sealedRefreshToken,encryptionKey,context,'refresh'),'refresh');
 for(const patch of [{scope:CALENDAR_SCOPE+' https://www.googleapis.com/auth/calendar'},{refresh_token:undefined}]){
  const result=await exchangeCalendarCode({...f,request:async()=>({ok:true,json:async()=>({scope:CALENDAR_SCOPE,access_token:'access',refresh_token:'refresh',token_type:'Bearer',...patch})})});assert.equal(result.ok,false);assert.equal(result.accessToken,undefined)
 }
});
test('new calendar uses fixed endpoint and no patient information',async()=>{
 const result=await createPrivateCalendar({accessToken:'access',request:async(url,o)=>{assert.equal(url,'https://www.googleapis.com/calendar/v3/calendars');assert.deepEqual(JSON.parse(o.body),{summary:'CITHELA · Turnos'});return {ok:true,json:async()=>({id:'new@group.calendar.google.com'})}}});
 assert.deepEqual(result,{ok:true,calendarId:'new@group.calendar.google.com'});
});
