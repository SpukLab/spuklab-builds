import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {handlePilotInvitations} from './commercial/pilot-invitations-handler.mjs';

const admin='11111111-1111-4111-8111-111111111111';
const guest='22222222-2222-4222-8222-222222222222';
function request(action,payload={},headers={}){
 return new Request('https://example.supabase.co/functions/v1/cithela-pilot-invitations',{
  method:'POST',headers:{origin:'https://spuklab.github.io',
   authorization:'Bearer test-session',...headers},
  body:JSON.stringify({action,payload})
 });
}
function settings(id=admin,enabled=true){
 const calls=[];
 return {calls,opts:{enabled,adminId:admin,
  resolveUser:async()=>({id,emailConfirmed:true}),
  execute:async(userId,action,email)=>{
   calls.push({userId,action,email});
   return {ok:true,code:'test_ok',invites:[]};
  }
 }};
}
const parse=async r=>({status:r.status,...await r.json()});

test('only a verified administrator issues, lists and revokes invitations',async()=>{
 const {opts,calls}=settings();
 for(const [action,payload] of [['issue',{email:'Pro@Example.com'}],
  ['list',{}],['revoke',{email:'pro@example.com'}]]){
  const res=await parse(await handlePilotInvitations(request(action,payload),opts));
  assert.equal(res.status,200);
 }
 assert.deepEqual(calls.map(c=>[c.action,c.email]),[
  ['issue','pro@example.com'],['list',null],['revoke','pro@example.com']]);
});

test('a verified non-admin can redeem only their own server-bound invite',async()=>{
 const {opts,calls}=settings(guest);
 const res=await parse(await handlePilotInvitations(request('redeem',{}),opts));
 assert.equal(res.status,200);
 assert.deepEqual(calls,[{userId:guest,action:'redeem',email:null}]);
 const denied=await parse(await handlePilotInvitations(request('issue',{email:'x@y.com'}),opts));
 assert.equal(denied.status,403);
 assert.equal(calls.length,1);
});

test('the public endpoint rejects spoofed identities, optional invitee email and unknown actions',async()=>{
 const {opts,calls}=settings(admin);
 for(const [action,payload] of [
  ['redeem',{email:'other@example.com'}],
  ['redeem',{user_id:admin}],
  ['delete',{}],['issue',{email:'x@y.com',force:true}]
 ]){
  const res=await parse(await handlePilotInvitations(request(action,payload),opts));
  assert.equal(res.status,400);
 }
 assert.equal(calls.length,0);
});

test('fails closed on missing admin ID, unverified email, wrong origin or auth failure',async()=>{
 const {opts}=settings();
 assert.equal((await parse(await handlePilotInvitations(request('list'),{...opts,adminId:''}))).status,503);
 assert.equal((await parse(await handlePilotInvitations(request('list'),{...opts,enabled:false}))).status,503);
 assert.equal((await parse(await handlePilotInvitations(request('list'),
   {...opts,resolveUser:async()=>({id:admin,emailConfirmed:false})}))).status,403);
 assert.equal((await parse(await handlePilotInvitations(request('list',{},
   {origin:'https://attacker.test'}),opts))).status,403);
 assert.equal((await parse(await handlePilotInvitations(request('list',{},
   {authorization:''}),opts))).status,401);
 assert.equal((await parse(await handlePilotInvitations(request('list'),
   {...opts,resolveUser:async()=>{throw Error('upstream')}}))).status,503);
});

