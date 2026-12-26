import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync,mkdtempSync,rmSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';import EmbeddedPostgres from 'embedded-postgres';
const source=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const a='11111111-1111-4111-8111-111111111111',u='22222222-2222-4222-8222-222222222222',v='33333333-3333-4333-8333-333333333333',w='44444444-4444-4444-8444-444444444444';
const fixture=`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;
CREATE SCHEMA auth;CREATE SCHEMA cithela_private;
CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,email_confirmed_at timestamptz);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE SQL AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
CREATE TABLE public.cithela_tenants(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),display_name text,timezone text,status text DEFAULT 'active',created_at timestamptz DEFAULT now());
CREATE TABLE public.cithela_tenant_memberships(tenant_id uuid,user_id uuid,role text,created_at timestamptz DEFAULT now(),PRIMARY KEY(tenant_id,user_id));
CREATE TABLE public.cithela_services(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid,name text,duration_min integer);
CREATE TABLE public.cithela_resources(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid,name text);
CREATE TABLE public.cithela_operational_events(tenant_id uuid,actor_user_id uuid,event_type text,entity_type text,entity_id uuid,payload jsonb);
CREATE TABLE public.cithela_appointments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid,status text,starts_at timestamptz,ends_at timestamptz,person_id uuid,resource_id uuid,service_id uuid,duration_min integer);
INSERT INTO auth.users VALUES('${a}','admin@invalid.example',now()),('${u}','one@invalid.example',now()),('${v}','two@invalid.example',now()),('${w}','three@invalid.example',now());`;
test('PostgreSQL 17: concurrent capacity, retries, bootstrap rollback, expiry and reservation preservation', {timeout:60000},async t=>{
 const dir=mkdtempSync(join(tmpdir(),'cithela-pg-'));const db=new EmbeddedPostgres({databaseDir:join(dir,'db'),port:55439,user:'postgres',password:'local-test-only',persistent:false,autoRehydrateSymlinks:true,postgresFlags:['-c','unix_socket_directories='],onLog:()=>{},onError:()=>{}});
 const keepalive=setInterval(()=>{},1000);let c1,c2;
 try{
  await db.initialise();await db.start();c1=db.getPgClient();c2=db.getPgClient();await c1.connect();await c2.connect();
  await c1.query(fixture);
  await c1.query(source('supabase/commercial-onboarding-activation-20261102.sql').split('CREATE OR REPLACE FUNCTION')[0]);
  await c1.query(source('supabase/commercial-booking-enforcement-20261102.sql').split('-- Patched source function: channel_availability_core')[0]);
  await c1.query(source('supabase/pilot-invitation-table-20261106.sql'));
  await c1.query(source('supabase/pilot-invitation-command-20261106.sql'));
  await c1.query(source('sql-review/selfservice-admission-20261110.sql'));
  await c1.query(source('supabase/commercial-trial-15-days-20261111.sql'));
  const cmd=async(c,id,action,payload={})=>(await c.query('SELECT public.cithela_selfservice_command($1,$2,$3,$4) out',[id,a,action,payload])).rows[0].out;
  assert.equal((await cmd(c1,null,'status')).code,'admissions_closed');
  await cmd(c1,a,'configure',{enabled:true,daily_limit:20,active_limit:1,invitation_hours:24});
  const result=await Promise.all([cmd(c1,u,'admit',{terms_version:'selfservice-trial-20261111'}),cmd(c2,v,'admit',{terms_version:'selfservice-trial-20261111'})]);
  assert.deepEqual(result.map(r=>r.code).sort(),['capacity_reached','grant_ready']);const winner=result[0].ok?u:v,loser=winner===u?v:u;
  await t.test('last slot is reserved once across separate connections',async()=>{assert.equal((await c1.query('SELECT count(*)::int n FROM cithela_private.cithela_selfservice_admissions')).rows[0].n,1);assert.equal((await c1.query('SELECT count(*)::int n FROM cithela_private.cithela_onboarding_grants')).rows[0].n,1)});
  await t.test('same-user simultaneous retry never extends or duplicates the invitation',async()=>{const before=(await c1.query('SELECT expires_at FROM cithela_private.cithela_onboarding_grants WHERE user_id=$1',[winner])).rows[0].expires_at;const results=await Promise.all([cmd(c1,winner,'admit',{terms_version:'selfservice-trial-20261111'}),cmd(c2,winner,'admit',{terms_version:'selfservice-trial-20261111'})]);assert.ok(results.every(r=>r.code==='grant_ready'));assert.equal(String((await c1.query('SELECT expires_at FROM cithela_private.cithela_onboarding_grants WHERE user_id=$1',[winner])).rows[0].expires_at),String(before))});
  await t.test('paused admissions do not prevent resuming an existing authorization',async()=>{await cmd(c1,a,'configure',{enabled:false,daily_limit:20,active_limit:1,invitation_hours:24});assert.equal((await cmd(c1,winner,'resume')).code,'grant_ready');assert.equal((await cmd(c1,loser,'admit',{terms_version:'selfservice-trial-20261111'})).code,'admissions_closed')});
  await t.test('rollback restores the grant without leaving a partial establishment',async()=>{await c1.query('BEGIN');await c1.query("SELECT set_config('request.jwt.claim.sub',$1,true)",[winner]);assert.equal((await c1.query("SELECT cithela_private.bootstrap_tenant('Disposable rollback') out")).rows[0].out.code,'workspace_created');await c1.query('ROLLBACK');assert.equal((await c1.query('SELECT count(*)::int n FROM public.cithela_tenants')).rows[0].n,0);assert.equal((await cmd(c1,winner,'resume')).code,'grant_ready')});
  let tenant;
  await t.test('concurrent bootstrap creates one agenda and one exact fifteen-day entitlement',async()=>{
   await c1.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[winner]);await c2.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[winner]);
   const results=await Promise.all([c1.query("SELECT cithela_private.bootstrap_tenant('Workspace A') out"),c2.query("SELECT cithela_private.bootstrap_tenant('Workspace A') out")]);assert.deepEqual(results.map(r=>r.rows[0].out.code).sort(),['workspace_created','workspace_exists']);tenant=results[0].rows[0].out.tenant.id;
   const ent=(await c1.query("SELECT count(*)::int n,bool_and(trial_ends_at=trial_started_at+interval '15 days') duration FROM cithela_private.cithela_commercial_entitlements")).rows[0];assert.equal(ent.n,1);assert.equal(ent.duration,true);assert.equal((await cmd(c1,winner,'resume')).code,'workspace_exists');
  });
  await t.test('expired trials reject new reservations but retain and allow canceling old ones',async()=>{
   await c1.query("INSERT INTO public.cithela_appointments(tenant_id,status) VALUES($1,'confirmed')",[tenant]);
   await c1.query("UPDATE cithela_private.cithela_commercial_entitlements SET trial_started_at=trial_started_at-interval '16 days',trial_ends_at=trial_ends_at-interval '16 days'");
   await assert.rejects(c1.query("INSERT INTO public.cithela_appointments(tenant_id,status) VALUES($1,'confirmed')",[tenant]),/cithela_subscription_required/);
   await c1.query("UPDATE public.cithela_appointments SET status='cancelled' WHERE tenant_id=$1",[tenant]);assert.equal((await c1.query('SELECT count(*)::int n FROM public.cithela_appointments')).rows[0].n,1);
  });
  await t.test('expired authorizations cannot bootstrap or resume a second trial',async()=>{
   await cmd(c1,a,'configure',{enabled:true,daily_limit:20,active_limit:1,invitation_hours:1});assert.equal((await cmd(c1,w,'admit',{terms_version:'selfservice-trial-20261111'})).code,'grant_ready');
   await c1.query("UPDATE cithela_private.cithela_onboarding_grants SET approved_at=approved_at-interval '2 days',expires_at=expires_at-interval '2 days' WHERE user_id=$1",[w]);await c1.query("UPDATE cithela_private.cithela_selfservice_admissions SET accepted_at=accepted_at-interval '2 days',expires_at=expires_at-interval '2 days' WHERE user_id=$1",[w]);
   assert.equal((await cmd(c1,w,'resume')).code,'no_pending_admission');await c1.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[w]);assert.equal((await c1.query("SELECT cithela_private.bootstrap_tenant('Expired') out")).rows[0].out.code,'onboarding_not_authorized');assert.equal((await cmd(c1,w,'admit',{terms_version:'selfservice-trial-20261111'})).code,'trial_already_used');
  });
  await t.test('daily admission ceiling is atomic across two connections',async()=>{
   const extra='55555555-5555-4555-8555-555555555555';await c1.query('INSERT INTO auth.users VALUES($1,$2,now())',[extra,'four@invalid.example']);
   await cmd(c1,a,'configure',{enabled:true,daily_limit:2,active_limit:100,invitation_hours:24});
   const results=await Promise.all([cmd(c1,loser,'admit',{terms_version:'selfservice-trial-20261111'}),cmd(c2,extra,'admit',{terms_version:'selfservice-trial-20261111'})]);assert.deepEqual(results.map(r=>r.code).sort(),['capacity_reached','grant_ready']);
   assert.equal((await c1.query("SELECT count(*)::int n FROM cithela_private.cithela_selfservice_admissions WHERE accepted_at>now()-interval '24 hours'")).rows[0].n,2);
  });
  await t.test('restricted tester can complete onboarding while public registration remains closed',async()=>{
   const qa='66666666-6666-4666-8666-666666666666',qa2='77777777-7777-4777-8777-777777777777';
   await c1.query('INSERT INTO auth.users VALUES($1,$2,now()),($3,$4,now())',[qa,'qa-one@invalid.example',qa2,'qa-two@invalid.example']);
   await cmd(c1,a,'configure',{enabled:false,daily_limit:20,active_limit:100,invitation_hours:24});
   assert.equal((await cmd(c1,qa,'authorize_test',{email:'qa-one@invalid.example'})).code,'forbidden');
   assert.equal((await cmd(c1,a,'authorize_test',{email:'qa-one@invalid.example'})).code,'test_authorized');
   assert.equal((await cmd(c1,a,'authorize_test',{email:'qa-two@invalid.example'})).code,'test_authorized');
   assert.equal((await cmd(c1,a,'authorize_test',{email:'third-qa@invalid.example'})).code,'capacity_reached');
   assert.equal((await cmd(c1,null,'status')).code,'admissions_closed');
   assert.equal((await cmd(c1,qa,'test_status')).code,'available');
   assert.equal((await cmd(c1,loser,'test_status')).code,'admissions_closed');
   assert.equal((await cmd(c1,loser,'admit',{terms_version:'selfservice-trial-20261111'})).code,'admissions_closed');
   const results=await Promise.all([cmd(c1,qa,'admit',{terms_version:'selfservice-trial-20261111'}),cmd(c2,qa,'admit',{terms_version:'selfservice-trial-20261111'})]);assert.ok(results.every(r=>r.code==='grant_ready'));
   assert.equal((await c1.query("SELECT enabled FROM cithela_private.cithela_selfservice_settings")).rows[0].enabled,false);
   await c1.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[qa]);assert.equal((await c1.query("SELECT cithela_private.bootstrap_tenant('Restricted QA') out")).rows[0].out.code,'workspace_created');
   assert.equal((await cmd(c1,qa,'resume')).code,'workspace_exists');
   await c1.query("UPDATE cithela_private.cithela_pilot_invites SET issued_at=issued_at-interval '3 days',expires_at=expires_at-interval '3 days' WHERE email=$1",['qa-two@invalid.example']);
   assert.equal((await cmd(c1,qa2,'test_status')).code,'admissions_closed');assert.equal((await cmd(c1,qa2,'admit',{terms_version:'selfservice-trial-20261111'})).code,'admissions_closed');
  });
  await t.test('20-day candidate preserves existing seven/fifteen-day entitlements and invitation expiry, then applies to new self-service and invited tenants',async()=>{
   const old='88888888-8888-4888-8888-888888888888',fresh='99999999-9999-4999-8999-999999999999',invite='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
   await c1.query('INSERT INTO auth.users VALUES($1,$2,now()),($3,$4,now()),($5,$6,now())',[old,'old-seven@invalid.example',fresh,'twenty@invalid.example',invite,'invited-twenty@invalid.example']);
   const historic=(await c1.query("INSERT INTO public.cithela_tenants(display_name,timezone) VALUES('Historic seven days','America/Argentina/Buenos_Aires') RETURNING id")).rows[0].id;
   await c1.query("INSERT INTO cithela_private.cithela_commercial_entitlements(tenant_id,owner_user_id,status,terms_version,trial_started_at,trial_ends_at) VALUES($1,$2,'trialing','historic-seven',now()-interval '8 days',now()-interval '1 day')",[historic,old]);
   await c1.query("INSERT INTO cithela_private.cithela_onboarding_grants(user_id,terms_version,reason,expires_at) VALUES($1,'pilot-supervised-20261106','pilot_invite',now()+interval '1 day')",[invite]);
   const snapshot=async()=> (await c1.query("SELECT tenant_id,owner_user_id,status,terms_version,trial_started_at,trial_ends_at,current_period_end,provider,provider_subscription_id FROM cithela_private.cithela_commercial_entitlements ORDER BY tenant_id")).rows;
   const grant=async()=> (await c1.query("SELECT terms_version,reason,expires_at,approved_at,consumed_at FROM cithela_private.cithela_onboarding_grants WHERE user_id=$1",[invite])).rows[0];
   const settings=async()=> (await c1.query("SELECT enabled,daily_limit,active_limit,invitation_hours FROM cithela_private.cithela_selfservice_settings WHERE singleton")).rows[0];
   const before=await snapshot(),beforeGrant=await grant(),beforeSettings=await settings();
   await c1.query(source('supabase/commercial-trial-20-days-20261226.sql'));
   assert.deepEqual(await snapshot(),before);assert.deepEqual(await grant(),beforeGrant);assert.deepEqual(await settings(),beforeSettings);
   // The targeted rollback restores the prior function and terms only before any
   // new entitlement or accepted terms. Constraint stays compatible, no data rewrites.
   await c1.query(source('supabase/commercial-trial-20-days-rollback-20261226.sql'));
   assert.equal((await c1.query("SELECT terms_version FROM cithela_private.cithela_selfservice_settings WHERE singleton")).rows[0].terms_version,'selfservice-trial-20261111');
   assert.match((await c1.query("SELECT pg_get_functiondef('cithela_private.bootstrap_tenant(text,text)'::regprocedure) AS body")).rows[0].body,/interval '15 days'/);
   assert.match((await c1.query("SELECT pg_get_constraintdef(oid) AS rule FROM pg_constraint WHERE conname='cithela_commercial_entitlements_trial_duration_check'")).rows[0].rule,/20 days/);
   assert.deepEqual(await snapshot(),before);assert.deepEqual(await grant(),beforeGrant);assert.deepEqual(await settings(),beforeSettings);
   await c1.query(source('supabase/commercial-trial-20-days-20261226.sql'));
   await cmd(c1,a,'configure',{enabled:true,daily_limit:20,active_limit:100,invitation_hours:24});
   assert.equal((await cmd(c1,fresh,'admit',{terms_version:'selfservice-trial-20261111'})).code,'terms_required');
   assert.equal((await cmd(c1,fresh,'admit',{terms_version:'selfservice-trial-20261226'})).code,'grant_ready');
   await assert.rejects(c1.query(source('supabase/commercial-trial-20-days-rollback-20261226.sql')),/cithela_trial20_rollback_blocked/);await c1.query('ROLLBACK');
   for(const uid of [fresh,invite]){
    await c1.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[uid]);
    assert.equal((await c1.query("SELECT cithela_private.bootstrap_tenant('New twenty day workspace') out")).rows[0].out.code,'workspace_created');
    const e=(await c1.query("SELECT trial_started_at,trial_ends_at,trial_ends_at=trial_started_at+interval '20 days' AS exact, provider, provider_subscription_id,status FROM cithela_private.cithela_commercial_entitlements WHERE owner_user_id=$1",[uid])).rows[0];
    assert.equal(e.exact,true);assert.equal(e.status,'trialing');assert.equal(e.provider,null);assert.equal(e.provider_subscription_id,null);
    assert.equal((await c1.query("SELECT cithela_private.bootstrap_tenant('Retry') out")).rows[0].out.code,'workspace_exists');
    assert.deepEqual((await c1.query("SELECT trial_started_at,trial_ends_at FROM cithela_private.cithela_commercial_entitlements WHERE owner_user_id=$1",[uid])).rows[0],{trial_started_at:e.trial_started_at,trial_ends_at:e.trial_ends_at});
   }
   assert.equal((await grant()).expires_at.toISOString(),beforeGrant.expires_at.toISOString());
   const after=await snapshot();
   await assert.rejects(c1.query(source('supabase/commercial-trial-20-days-rollback-20261226.sql')),/cithela_trial20_rollback_blocked/);await c1.query('ROLLBACK');
   assert.deepEqual(await snapshot(),after);
   assert.equal((await c1.query("SELECT terms_version FROM cithela_private.cithela_selfservice_settings WHERE singleton")).rows[0].terms_version,'selfservice-trial-20261226');
  });
  await t.test('public roles cannot invoke the privileged command or read the admission ledger',async()=>{for(const role of ['anon','authenticated']){const r=await c1.query("SELECT has_function_privilege($1,'public.cithela_selfservice_command(uuid,uuid,text,jsonb)','execute') fn,has_table_privilege($1,'cithela_private.cithela_selfservice_admissions','select') tbl",[role]);assert.equal(r.rows[0].fn,false);assert.equal(r.rows[0].tbl,false)}});
 }finally{clearInterval(keepalive);if(c1)await c1.end();if(c2)await c2.end();if(db.process?.exitCode!==null)db.process=undefined;await db.stop().catch(()=>{});rmSync(dir,{recursive:true,force:true})}
});

