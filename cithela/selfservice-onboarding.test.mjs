import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import vm from 'node:vm';
const source=readFileSync(new URL('./commercial/selfservice-onboarding.js',import.meta.url),'utf8');
const flush=async()=>{await new Promise(setImmediate);await new Promise(setImmediate)};
async function panel({available=true,session=null,resumeCode=null,admitError=null,testMode=false,testAuthorized=false,googleEnabled=false,googleError=false,captchaWait=null,resumeWait=null,ref='',claimError=false,termsVersion='selfservice-trial-20261226'}={}){
 const nodes=new Map(),calls=[],n=id=>{if(!nodes.has(id))nodes.set(id,{value:'',hidden:false,disabled:false,textContent:'',checked:false,events:{},attributes:{},setAttribute(name,value){this.attributes[name]=value},removeAttribute(name){delete this.attributes[name]},addEventListener(name,fn){this.events[name]=fn}});return nodes.get(id)};
 let authCallback;
 const client={rpc:async(name,args)=>{calls.push([name,args]);return claimError?{error:Error('offline')}:{data:{ok:true,code:'attributed'}}},auth:{getSession:async()=>({data:{session}}),onAuthStateChange(callback){authCallback=callback},signUp:async input=>{calls.push(['signup',input]);return {data:{session:null},error:null}},verifyOtp:async input=>{calls.push(['verify-email',input]);return {data:{session:{user:{email:input.email,email_confirmed_at:'now'}}}}},signOut:async()=>({}),signInWithOAuth:async input=>{calls.push(['google',input]);return {error:googleError?Error('oauth_failed'):null}},signInWithPassword:async()=>({data:{session}})},functions:{invoke:async(_name,{body})=>{
  calls.push([body.action,body.payload]);if(body.action==='test_status')return testAuthorized?{data:{ok:true,code:'available',terms_version:termsVersion,sitekey:'public-key'}}:{data:{ok:false,code:'admissions_closed'}};if(body.action==='resume'){if(resumeWait)await resumeWait;return resumeCode?{data:{ok:true,code:resumeCode}}:{data:{ok:false,code:'no_pending_admission'}};}
  if(admitError)return {error:{context:{json:async()=>({code:admitError})}}};return {data:{ok:true,code:'grant_ready'}};
 }}};
 const locations=[];const context={document:{getElementById:n},window:{supabase:{createClient:()=>client},CithelaAuthCaptcha:{wrap(){},config:async()=>({required:true,sitekey:'public-key'}),token:async()=>{calls.push(['captcha']);if(captchaWait)await captchaWait;return 'fresh-admission-token'}},location:{search:testMode?'?prueba=1':ref?'?ref='+encodeURIComponent(ref):'',assign:url=>locations.push(url)}},fetch:async url=>url.endsWith('/auth/v1/settings')?{ok:true,json:async()=>({external:{google:googleEnabled}})}:({ok:available,json:async()=>available?{ok:true,code:'available',terms_version:termsVersion,sitekey:'public-key'}:{ok:false,code:'capacity_reached'}}),AbortSignal,setTimeout,URLSearchParams};
 vm.runInNewContext(source,context);await flush();return {n,calls,locations,emit:newSession=>authCallback('SIGNED_IN',newSession)};
}
test('no account creation when capacity is unavailable; existing login remains usable',async()=>{const p=await panel({available:false});assert.equal(p.n('create').disabled,true);assert.equal(p.n('login').disabled,false);await p.n('register').events.submit({preventDefault(){}});assert.equal(p.calls.length,0)});
test('previously granted users can finish onboarding even after the pool fills',async()=>{const p=await panel({available:false,session:{user:{email:'test@invalid.example',email_confirmed_at:'now'}},resumeCode:'grant_ready'});assert.equal(p.n('continue').hidden,false);assert.equal(p.n('activate').hidden,true);p.n('continue').events.click();assert.match(p.locations[0],/pilotTenant=1$/)});
test('signup confirmation returns to the selfservice page and does not issue any invitation',async()=>{const p=await panel();p.n('email').value='test@invalid.example';p.n('password').value='example-password';p.n('confirm').value='example-password';await p.n('register').events.submit({preventDefault(){}});assert.equal(p.calls[0][0],'signup');assert.match(p.calls[0][1].options.emailRedirectTo,/alta-autoservicio.html$/);assert.equal(p.calls.length,1);assert.equal(p.n('password').value,'')});
test('admission requires consent and a new security token, then uses the established bootstrap page',async()=>{const p=await panel({session:{user:{email:'test@invalid.example',email_confirmed_at:'now'}}});await p.n('activate').events.click();assert.ok(!p.calls.some(c=>c[0]==='admit'));p.n('accept-terms').checked=true;await p.n('activate').events.click();const payload=p.calls.find(c=>c[0]==='admit')[1];assert.equal(payload.captchaToken,'fresh-admission-token');assert.equal(payload.terms_version,'selfservice-trial-20261226');assert.match(p.locations[0],/pilotTenant=1$/)});
test('HTTP 429 preserves the quota explanation instead of a generic connection error',async()=>{const p=await panel({session:{user:{email:'test@invalid.example',email_confirmed_at:'now'}},admitError:'capacity_reached'});p.n('accept-terms').checked=true;await p.n('activate').events.click();assert.match(p.n('status').textContent,/cupo de pruebas/);assert.equal(p.locations.length,0)});

