import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=name=>readFileSync(new URL('./'+name,import.meta.url),'utf8');
for(const filename of ['reservar.html','compartir.html']){
  test(filename+' parses scripts and contains no duplicate IDs',()=>{
    const html=read(filename);
    const scripts=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
      .map(m=>m[1]).filter(js=>js.trim());
    assert.ok(scripts.length>0,'Expected inline JS');
    for(const js of scripts)assert.doesNotThrow(()=>new Function(js));
    const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
    assert.equal(ids.length,new Set(ids).size,'Duplicate HTML IDs');
  });
}
test('booking public flow is opt-in and email verified',()=>{
  const sql=read('sql/20261115_public_booking_pilot.sql');
  const html=read('reservar.html');
  assert.match(sql,/enabled boolean not null default false/);
  assert.match(sql,/u\.email_confirmed_at is not null/);
  assert.match(html,/CithelaAuthCaptcha\?\.wrap\(client\)/);
  assert.match(html,/cithela_public_booking_attach/);
  assert.match(html,/cithela_patient_booking_create/);
  assert.match(html,/getUser\(\)/);
  assert.doesNotMatch(html,/window\.service_role/);
});
test('professional sharing retains explicit enable switch',()=>{
  const html=read('compartir.html');
  assert.match(html,/id="enabled" type="checkbox"/);
  assert.match(html,/cithela_public_booking_config/);
  assert.match(html,/cithela_public_booking_timezone_update/);
});

test('email verification return preserves chosen slot without leaking contact information',()=>{
  const html=read('reservar.html');
  const start=html.indexOf('function bookingRedirectUrl(){');
  const end=html.indexOf('function tenantBrandLogoUrl(x){',start);
  assert.ok(start>0&&end>start);
  const source=html.slice(start,end);
  const factory=new Function('URL','location','slug','lang','data','chosen','
    source+'; return bookingRedirectUrl();');
  const fields={service:{value:'service-id'},resource:{value:'staff-id'},date:{value:'2026-12-01'}};
  const value=factory(URL,{origin:'https://example.org',pathname:'/cithela/reservar.html'},
    'dentist','en',{tenant_id:'tenant-id'},'13:30',id=>fields[id],'intent-test');
  const url=new URL(value);
  assert.equal(url.searchParams.get('lang'),'en');
  assert.equal(url.searchParams.get('c'),'dentist');
  assert.equal(url.searchParams.get('service'),'service-id');
  assert.equal(url.searchParams.get('resource'),'staff-id');
  assert.equal(url.searchParams.get('date'),'2026-12-01');
  assert.equal(url.searchParams.get('time'),'13:30');assert.equal(url.searchParams.get('intent'),'intent-test');
  for(const secret of ['email','name','token','person'])assert.equal(url.searchParams.has(secret),false);
});

test('tenant logo is limited to immutable image path in that tenant public branding bucket',()=>{
  const html=read('reservar.html');
  const start=html.indexOf('function tenantBrandLogoUrl(x){');
  const end=html.indexOf('function applyTenantBrand(x){',start);
  assert.ok(start>0&&end>start);
  const source=html.slice(start,end);
  const logo=new Function('URL_SUPA',source+';return tenantBrandLogoUrl;')('https://example.supabase.co');
  const id='aabbccdd-1111-2222-3333-444455556666';
  const path=id+'/logo-'+'a'.repeat(32)+'.png';
  assert.match(logo({tenant_id:id,logo_object_path:path}),/cithela-branding/);
  assert.equal(logo({tenant_id:id,logo_object_path:'another-tenant/logo-'+'a'.repeat(32)+'.png'}),'');
  assert.equal(logo({tenant_id:id,logo_object_path:id+'/private.pdf'}),'');
});