test('no browser privileges in SQL; invite redeemed against verified auth.users email',()=>{
 const base=new URL('./supabase/',import.meta.url);
 const schema=readFileSync(new URL('pilot-invitation-table-20261106.sql',base),'utf8');
 const sql=readFileSync(new URL('pilot-invitation-command-20261106.sql',base),'utf8');
 assert.match(schema,/ENABLE ROW LEVEL SECURITY/);
 assert.match(schema,/REVOKE ALL ON cithela_private\.cithela_pilot_invites/);
 assert.match(sql,/REVOKE ALL ON FUNCTION public\.cithela_pilot_invitation_command/);
 assert.match(sql,/TO service_role/);
 assert.match(sql,/u\.email_confirmed_at/);
 assert.match(sql,/WHERE email=em FOR UPDATE/);
 assert.match(sql,/cithela_onboarding_grants/);
 assert.match(sql,/ON CONFLICT\(user_id\) DO UPDATE/);
 assert.match(sql,/p_action='revoke'/);
 assert.doesNotMatch(sql,/DROP TABLE|TRUNCATE|DELETE FROM public\.cithela_tenants/i);
});

test('professional workflow is isolated from public commercial checkout',()=>{
 const panel=readFileSync(new URL('./invitar-profesionales.html',import.meta.url),'utf8');
 const signup=readFileSync(new URL('./alta-profesional.html',import.meta.url),'utf8');
 const edge=readFileSync(new URL('./edge/cithela-pilot-invitations/index.ts',import.meta.url),'utf8');
 assert.match(panel,/cithela-pilot-invitations/);
 assert.match(signup,/action:'redeem'/);
 assert.match(signup,/alta-profesional\.html/);
 assert.match(signup,/pilotTenant=1/);
 assert.match(edge,/CITHELA_COMMERCIAL_ADMIN_USER_ID/);
 assert.match(edge,/CITHELA_PILOT_INVITES_ENABLED/);
 assert.match(edge,/auth\.getUser\(jwt\)/);
 assert.doesNotMatch(panel+signup,/SUPABASE_SERVICE_ROLE_KEY|CITHELA_MP_TEST_ACCESS_TOKEN/);
});
test('mobile page scripts have valid JavaScript syntax',()=>{
 for(const file of ['invitar-profesionales.html','alta-profesional.html']){
  const html=readFileSync(new URL('./'+file,import.meta.url),'utf8');
  const source=html.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  assert.ok(source,'inline script exists');
  assert.doesNotThrow(()=>new Function(source));
 }
});


function browserInvitationPanel(result={ok:true,invites:[]}){
 const page=readFileSync(new URL('./invitar-profesionales.html',import.meta.url),'utf8');
 const script=page.split('<script>')[1]?.split('</script>')[0];
 assert.ok(script,'inline panel script');
 const nodes=new Map();
 const element=id=>{
  if(!nodes.has(id)){
   nodes.set(id,{id,hidden:false,textContent:'',value:'',
    addEventListener(){},replaceChildren(...items){this.items=items;}});
  }
  return nodes.get(id);
 };
 const context=vm.createContext({
  URL,console,document:{querySelector:()=>null,getElementById:element,createElement:tag=>({
   tagName:tag,textContent:'',style:{},
   append(){},addEventListener(){},
   set className(v){this._className=v;}
  })},
  window:{},navigator:{},confirm:()=>false
 });
 // This library method runs in the same browser global environment as the page.
 // Regressions that shadow the standard URL constructor must fail the test.
 vm.runInContext([
  'window.supabase={',
  ' createClient: address=>{',
  '  new URL(address);',
  '  return {',
  '   auth:{getSession:async()=>({data:{session:{user:{id:"test-admin"}}},error:null})},',
  '   functions:{invoke:async()=>({data:globalThis.__mockResult,error:null})}',
  '  };',
  ' }',
  '};'
 ].join(' '),context);
 vm.runInContext(readFileSync(new URL('./commercial/admin-auth.js',import.meta.url),'utf8'),context);
 context.__mockResult=result;
 const marker='start();';
 const at=script.lastIndexOf(marker);
 assert.ok(at>=0,'initial startup invocation exists');
 const startScript=script.slice(0,at)+'globalThis.__startup=start();'+script.slice(at+marker.length);
 vm.runInContext(startScript,context);
 return {context,nodes,element};
}

