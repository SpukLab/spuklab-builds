import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL('./'+name,import.meta.url),'utf8');
const html=read('index.html'),booking=read('reservar.html');
function between(text,start,end){const a=text.indexOf(start),b=text.indexOf(end,a);assert.ok(a>=0&&b>a);return text.slice(a,b);}
test('Google booking name is editable and filled once per verified identity',()=>{
 const field={value:''};
 const fn=new Function('$','let prefilledIdentity=null;'+between(booking,'function prefillGoogleName(user){','async function authRefresh(){')+';return prefillGoogleName')(()=>field);
 fn({id:'email',app_metadata:{provider:'email'},user_metadata:{name:'Ignored'}});assert.equal(field.value,'');
 const google={id:'google',app_metadata:{provider:'google'},user_metadata:{full_name:'  Test   Person  '}};
 fn(google);assert.equal(field.value,'Test Person');field.value='Edited';fn(google);assert.equal(field.value,'Edited');
 field.value='';fn(google);assert.equal(field.value,'');
 fn({id:'other',identities:[{provider:'google'}],user_metadata:{name:'A'.repeat(120)}});assert.equal(field.value.length,100);
 assert.match(booking,/session=.*email_confirmed_at.*if\(session\)prefillGoogleName\(session.user\)/);
});
test('general OAuth uses fixed role-specific app return targets',async()=>{
 const requests=[];
 const auth={signInWithOAuth:async options=>{requests.push(options);return {error:null};}};
 const fn=new Function('getClient','CITHELA_PUBLIC_URL',between(html,'  async function signInGoogle(target){','  async function signUp(email,password){')+';return signInGoogle')(async()=>({auth}),'https://example.invalid/cithela/');
 await fn('paciente');await fn('medico');
 assert.equal(requests[0].provider,'google');
 assert.equal(requests[0].options.redirectTo,'https://example.invalid/cithela/?returnTo=patient');
 assert.equal(requests[1].options.redirectTo,'https://example.invalid/cithela/?returnTo=professional');
 await assert.rejects(fn('https://evil.invalid'),/invalid_role/);assert.equal(requests.length,2);
});
test('patient OAuth return cannot open or provision a professional workspace',async()=>{
 const resume=between(html,'const CITHELA_RETURN_PROFESSIONAL=','function professionalShowPilotSignUp(){');
 const field={value:''},calls=[];
 const cloud={state:()=>({signedIn:true,email:'test@example.invalid',membership:{role:'owner'},tenant:{id:'test'}})};
 const fn=new Function('URLSearchParams','location','CithelaCloud','setRole','patientEnter','$','pendingPatientInvite','CITHELA_INVITE_FROM_LINK',resume+';return resumeCloudSession')(
 URLSearchParams,{search:'?returnTo=patient'},cloud,x=>calls.push(x),async()=>calls.push('patientEnter'),()=>field,()=>false,false);
 await fn();assert.deepEqual(calls,['paciente','patientEnter']);assert.equal(field.value,'test@example.invalid');
 assert.match(resume,/if\(restored.signedIn&&restored.membership&&restored.tenant\)/);
});
test('Google login preserves invitations and can fall back to email',()=>{
 assert.match(html,/id="patient-google-entry" hidden/);
 assert.match(html,/id="professional-google-entry" hidden/);
 assert.match(html,/entry.hidden=!generalGoogleAvailable\|\|Boolean\(session.signedIn\)\|\|invitation/);
 assert.match(html,/pendingPatientInvite\(\)\|\|CITHELA_INVITE_FROM_LINK\|\|\$\('l-patient-invite'\)\?\.value.trim\(\)\|\|target!==role/);
 assert.match(html,/generalGoogleBusy=false;renderGeneralGoogleEntry\(\)/);
});