test('PostgreSQL 17: tenant preferences respect member boundaries and preserve inbox history', {timeout:60000},async()=>{
 const dir=mkdtempSync(join(tmpdir(),'cithela-preferences-pg-'));
 const db=new EmbeddedPostgres({databaseDir:join(dir,'db'),port:55440,user:'postgres',password:'local-test-only',persistent:false,autoRehydrateSymlinks:true,postgresFlags:['-c','unix_socket_directories='],onLog:()=>{},onError:()=>{}});
 const keepalive=setInterval(()=>{},1000);let c;
 try{
  await db.initialise();await db.start();c=db.getPgClient();await c.connect();
  await c.query(fixture);
  await c.query("CREATE TABLE public.cithela_channel_inbox(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant_id uuid,channel text,received_at timestamptz DEFAULT now()); ALTER TABLE public.cithela_channel_inbox ENABLE ROW LEVEL SECURITY; CREATE POLICY deny_inbox ON public.cithela_channel_inbox FOR ALL TO authenticated USING(false) WITH CHECK(false); GRANT SELECT ON public.cithela_channel_inbox TO authenticated;");
  await c.query("GRANT USAGE ON SCHEMA auth TO authenticated; GRANT SELECT ON public.cithela_tenant_memberships TO authenticated; ALTER TABLE public.cithela_tenant_memberships ENABLE ROW LEVEL SECURITY; CREATE POLICY member_self_read ON public.cithela_tenant_memberships FOR SELECT TO authenticated USING(user_id=auth.uid());");
  await c.query("CREATE TABLE cithela_private.cithela_tenant_package_access(tenant_id uuid,code text,state text,version bigint DEFAULT 1,updated_at timestamptz DEFAULT now(),updated_by uuid,quoted_minor bigint,PRIMARY KEY(tenant_id,code)); CREATE TABLE cithela_private.cithela_package_admin_audit(actor_id uuid,tenant_id uuid,code text,state text,details jsonb); REVOKE ALL ON SCHEMA cithela_private FROM public; GRANT USAGE ON SCHEMA cithela_private TO authenticated;");
  await c.query(source('sql-review/professional-preferences-20261201.sql'));
  const t1='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',t2='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  await c.query("INSERT INTO public.cithela_tenants(id,display_name) VALUES($1,'One'),($2,'Two')",[t1,t2]);
  await c.query("INSERT INTO public.cithela_tenant_memberships(tenant_id,user_id,role) VALUES($1,$2,'owner'),($1,$3,'operator'),($4,$5,'admin')",[t1,u,v,t2,w]);
  const as=async uid=>{await c.query('RESET ROLE');await c.query("SELECT set_config('request.jwt.claim.sub',$1,false)",[uid]);await c.query('SET ROLE authenticated');};
  await as(u);
  const request=async tid=>(await c.query('SELECT public.cithela_request_health_module($1) result',[tid])).rows[0].result;
  assert.equal((await request(t2)).code,'forbidden');
  assert.equal((await request(t1)).state,'requested');
  assert.equal((await request(t1)).state,'requested');
  await c.query('RESET ROLE');
  assert.equal((await c.query('SELECT count(*)::int n FROM cithela_private.cithela_package_admin_audit')).rows[0].n,1);
  await c.query("UPDATE cithela_private.cithela_tenant_package_access SET state='active',quoted_minor=15000 WHERE tenant_id=$1",[t1]);
  await as(u);assert.equal((await request(t1)).state,'active');
  await as(v);assert.equal((await request(t1)).code,'forbidden');
  await c.query('RESET ROLE');
  assert.equal((await c.query("SELECT state,quoted_minor::int price FROM cithela_private.cithela_tenant_package_access WHERE tenant_id=$1",[t1])).rows[0].price,15000);
  await as(u);
  await c.query("INSERT INTO public.cithela_professional_preferences(tenant_id,person_term) VALUES($1,'cliente')",[t1]);
  await assert.rejects(c.query("INSERT INTO public.cithela_professional_preferences(tenant_id,person_term) VALUES($1,'paciente')",[t2]),/row-level security/);
  await assert.rejects(c.query("UPDATE public.cithela_professional_preferences SET person_term='invalid' WHERE tenant_id=$1",[t1]),/check constraint/);
  await as(w);
  await c.query("INSERT INTO public.cithela_professional_preferences(tenant_id,person_term) VALUES($1,'paciente')",[t2]);
  assert.deepEqual((await c.query('SELECT tenant_id,person_term FROM public.cithela_professional_preferences')).rows,[{tenant_id:t2,person_term:'paciente'}]);
  assert.equal((await c.query("UPDATE public.cithela_professional_preferences SET person_term='paciente' WHERE tenant_id=$1",[t1])).rowCount,0);
  await as(v);
  assert.deepEqual((await c.query('SELECT tenant_id,person_term FROM public.cithela_professional_preferences')).rows,[{tenant_id:t1,person_term:'cliente'}]);
  assert.equal((await c.query("UPDATE public.cithela_professional_preferences SET person_term='paciente' WHERE tenant_id=$1",[t1])).rowCount,0);
  await as(u);
  assert.equal((await c.query("UPDATE public.cithela_professional_preferences SET person_term='paciente' WHERE tenant_id=$1",[t1])).rowCount,1);
  await assert.rejects(c.query('UPDATE public.cithela_professional_preferences SET tenant_id=$1 WHERE tenant_id=$2',[t2,t1]),/permission denied/);
  await c.query('RESET ROLE');
  await c.query("INSERT INTO public.cithela_channel_inbox(tenant_id,channel) VALUES($1,'whatsapp'),($2,'whatsapp')",[t1,t2]);
  await c.query("UPDATE public.cithela_channel_inbox SET dismissed_at=now() WHERE tenant_id=$1",[t1]);
  assert.equal((await c.query('SELECT count(*)::int n FROM public.cithela_channel_inbox')).rows[0].n,2);
  assert.equal((await c.query("SELECT count(*)::int n FROM public.cithela_channel_inbox WHERE dismissed_at IS NULL")).rows[0].n,1);
  await as(u);assert.equal((await c.query('SELECT count(*)::int n FROM public.cithela_channel_inbox')).rows[0].n,0);
  await c.query('RESET ROLE');
  assert.equal((await c.query("SELECT has_table_privilege('anon','public.cithela_professional_preferences','select') allowed")).rows[0].allowed,false);
 }finally{clearInterval(keepalive);if(c)await c.end();if(db.process?.exitCode!==null)db.process=undefined;await db.stop().catch(()=>{});rmSync(dir,{recursive:true,force:true});}
});