test('QA query only opens the account form; authorization is obtained after verified login',async()=>{const p=await panel({available:false,testMode:true});assert.equal(p.n('create').disabled,false);assert.equal(p.n('activate').disabled,true);assert.equal(p.locations.length,0)});
test('verified tester receives availability while public registration stays closed',async()=>{const p=await panel({available:false,session:{user:{email:'qa@invalid.example',email_confirmed_at:'now'}},testAuthorized:true});assert.equal(p.n('activate').disabled,false);assert.match(p.n('availability').textContent,/Prueba controlada autorizada/)});

test('switching an existing session restores the controlled test registration form',async()=>{const p=await panel({available:false,testMode:true,session:{user:{email:'existing@invalid.example',email_confirmed_at:'now'}}});assert.equal(p.n('create').disabled,true);await p.n('switch').events.click();assert.equal(p.n('register').hidden,false);assert.equal(p.n('create').disabled,false);assert.equal(p.n('activate').disabled,true);assert.match(p.n('availability').textContent,/Registro de prueba/);assert.ok(!p.calls.some(c=>c[0]==='signup'||c[0]==='admit'))});

test('email code verification uses Auth and then checks server admission',async()=>{const p=await panel({available:false,testAuthorized:true});p.n('email').value='QA@invalid.example';p.n('email-code').value='123456';await p.n('verify-email-code').events.click();const c=p.calls.find(c=>c[0]==='verify-email');assert.equal(c[1].type,'email');assert.equal(c[1].email,'qa@invalid.example');assert.equal(p.n('email-code').value,'');assert.equal(p.n('activate').disabled,false)});

test('Google enrollment remains unavailable when provider or admissions are closed',async()=>{
 const disabled=await panel({googleEnabled:false});
 assert.equal(disabled.n('google-entry').hidden,true);
 await disabled.n('google-login').events.click();assert.equal(disabled.calls.length,0);
 const closed=await panel({available:false,googleEnabled:true});
 assert.equal(closed.n('google-entry').hidden,true);
 await closed.n('google-login').events.click();assert.equal(closed.calls.length,0);
});
test('Google enrollment returns to the same onboarding screen and does not grant a trial',async()=>{
 const p=await panel({googleEnabled:true});
 assert.equal(p.n('google-entry').hidden,false);
 await p.n('google-login').events.click();
 assert.equal(p.calls[0][0],'google');
 assert.equal(p.calls[0][1].provider,'google');
 assert.match(p.calls[0][1].options.redirectTo,/alta-autoservicio\.html$/);
 assert.equal(p.calls.length,1);assert.equal(p.locations.length,0);
});
test('controlled QA mode survives Google OAuth and still needs server authorization',async()=>{
 const p=await panel({available:false,testMode:true,googleEnabled:true});
 await p.n('google-login').events.click();
 assert.match(p.calls.find(c=>c[0]==='google')[1].options.redirectTo,/alta-autoservicio\.html\?prueba=1$/);
 const returned=await panel({available:false,testMode:true,googleEnabled:true,session:{user:{email:'qa@invalid.example',email_confirmed_at:'now'}}});
 assert.equal(returned.n('activate').disabled,true);assert.equal(returned.n('google-entry').hidden,true);
 await returned.n('activate').events.click();assert.ok(!returned.calls.some(c=>c[0]==='admit'));
});
test('verified Google session still needs terms consent and fresh admission CAPTCHA',async()=>{
 const p=await panel({googleEnabled:true,session:{user:{email:'google@invalid.example',email_confirmed_at:'now',app_metadata:{provider:'google'}}}});
 assert.equal(p.n('google-entry').hidden,true);
 await p.n('activate').events.click();assert.ok(!p.calls.some(c=>c[0]==='admit'));
 p.n('accept-terms').checked=true;await p.n('activate').events.click();
 assert.equal(p.calls.find(c=>c[0]==='admit')[1].captchaToken,'fresh-admission-token');
});
test('OAuth error leaves email registration enabled',async()=>{
 const p=await panel({googleEnabled:true,googleError:true});
 await p.n('google-login').events.click();
 assert.match(p.n('status').textContent,/continuá con tu correo/);
 assert.equal(p.n('create').disabled,false);assert.equal(p.n('login').disabled,false);
});