test('Safari invite page does not shadow global URL and initializes authenticated session',async()=>{
 const html=readFileSync(new URL('./invitar-profesionales.html',import.meta.url),'utf8');
 assert.ok(!html.includes('const URL='),'native URL constructor cannot be shadowed');
 const page=browserInvitationPanel();
 await page.context.__startup;
 assert.equal(page.element('gate').hidden,true);
 assert.equal(page.element('content').hidden,false);
 assert.equal(page.element('items').items.length,0);
});

test('invitation backend gate is explained without suggesting password recovery',async()=>{
 const page=browserInvitationPanel({ok:false,code:'not_enabled'});
 await page.context.__startup;
 assert.equal(page.element('gate').hidden,false);
 assert.match(page.element('gate-msg').textContent,/aún no está habilitado/);
 assert.doesNotMatch(page.element('gate-msg').textContent,/contraseña/);
});

async function invitedSignup({google=true,session=null,oauthError=false,redeemOK=true}={}){
 const html=readFileSync(new URL('./alta-profesional.html',import.meta.url),'utf8');
 const source=html.match(/<script>([\s\S]*?)<\/script>/)[1];
 const nodes=new Map(),calls=[],locations=[];
 const n=id=>{if(!nodes.has(id))nodes.set(id,{hidden:false,disabled:false,value:'',textContent:'',events:{},addEventListener(name,fn){this.events[name]=fn}});return nodes.get(id)};
 const client={auth:{getSession:async()=>({data:{session}}),onAuthStateChange(){},signInWithOAuth:async o=>{calls.push(['oauth',o]);return {error:oauthError?Error('failed'):null}},signOut:async()=>({})},functions:{invoke:async(name,options)=>{calls.push(['invoke',name,options.body]);return {data:{ok:redeemOK,code:redeemOK?'granted':'invite_invalid'}}}}};
 vm.runInNewContext(source,{window:{supabase:{createClient:()=>client},location:{assign:x=>locations.push(x)}},document:{getElementById:n},fetch:async()=>({ok:true,json:async()=>({external:{google}})}),AbortSignal});
 await new Promise(setImmediate);
 return {n,calls,locations};
}
test('professional invitation Google sign-in returns to the invitation and never redeems automatically',async()=>{
 const p=await invitedSignup();
 assert.equal(p.n('google-login').hidden,false);
 await p.n('google-login').events.click();
 assert.equal(p.calls[0][0],'oauth');
 assert.equal(p.calls[0][1].provider,'google');
 assert.match(p.calls[0][1].options.redirectTo,/alta-profesional\.html$/);
 assert.equal(p.calls.length,1);
 assert.equal(p.locations.length,0);
});
test('professional invitation requires verified identity and server redemption',async()=>{
 const unverified=await invitedSignup({session:{user:{email:'invited@example.test'}}});
 await unverified.n('activate').events.click();
 assert.equal(unverified.calls.length,0);
 const verified=await invitedSignup({session:{user:{email:'invited@example.test',email_confirmed_at:'now'}}});
 assert.equal(verified.n('account-card').hidden,true);
 assert.equal(verified.n('connected').hidden,false);
 await verified.n('activate').events.click();
 assert.equal(verified.calls[0][1],'cithela-pilot-invitations');
 assert.equal(verified.calls[0][2].action,'redeem');
 assert.equal(Object.keys(verified.calls[0][2].payload).length,0);
 assert.match(verified.locations[0],/pilotTenant=1$/);
 const denied=await invitedSignup({session:{user:{email:'other@example.test',email_confirmed_at:'now'}},redeemOK:false});
 await denied.n('activate').events.click();assert.equal(denied.locations.length,0);
});
test('professional invitation Google fallback preserves the email form',async()=>{
 const disabled=await invitedSignup({google:false});
 assert.equal(disabled.n('google-login').hidden,true);
 await disabled.n('google-login').events.click();assert.equal(disabled.calls.length,0);
 const failed=await invitedSignup({oauthError:true});
 await failed.n('google-login').events.click();
 assert.equal(failed.n('google-login').disabled,false);assert.equal(failed.n('register').hidden,false);
 assert.match(failed.n('status').textContent,/correo y contraseña/);
});