test('booking sharing distinguishes expired subscription and hides inactive QR actions',()=>{
  const html=read('compartir.html');
  const sql=read('sql/20261115_public_booking_error_clarity.sql');
  assert.match(sql,/code','subscription_required'/);
  assert.match(sql,/code','services_missing'/);
  assert.match(sql,/code','resources_missing'/);
  assert.match(sql,/code','hours_missing'/);
  assert.match(html,/commercial_status==='trial_expired'/);
  assert.match(html,/El período de prueba o la suscripción no permiten nuevas reservas/);
  assert.match(html,/settings\.enabled&&settings\.commercial_can_book!==false/);
  assert.match(html,/\$\(key\)\.disabled=!active/);
  assert.match(html,/QR disponible después de activar las reservas/);
});

test('public booking keeps an accessible, subtle language switch',()=>{
  const html=read('reservar.html');
  assert.match(html,/<button id="language" type="button" aria-label="Cambiar idioma a inglés" title="English">EN<\/button>/);
  assert.match(html,/\.top button\{background:transparent;/);
  assert.doesNotMatch(html,/\.top button,\.btn\.secondary,\.step/);
  assert.match(html,/\$\('language'\)\.textContent=lang==='es'\?'EN':'ES';/);
  assert.match(html,/\$\('language'\)\.setAttribute\('aria-label'/);
  assert.match(html,/\$\('language'\)\.addEventListener\('click'/);
});

test('professional agenda keeps link/QR available and gates copy/share on a validated active URL',()=>{
  const html=read('index.html');
  assert.match(html,/id="professional-public-booking-shortcut" class="cithela-top-share" hidden/);
  assert.ok(html.indexOf('id="professional-public-booking-shortcut"')<
    html.indexOf('id="professional-tabs"'),'share controls are above professional navigation');
  assert.match(html,/class="cithela-booking-shortcut__link" id="professional-share-qr" href="\.\/compartir\.html"/);
   assert.match(html,/section\.hidden=!allowed/);
   assert.match(html,/button\.disabled=!ready/);
  assert.match(html,/id="professional-share-copy"/);
  assert.match(html,/id="professional-share-native"/);
  assert.match(html,/const shareAllowed=active&&\['owner','admin','operator'\]/);
  assert.match(html,/data\.enabled===true&&/);
  assert.match(html,/updateProfessionalBookingShareVisibility/);
  assert.doesNotMatch(html,/id="cfg-section-public-booking"/);
  assert.match(html,/id="professional-booking-language-es"/);
  assert.match(html,/id="professional-booking-language-en"/);
  assert.match(html,/function chooseProfessionalBookingLanguage\(locale\)/);
  assert.match(html,/id="professional-quick-actions"/);
});

test('booking link name is generated from familiar business name and changing it is opt-in',()=>{
 const html=read('compartir.html');
 const start=html.indexOf('function linkNameFromBrand(name){');
 const end=html.indexOf('function updateLinkNamePreview(){',start);
 assert.ok(start>=0&&end>start);
 const linkName=new Function(html.slice(start,end)+';return linkNameFromBrand')();
 assert.equal(linkName('Consultorio odontológico'),'consultorio-odontologico');
 assert.equal(linkName('Alma y Pampa'),'alma-y-pampa');
 assert.equal(linkName('Tovar & Associates Inc'),'tovar-associates-inc');
 assert.equal(linkName('CITHELA'),'cithela-turnos');
 assert.match(html,/id="suggest-slug"/);
 assert.match(html,/Nombre de tu enlace/);
 assert.match(html,/El enlace anterior seguirá funcionando/);
 assert.match(html,/settings=x;\$\('slug'\)\.value=x.slug/);
 assert.match(html,/\$\('tenant-wrap'\)\.hidden=rows\.length===1/);
});
test('old booking link slug routes stay bound to same tenant across catalog, slots and email attach',()=>{
 const sql=read('sql/20261115_public_booking_slug_routes.sql');
 assert.match(sql,/create table if not exists public\.cithela_public_booking_slug_routes/);
 assert.match(sql,/alter table public\.cithela_public_booking_slug_routes enable row level security/);
 assert.match(sql,/revoke all on public\.cithela_public_booking_slug_routes from public,anon,authenticated/);
 assert.match(sql,/create trigger cithela_track_public_booking_slug/);
 assert.match(sql,/errcode='23505'/);
 for(const fn of ['public_booking_attach','public_booking_catalog','public_booking_slots']){
   assert.ok(sql.includes('FUNCTION cithela_private.'+fn+'('),fn+' route check');
 }
 assert.equal((sql.match(/where r\.slug=p_slug/g)||[]).length,3);
 assert.doesNotMatch(sql,/drop table public\.cithela_public_booking_settings/);
});

test('professional agenda lets authorized owners choose default booking-page language',()=>{
  const html=read('index.html');
  assert.match(html,/id="professional-booking-language" disabled/);
  assert.match(html,/Idioma de la interfaz y reservas/);
  assert.match(html,/onchange="changeProfessionalBookingLanguage\(this\)"/);
  assert.match(html,/id="professional-booking-language-status"/);
  assert.match(html,/publicBookingConfig,professionalBookingShare,(?:professionalPackages,)?savePersonTerm,signOut,bootstrap/);
  assert.match(html,/id="professional-booking-language-settings" class="cithela-locale-quick" hidden/);
  assert.match(html,/const manageAllowed=active&&\['owner','admin'\]/);
  assert.match(html,/if\(manageAllowed&&s\.tenant\?\.id\)void loadProfessionalBookingLanguage/);
  assert.match(html,/p_tenant_id:tenantId,\s*p_save:locale!==undefined,\s*p_locale:locale\?\?null/);
  assert.match(html,/toast\('Idioma guardado\.'/);
  assert.match(html,/field\.value=cache\.locale\|\|'es'/);
  const js=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
    .map(m=>m[1]).filter(s=>s.trim());
  for(const source of js)assert.doesNotThrow(()=>new Function(source));
});

test('booking page honors professional default locale, with patient override taking priority',()=>{
  const html=read('reservar.html');
  assert.match(html,/const urlLocale=qs\.get\('lang'\)==='en'\|\|qs\.get\('lang'\)==='es'\?qs\.get\('lang'\):null/);
  assert.match(html,/if\(!urlLocale\)lang=x\.locale==='en'\?'en':'es'/);
  assert.doesNotMatch(html,/!navigator\.language\.toLowerCase\(\)\.startsWith\('en'\)/);
  assert.match(html,/lang=lang==='es'\?'en':'es';i18n\(\)/);
});


test('read-only public booking share requires tenant membership and keeps settings protected',()=>{
 const sql=read('sql/20261116_professional_booking_share.sql');
 assert.match(sql,/m\.user_id=auth\.uid\(\)/);
 assert.match(sql,/m\.role in \('owner','admin','operator'\)/);
 assert.match(sql,/t\.status='active'/);
 assert.match(sql,/security definer set search_path=''/);
 assert.match(sql,/security invoker set search_path=''/);
 assert.match(sql,/revoke all on function public\.cithela_professional_booking_share\(uuid\) from public,anon/);
 assert.match(sql,/grant execute on function public\.cithela_professional_booking_share\(uuid\) to authenticated/);
 const ui=read('compartir.html');
 assert.match(ui,/\.in\('role',\['owner','admin','operator'\]\)/);
 assert.match(ui,/\$\('settings-section'\)\.hidden=!canManage/);
 assert.match(ui,/await client\.rpc\('cithela_professional_booking_share'/);
});


test('public booking stages expose catalog before identity and preserve navigation',()=>{
 const html=read('reservar.html');
 const start=html.indexOf('function showBookingStage(stage){');
 const end=html.indexOf('function i18n(){',start);
 assert.ok(start>0&&end>start);
 const els=Object.fromEntries(['booking-progress','step-service','step-date','step-contact','success','continue-time','service','resource','date-summary','slots'].map(id=>[id,{hidden:true,value:'',children:[],scrollIntoView(){}}]));
 const steps=Array.from({length:2},()=>({current:false,done:false,classList:{toggle(k,v){this.owner.done=v}},setAttribute(){this.current=true},removeAttribute(){this.current=false}}));
 for(const step of steps)step.classList.owner=step;
 els['booking-progress'].children=steps;els.service.value='svc';els.resource.value='staff';
 els.slots.children=[{}];
 const flow=new Function('$','data',`let bookingStage=1,loading=false,chosen='',updates=0,healthLoading=false,healthEnabled=false;function selectedHealthRate(){return null}function loadSlots(){}function updateContact(){updates++} `+html.slice(start,end)+`;return {showBookingStage,goToBookingStage,choose(){chosen='13:30'},busy(){loading=true},updates:()=>updates};`)(
  id=>els[id],{services:[{id:'svc',name:'Consulta'}],resources:[{id:'staff',name:'Profesional'}]});
 flow.showBookingStage(1);
 assert.equal(els['step-service'].hidden,false);assert.equal(els['step-contact'].hidden,true);
 flow.goToBookingStage(2);
 assert.equal(els['step-date'].hidden,false);assert.equal(els['date-summary'].textContent,'Consulta · Profesional');
 flow.goToBookingStage(3);assert.equal(els['step-contact'].hidden,true);
 flow.choose();flow.goToBookingStage(3);
 assert.equal(els['step-contact'].hidden,false);assert.equal(steps[1].current,true);assert.equal(steps[0].done,true);
 flow.goToBookingStage(2);assert.equal(els['continue-time'].disabled,false);
 flow.goToBookingStage(3);flow.busy();flow.goToBookingStage(2);assert.equal(els['step-contact'].hidden,false);
 flow.showBookingStage(4);assert.equal(els.success.hidden,false);assert.equal(els['step-contact'].hidden,true);
 assert.match(html,/!session\|\|!\$\('full-name'\)/);
 assert.match(html,/if\(loading\|\|healthLoading\|\|!chosen\|\|!session\|\|!data\)return/);
});
test('public booking return validates selection and ignores stale availability results',()=>{
 const html=read('reservar.html');
 assert.match(html,/const returning=!!restore\.time&&\$\('service'\)\.value===restore\.service&&\$\('resource'\)\.value===restore\.resource&&\$\('date'\)\.value===restore\.date/);
 assert.match(html,/if\(serial!==slotSerial\|\|loadSlots\.key!==key\)return/);
 assert.match(html,/if\(String\(e\?\.message\)==='slot_unavailable'\)\{showBookingStage\(2\);loadSlots\(\)\}/);
 assert.match(html,/loading=false;\$\('verify-otp'\)\.disabled=false;updateContact\(\)/);
});


test('Google sign-in is opt-in by live provider availability and preserves the verified booking path',async()=>{
 const html=read('reservar.html');
 const start=html.indexOf('async function loadGoogleAvailability(){');
 const end=html.indexOf('async function signIn(){',start);
 assert.ok(start>0&&end>start);
 const els=Object.fromEntries(['google-entry','sign-in-google','send-email'].map(id=>[id,{hidden:true,disabled:false}]));
 let enabled=false,networkError=false,oauthError=false,requests=[],notice='';
 const auth={async signInWithOAuth(options){requests.push(options);return {error:oauthError?Error('denied'):null}}};
 const flow=new Function('$','fetch','client','msg',`
 let googleAvailable=false,loading=false,session=null,chosen='10:00',bookingStage=3;
 const URL_SUPA='https://test.invalid',KEY_SUPA='publishable-test';
 const bookingRedirectUrl=()=> 'https://booking.example.invalid/reservar.html?c=sample&time=10%3A00';
 const t=x=>x;function updateContact(){} function prepareIntent(){return true} function clearIntent(){}
 `+html.slice(start,end)+`;return {loadGoogleAvailability,signInGoogle,setStage(x){bookingStage=x},setSession(x){session=x}};`)(
 id=>els[id],async()=>{if(networkError)throw Error('offline');return {ok:true,json:async()=>({external:{google:enabled}})}},
 {auth},x=>{notice=x});
 await flow.loadGoogleAvailability();assert.equal(els['google-entry'].hidden,true);
 await flow.signInGoogle();assert.equal(requests.length,0);
 enabled=true;await flow.loadGoogleAvailability();assert.equal(els['google-entry'].hidden,false);
 flow.setStage(2);await flow.signInGoogle();assert.equal(requests.length,0);
 flow.setStage(3);flow.setSession({user:{}});await flow.signInGoogle();assert.equal(requests.length,0);
 flow.setSession(null);oauthError=true;await flow.signInGoogle();
 assert.equal(requests[0].provider,'google');assert.match(requests[0].options.redirectTo,/time=10%3A00/);
 assert.equal(notice,'googleFailed');assert.equal(els['send-email'].disabled,false);
 networkError=true;await flow.loadGoogleAvailability();assert.equal(els['google-entry'].hidden,true);
 assert.match(html,/id="sign-in-google"/);assert.match(html,/email_confirmed_at/);
 assert.match(html,/if\(loading\|\|healthLoading\|\|!chosen\|\|!session\|\|!data\)return/);
});
,'localIntentId',
    source+'; return bookingRedirectUrl();');
  const fields={service:{value:'service-id'},resource:{value:'staff-id'},date:{value:'2026-12-01'}};
  const value=factory(URL,{origin:'https://example.org',pathname:'/cithela/reservar.html'},
    'dentist','en',{tenant_id:'tenant-id'},'13:30',id=>fields[id]);
  const url=new URL(value);
  assert.equal(url.searchParams.get('lang'),'en');
  assert.equal(url.searchParams.get('c'),'dentist');
  assert.equal(url.searchParams.get('service'),'service-id');
  assert.equal(url.searchParams.get('resource'),'staff-id');
  assert.equal(url.searchParams.get('date'),'2026-12-01');
  assert.equal(url.searchParams.get('time'),'13:30');
  for(const secret of ['email','name','token','person'])assert.equal(url.searchParams.has(secret),false);
});

test('tenant logo is limited to immutable image path in that tenant public branding bucket',()=>{
  const html=read('reservar.html');
  const start=html.indexOf('function tenantBrandLogoUrl(x){');
  const end=html.indexOf('function applyTenantBrand(x){',start);
  assert.ok(start>0&&end>start);
  const source=html.slice(start,end);
  const logo=new Function('URL_SUPA',source+';return tenantBrandLogoUrl;')('https://example.supabase.co');
  const id='aabbccdd-1111-2222-3333-444455556666';
  const path=id+'/logo-'+'a'.repeat(32)+'.png';
  assert.match(logo({tenant_id:id,logo_object_path:path}),/cithela-branding/);
  assert.equal(logo({tenant_id:id,logo_object_path:'another-tenant/logo-'+'a'.repeat(32)+'.png'}),'');
  assert.equal(logo({tenant_id:id,logo_object_path:id+'/private.pdf'}),'');
});

test('booking sharing distinguishes expired subscription and hides inactive QR actions',()=>{
  const html=read('compartir.html');
  const sql=read('sql/20261115_public_booking_error_clarity.sql');
  assert.match(sql,/code','subscription_required'/);
  assert.match(sql,/code','services_missing'/);
  assert.match(sql,/code','resources_missing'/);
  assert.match(sql,/code','hours_missing'/);
  assert.match(html,/commercial_status==='trial_expired'/);
  assert.match(html,/El período de prueba o la suscripción no permiten nuevas reservas/);
  assert.match(html,/settings\.enabled&&settings\.commercial_can_book!==false/);
  assert.match(html,/\$\(key\)\.disabled=!active/);
  assert.match(html,/QR disponible después de activar las reservas/);
});

test('public booking keeps an accessible, subtle language switch',()=>{
  const html=read('reservar.html');
  assert.match(html,/<button id="language" type="button" aria-label="Cambiar idioma a inglés" title="English">EN<\/button>/);
  assert.match(html,/\.top button\{background:transparent;/);
  assert.doesNotMatch(html,/\.top button,\.btn\.secondary,\.step/);
  assert.match(html,/\$\('language'\)\.textContent=lang==='es'\?'EN':'ES';/);
  assert.match(html,/\$\('language'\)\.setAttribute\('aria-label'/);
  assert.match(html,/\$\('language'\)\.addEventListener\('click'/);
});

test('professional agenda keeps link/QR available and gates copy/share on a validated active URL',()=>{
  const html=read('index.html');
  assert.match(html,/id="professional-public-booking-shortcut" class="cithela-top-share" hidden/);
  assert.ok(html.indexOf('id="professional-public-booking-shortcut"')<
    html.indexOf('id="professional-tabs"'),'share controls are above professional navigation');
  assert.match(html,/class="cithela-booking-shortcut__link" id="professional-share-qr" href="\.\/compartir\.html"/);
   assert.match(html,/section\.hidden=!allowed/);
   assert.match(html,/button\.disabled=!ready/);
  assert.match(html,/id="professional-share-copy"/);
  assert.match(html,/id="professional-share-native"/);
  assert.match(html,/const shareAllowed=active&&\['owner','admin','operator'\]/);
  assert.match(html,/data\.enabled===true&&/);
  assert.match(html,/updateProfessionalBookingShareVisibility/);
  assert.doesNotMatch(html,/id="cfg-section-public-booking"/);
  assert.match(html,/id="professional-booking-language-es"/);
  assert.match(html,/id="professional-booking-language-en"/);
  assert.match(html,/function chooseProfessionalBookingLanguage\(locale\)/);
  assert.match(html,/id="professional-quick-actions"/);
});

test('booking link name is generated from familiar business name and changing it is opt-in',()=>{
 const html=read('compartir.html');
 const start=html.indexOf('function linkNameFromBrand(name){');
 const end=html.indexOf('function updateLinkNamePreview(){',start);
 assert.ok(start>=0&&end>start);
 const linkName=new Function(html.slice(start,end)+';return linkNameFromBrand')();
 assert.equal(linkName('Consultorio odontológico'),'consultorio-odontologico');
 assert.equal(linkName('Alma y Pampa'),'alma-y-pampa');
 assert.equal(linkName('Tovar & Associates Inc'),'tovar-associates-inc');
 assert.equal(linkName('CITHELA'),'cithela-turnos');
 assert.match(html,/id="suggest-slug"/);
 assert.match(html,/Nombre de tu enlace/);
 assert.match(html,/El enlace anterior seguirá funcionando/);
 assert.match(html,/settings=x;\$\('slug'\)\.value=x.slug/);
 assert.match(html,/\$\('tenant-wrap'\)\.hidden=rows\.length===1/);
});
test('old booking link slug routes stay bound to same tenant across catalog, slots and email attach',()=>{
 const sql=read('sql/20261115_public_booking_slug_routes.sql');
 assert.match(sql,/create table if not exists public\.cithela_public_booking_slug_routes/);
 assert.match(sql,/alter table public\.cithela_public_booking_slug_routes enable row level security/);
 assert.match(sql,/revoke all on public\.cithela_public_booking_slug_routes from public,anon,authenticated/);
 assert.match(sql,/create trigger cithela_track_public_booking_slug/);
 assert.match(sql,/errcode='23505'/);
 for(const fn of ['public_booking_attach','public_booking_catalog','public_booking_slots']){
   assert.ok(sql.includes('FUNCTION cithela_private.'+fn+'('),fn+' route check');
 }
 assert.equal((sql.match(/where r\.slug=p_slug/g)||[]).length,3);
 assert.doesNotMatch(sql,/drop table public\.cithela_public_booking_settings/);
});

test('professional agenda lets authorized owners choose default booking-page language',()=>{
  const html=read('index.html');
  assert.match(html,/id="professional-booking-language" disabled/);
  assert.match(html,/Idioma de la interfaz y reservas/);
  assert.match(html,/onchange="changeProfessionalBookingLanguage\(this\)"/);
  assert.match(html,/id="professional-booking-language-status"/);
  assert.match(html,/publicBookingConfig,professionalBookingShare,(?:professionalPackages,)?savePersonTerm,signOut,bootstrap/);
  assert.match(html,/id="professional-booking-language-settings" class="cithela-locale-quick" hidden/);
  assert.match(html,/const manageAllowed=active&&\['owner','admin'\]/);
  assert.match(html,/if\(manageAllowed&&s\.tenant\?\.id\)void loadProfessionalBookingLanguage/);
  assert.match(html,/p_tenant_id:tenantId,\s*p_save:locale!==undefined,\s*p_locale:locale\?\?null/);
  assert.match(html,/toast\('Idioma guardado\.'/);
  assert.match(html,/field\.value=cache\.locale\|\|'es'/);
  const js=[...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)]
    .map(m=>m[1]).filter(s=>s.trim());
  for(const source of js)assert.doesNotThrow(()=>new Function(source));
});

test('booking page honors professional default locale, with patient override taking priority',()=>{
  const html=read('reservar.html');
  assert.match(html,/const urlLocale=qs\.get\('lang'\)==='en'\|\|qs\.get\('lang'\)==='es'\?qs\.get\('lang'\):null/);
  assert.match(html,/if\(!urlLocale\)lang=x\.locale==='en'\?'en':'es'/);
  assert.doesNotMatch(html,/!navigator\.language\.toLowerCase\(\)\.startsWith\('en'\)/);
  assert.match(html,/lang=lang==='es'\?'en':'es';i18n\(\)/);
});


test('read-only public booking share requires tenant membership and keeps settings protected',()=>{
 const sql=read('sql/20261116_professional_booking_share.sql');
 assert.match(sql,/m\.user_id=auth\.uid\(\)/);
 assert.match(sql,/m\.role in \('owner','admin','operator'\)/);
 assert.match(sql,/t\.status='active'/);
 assert.match(sql,/security definer set search_path=''/);
 assert.match(sql,/security invoker set search_path=''/);
 assert.match(sql,/revoke all on function public\.cithela_professional_booking_share\(uuid\) from public,anon/);
 assert.match(sql,/grant execute on function public\.cithela_professional_booking_share\(uuid\) to authenticated/);
 const ui=read('compartir.html');
 assert.match(ui,/\.in\('role',\['owner','admin','operator'\]\)/);
 assert.match(ui,/\$\('settings-section'\)\.hidden=!canManage/);
 assert.match(ui,/await client\.rpc\('cithela_professional_booking_share'/);
});


test('public booking stages expose catalog before identity and preserve navigation',()=>{
 const html=read('reservar.html');
 const start=html.indexOf('function showBookingStage(stage){');
 const end=html.indexOf('function i18n(){',start);
 assert.ok(start>0&&end>start);
 const els=Object.fromEntries(['booking-progress','step-service','step-date','step-contact','success','continue-time','service','resource','date-summary','slots'].map(id=>[id,{hidden:true,value:'',children:[],scrollIntoView(){}}]));
 const steps=Array.from({length:4},()=>({current:false,done:false,classList:{toggle(k,v){this.owner.done=v}},setAttribute(){this.current=true},removeAttribute(){this.current=false}}));
 for(const step of steps)step.classList.owner=step;
 els['booking-progress'].children=steps;els.service.value='svc';els.resource.value='staff';
 els.slots.children=[{}];
 const flow=new Function('$','data',`let bookingStage=1,loading=false,chosen='',updates=0;function loadSlots(){}function updateContact(){updates++} `+html.slice(start,end)+`;return {showBookingStage,goToBookingStage,choose(){chosen='13:30'},busy(){loading=true},updates:()=>updates};`)(
  id=>els[id],{services:[{id:'svc',name:'Consulta'}],resources:[{id:'staff',name:'Profesional'}]});
 flow.showBookingStage(1);
 assert.equal(els['step-service'].hidden,false);assert.equal(els['step-contact'].hidden,true);
 flow.goToBookingStage(2);
 assert.equal(els['step-date'].hidden,false);assert.equal(els['date-summary'].textContent,'Consulta · Profesional');
 flow.goToBookingStage(3);assert.equal(els['step-contact'].hidden,true);
 flow.choose();flow.goToBookingStage(3);
 assert.equal(els['step-contact'].hidden,false);assert.equal(steps[2].current,true);assert.equal(steps[1].done,true);
 flow.goToBookingStage(2);assert.equal(els['continue-time'].disabled,false);
 flow.goToBookingStage(3);flow.busy();flow.goToBookingStage(2);assert.equal(els['step-contact'].hidden,false);
 flow.showBookingStage(4);assert.equal(els.success.hidden,false);assert.equal(els['step-contact'].hidden,true);
 assert.match(html,/!session\|\|!\$\('full-name'\)/);
 assert.match(html,/if\(loading\|\|healthLoading\|\|!chosen\|\|!session\|\|!data\)return/);
});
test('public booking return validates selection and ignores stale availability results',()=>{
 const html=read('reservar.html');
 assert.match(html,/const returning=!!restore\.time&&\$\('service'\)\.value===restore\.service&&\$\('resource'\)\.value===restore\.resource&&\$\('date'\)\.value===restore\.date/);
 assert.match(html,/if\(serial!==slotSerial\|\|loadSlots\.key!==key\)return/);
 assert.match(html,/if\(String\(e\?\.message\)==='slot_unavailable'\)\{showBookingStage\(2\);loadSlots\(\)\}/);
 assert.match(html,/loading=false;\$\('verify-otp'\)\.disabled=false;updateContact\(\)/);
});


test('Google sign-in is opt-in by live provider availability and preserves the verified booking path',async()=>{
 const html=read('reservar.html');
 const start=html.indexOf('async function loadGoogleAvailability(){');
 const end=html.indexOf('async function signIn(){',start);
 assert.ok(start>0&&end>start);
 const els=Object.fromEntries(['google-entry','sign-in-google','send-email'].map(id=>[id,{hidden:true,disabled:false}]));
 let enabled=false,networkError=false,oauthError=false,requests=[],notice='';
 const auth={async signInWithOAuth(options){requests.push(options);return {error:oauthError?Error('denied'):null}}};
 const flow=new Function('$','fetch','client','msg',`
 let googleAvailable=false,loading=false,session=null,chosen='10:00',bookingStage=3;
 const URL_SUPA='https://test.invalid',KEY_SUPA='publishable-test';
 const bookingRedirectUrl=()=> 'https://booking.example.invalid/reservar.html?c=sample&time=10%3A00';
 const t=x=>x;function updateContact(){}
 `+html.slice(start,end)+`;return {loadGoogleAvailability,signInGoogle,setStage(x){bookingStage=x},setSession(x){session=x}};`)(
 id=>els[id],async()=>{if(networkError)throw Error('offline');return {ok:true,json:async()=>({external:{google:enabled}})}},
 {auth},x=>{notice=x});
 await flow.loadGoogleAvailability();assert.equal(els['google-entry'].hidden,true);
 await flow.signInGoogle();assert.equal(requests.length,0);
 enabled=true;await flow.loadGoogleAvailability();assert.equal(els['google-entry'].hidden,false);
 flow.setStage(2);await flow.signInGoogle();assert.equal(requests.length,0);
 flow.setStage(3);flow.setSession({user:{}});await flow.signInGoogle();assert.equal(requests.length,0);
 flow.setSession(null);oauthError=true;await flow.signInGoogle();
 assert.equal(requests[0].provider,'google');assert.match(requests[0].options.redirectTo,/time=10%3A00/);
 assert.equal(notice,'googleFailed');assert.equal(els['send-email'].disabled,false);
 networkError=true;await flow.loadGoogleAvailability();assert.equal(els['google-entry'].hidden,true);
 assert.match(html,/id="sign-in-google"/);assert.match(html,/email_confirmed_at/);
 assert.match(html,/if\(loading\|\|healthLoading\|\|!chosen\|\|!session\|\|!data\)return/);
});


test('server confirmation policy is manual by default and does not trust browser input',()=>{
 const sql=read('booking-confirmation/REVIEW-CANDIDATE.sql');
 assert.match(sql,/auto_confirm boolean not null default false/);
 assert.match(sql,/m\.role in \('owner','admin'\) for share/);
 assert.match(sql,/v_service\.deposit_amount_minor,0\)=0/);
 assert.match(sql,/not coalesce\(cithela_private\.cithela_health_ready\(p_tenant_id\),false\)/);
 assert.match(sql,/case when v_auto_confirm then 'confirmed' else 'pending' end/);
 assert.match(sql,/v_existing\.response \|\| jsonb_build_object\('replayed',true\)/);
 assert.ok(sql.indexOf('slot_unavailable')<sql.indexOf('v_auto_confirm:=coalesce'));
});
test('public success distinguishes confirmed from pending using the server response',()=>{
 const html=read('reservar.html');
 const start=html.indexOf('function renderBookingSuccess(){'),end=html.indexOf('function i18n(){',start);
 const nodes={'success-heading':{},'success-text':{}};
 const render=new Function('$','t','successStatus',html.slice(start,end)+';renderBookingSuccess();');
 render(id=>nodes[id],x=>x,'confirmed');assert.equal(nodes['success-heading'].textContent,'confirmedHeading');assert.equal(nodes['success-text'].textContent,'confirmedBody');
 render(id=>nodes[id],x=>x,'pending');assert.equal(nodes['success-heading'].textContent,'requestReceived');assert.equal(nodes['success-text'].textContent,'pending');
 assert.match(html,/result\?\.appointment\?\.status==='confirmed'/);
});
test('professional booking policy and attention strip distinguish unread and pending and default to silent',()=>{
 const html=read('index.html');
 assert.match(html,/id="professional-booking-alert" hidden/);
 assert.match(html,/aria-live="polite"/);
 assert.match(html,/bookingAlertUnread\.add\(id\)/);
 assert.match(html,/scope!==bookingAlertScope/);
 assert.match(html,/a\.status==='pending'/);
 assert.match(html,/localStorage\.getItem\('cithela-booking-sound:'\+scope\)==='1'/);
 assert.match(html,/cithela_booking_confirmation_get/);
 assert.match(html,/cithela_booking_confirmation_set/);
});
