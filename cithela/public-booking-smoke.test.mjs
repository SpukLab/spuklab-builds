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
  assert.match(html,/cithela_public_booking_create_v2/);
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
  const factory=new Function('URL','location','slug','lang','data','chosen','$',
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
 assert.match(html,/settings=x;\$\('slug'\)\.value=initialLinkName\(x\)/);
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
 assert.match(html,/if\(code==='slot_unavailable'\)\{showBookingStage\(2\);loadSlots\(\);msg/);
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

test('generated inactive link defaults to commercial name, preserving active and custom links',()=>{const html=read('compartir.html');const start=html.indexOf('function linkNameFromBrand(name){'),end=html.indexOf('function saveFeedback(',start);const suggest=new Function(html.slice(start,end)+';return initialLinkName')();assert.equal(suggest({enabled:false,slug:'c-f07e9cca5c9f',tenant_name:'ManiCurate'}),'manicurate');assert.equal(suggest({enabled:true,slug:'c-f07e9cca5c9f',tenant_name:'ManiCurate'}),'c-f07e9cca5c9f');assert.equal(suggest({enabled:false,slug:'mi-enlace',tenant_name:'ManiCurate'}),'mi-enlace')});
test('save reports pending, success and error near action; sharing stays explicitly opt-in',()=>{const html=read('compartir.html');assert.match(html,/id="save-feedback" class="info" role="status"/);assert.match(html,/saveFeedback\('Guardando configuración/);assert.match(html,/saveFeedback\('Configuración guardada/);assert.match(html,/saveFeedback\('No se pudo guardar/);assert.match(html,/id="show-saved-link"/);assert.match(html,/confirm\('¿Habilitar reservas públicas/);});

test('booking receipt reflects stored state and never treats missing result as confirmation',()=>{
 const html=read('reservar.html'),start=html.indexOf('function bookingOutcome('),end=html.indexOf('function renderBookingReceipt(',start);
 const outcome=new Function(html.slice(start,end)+';return bookingOutcome')();
 assert.equal(outcome(null),'unknown');assert.equal(outcome({status:'confirmed'}),'unknown');
 assert.equal(outcome({id:'a',status:'confirmed'}),'confirmed');
 assert.equal(outcome({id:'a',status:'pending',deposit_amount_minor:0}),'pending');
 assert.equal(outcome({id:'a',status:'pending',deposit_amount_minor:1000,deposit_status:'requested'}),'deposit');
 assert.equal(outcome({id:'a',status:'pending',deposit_amount_minor:1000,deposit_status:'paid'}),'pending');
 assert.equal(outcome({id:'a',status:'cancelled'}),'cancelled');
 assert.match(html,/Todavía no tenés un turno confirmado/);
 assert.match(html,/Revisá Mis turnos antes de volver a intentarlo/);
 assert.match(html,/appointment:selectedRate&&result\.replayed\?null:result\.appointment/);
 assert.match(html,/p_slug:slug,p_tenant_id:data\.tenant_id/);
});
test('professional selects confirmation policy with automatic default for new settings',()=>{
 const html=read('compartir.html');
 assert.match(html,/id="confirmation-mode"/);
 assert.match(html,/p_confirmation_mode:\$\('confirmation-mode'\)\.value/);
 assert.match(html,/cithela_public_booking_config_v2/);
 const sql=read('sql-review/public-booking-confirmation-20261219.sql');
 assert.match(sql,/confirmation_mode text NOT NULL DEFAULT 'manual'/);
 assert.match(sql,/ALTER COLUMN confirmation_mode SET DEFAULT 'automatic'/);
 assert.match(sql,/v_appt\.deposit_amount_minor=0 AND v_appt\.deposit_status='not_required'/);
 assert.match(sql,/NOT coalesce\(\(v_out->>'replayed'\)::boolean,false\)/);
 assert.match(sql,/SECURITY INVOKER/);
});

test('settings compare saved values and show persistent save state',()=>{
 const html=read('compartir.html'),start=html.indexOf('function bookingSettingsChanged('),end=html.indexOf('function draftSettings(',start);
 const changed=new Function(html.slice(start,end)+';return bookingSettingsChanged')();
 const saved={slug:'example',locale:'es',enabled:true,confirmation_mode:'automatic'};
 assert.equal(changed(saved,{...saved}),false);
 for(const draft of [{slug:'other'},{locale:'en'},{enabled:false},{confirmation_mode:'manual'}])assert.equal(changed(saved,{...saved,...draft}),true);
 assert.match(html,/renderSaveState\('saving'\)/);
 assert.match(html,/renderSaveState\('saved'\)/);
 assert.match(html,/renderSaveState\('error'\)/);
 assert.match(html,/✓ Cambios guardados/);
 assert.match(html,/Tenés cambios sin guardar/);
 assert.match(html,/if\(!bookingSettingsChanged\(settings,draftSettings\(\)\)\)\{showUnsavedSettings\(\);return\}/);
});