test('verified Google registration shows only the next step; switch resets prior consent',async()=>{
 const p=await panel({available:false,testMode:true,testAuthorized:true,googleEnabled:true,session:{user:{email:'qa@invalid.example',email_confirmed_at:'now'}}});
 assert.equal(p.n('account-card').hidden,true);
 assert.equal(p.n('connected').hidden,false);
 assert.equal(p.n('progress-trial').attributes['aria-current'],'step');
 assert.equal(p.n('trial-terms').hidden,false);
 p.n('accept-terms').checked=true;
 await p.n('switch').events.click();
 assert.equal(p.n('account-card').hidden,false);
 assert.equal(p.n('connected').hidden,true);
 assert.equal(p.n('accept-terms').checked,false);
 assert.equal(p.n('progress-account').attributes['aria-current'],'step');
});
test('already admitted account sees continuation instead of repeating trial consent',async()=>{
 const p=await panel({session:{user:{email:'qa@invalid.example',email_confirmed_at:'now'}},resumeCode:'grant_ready'});
 assert.equal(p.n('trial-terms').hidden,true);
 assert.equal(p.n('continue').hidden,false);
 assert.equal(p.n('connected-title').textContent,'Tu prueba está autorizada');
});

test('changing account while admission CAPTCHA is pending cannot submit old consent',async()=>{
 let release;const captchaWait=new Promise(resolve=>{release=resolve});
 const a={user:{id:'a',email:'a@invalid.example',email_confirmed_at:'now'}};
 const b={user:{id:'b',email:'b@invalid.example',email_confirmed_at:'now'}};
 const p=await panel({session:a,captchaWait});
 p.n('accept-terms').checked=true;
 const pending=p.n('activate').events.click();
 assert.ok(p.calls.some(c=>c[0]==='captcha'));
 p.emit(b);release();await pending;await flush();
 assert.equal(p.n('accept-terms').checked,false);
 assert.ok(!p.calls.some(c=>c[0]==='admit'));
 assert.equal(p.locations.length,0);
});
test('account change clears continuation from the previous identity synchronously',async()=>{
 const a={user:{id:'a',email:'a@invalid.example',email_confirmed_at:'now'}};
 const p=await panel({session:a,resumeCode:'grant_ready'});
 assert.equal(p.n('continue').hidden,false);
 p.emit(null);
 assert.equal(p.n('continue').hidden,true);
 p.n('continue').events.click();
 assert.equal(p.locations.length,0);
 await flush();
});

test('closed signup hides creation controls and explains the restriction without preventing existing login',async()=>{const p=await panel({available:false});assert.equal(p.n('create').hidden,true);assert.equal(p.n('confirmation-fields').hidden,true);assert.equal(p.n('registration-note').hidden,false);assert.match(p.n('registration-note').textContent,/cupos/);assert.equal(p.n('login').disabled,false);assert.equal(p.n('retry').hidden,false)});
test('password feedback updates while typing and invalid signup never calls Auth',async()=>{const p=await panel();p.n('email').value='test@invalid.example';p.n('password').value='example-password';p.n('confirm').value='wrong';p.n('confirm').events.input();assert.match(p.n('password-hint').textContent,/no coinciden/);await p.n('register').events.submit({preventDefault(){}});assert.equal(p.calls.length,0);p.n('confirm').value='example-password';p.n('confirm').events.input();assert.match(p.n('password-hint').textContent,/coinciden/);assert.equal(p.n('create').hidden,false);assert.equal(p.n('retry').hidden,true)});
test('controlled email signup preserves test route without granting an admission',async()=>{const p=await panel({available:false,testMode:true});p.n('email').value='qa@invalid.example';p.n('password').value='example-password';p.n('confirm').value='example-password';await p.n('register').events.submit({preventDefault(){}});assert.match(p.calls[0][1].options.emailRedirectTo,/alta-autoservicio\.html\?prueba=1$/);assert.equal(p.calls.length,1)});

test('password visibility is independent, accessible and resets on signup',async()=>{const p=await panel();p.n('password').value='example-password';p.n('confirm').value='example-password';p.n('email').value='qa@invalid.example';p.n('toggle-password').events.click();assert.equal(p.n('password').type,'text');assert.equal(p.n('toggle-password').attributes['aria-pressed'],'true');assert.notEqual(p.n('confirm').type,'text');p.n('toggle-password').events.click();assert.equal(p.n('password').type,'password');p.n('toggle-confirm').events.click();assert.equal(p.n('confirm').type,'text');await p.n('register').events.submit({preventDefault(){}});assert.equal(p.n('confirm').type,'password');assert.equal(p.n('toggle-confirm').attributes['aria-pressed'],'false');assert.equal(p.calls[0][0],'signup')});

test('seller referral survives email verification redirect and requires explicit opt-in',async()=>{
 const ref='ab123456-1234-4321-8123-123456789abc';
 const p=await panel({ref});p.n('email').value='test@invalid.example';p.n('password').value='example-password';p.n('confirm').value='example-password';await p.n('register').events.submit({preventDefault(){}});
 assert.ok(p.calls.find(c=>c[0]==='signup')[1].options.emailRedirectTo.endsWith('?ref='+ref));
 const session={user:{email:'test@invalid.example',email_confirmed_at:'now'}};
 const a=await panel({ref,session});a.n('accept-terms').checked=true;await a.n('activate').events.click();
 assert.ok(!a.calls.some(c=>c[0]==='cithela_partner_claim'));assert.ok(a.calls.some(c=>c[0]==='admit'));
 const b=await panel({ref,session});b.n('accept-terms').checked=true;b.n('accept-partner').checked=true;await b.n('activate').events.click();
 assert.equal(b.calls.find(c=>c[0]==='cithela_partner_claim')[1].p_code,ref);assert.ok(b.calls.findIndex(c=>c[0]==='cithela_partner_claim')<b.calls.findIndex(c=>c[0]==='admit'));
 const c=await panel({ref,session,claimError:true});c.n('accept-terms').checked=true;c.n('accept-partner').checked=true;await c.n('activate').events.click();assert.ok(!c.calls.some(c=>c[0]==='admit'));assert.match(c.n('status').textContent,/desmarcá/);
});

 test('a stale server terms version cannot activate a newly advertised 20-day trial, but resumed grants still work',async()=>{const session={user:{email:'test@invalid.example',email_confirmed_at:'now'}};const outdated=await panel({session,termsVersion:'selfservice-trial-20261111'});assert.equal(outdated.n('activate').disabled,true);assert.match(outdated.n('availability').textContent,/condiciones se actualizaron/);outdated.n('accept-terms').checked=true;await outdated.n('activate').events.click();assert.ok(!outdated.calls.some(c=>c[0]==='admit'));const restricted=await panel({available:false,session,testAuthorized:true,termsVersion:'selfservice-trial-20261111'});assert.equal(restricted.n('activate').disabled,true);const resumed=await panel({session,resumeCode:'grant_ready',termsVersion:'selfservice-trial-20261111'});assert.equal(resumed.n('continue').hidden,false);resumed.n('continue').events.click();assert.match(resumed.locations[0],/pilotTenant=1$/);});
