import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
const slice=(start,end)=>html.slice(html.indexOf(start),html.indexOf(end,html.indexOf(start)));

test('application JS parses, with no duplicate HTML ids',()=>{
 const m=html.match(/<script>([\s\S]*?)<\/script>/);
 assert.ok(m,'main script');
 assert.doesNotThrow(()=>new Function(m[1]));
 const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
 assert.equal(ids.length,new Set(ids).size,'HTML ids are unique');
});

test('professional navigation has five primary tasks; reports remain reachable',()=>{
 const nav=slice('<div id="screen-medico"','<div id="p-medico-agenda"').match(/<div class="tabs"[^>]*>([\s\S]*?)<\/div>/)?.[1];
 assert.ok(nav);
 assert.equal((nav.match(/<button /g)||[]).length,5);
 for(const id of ['agenda','personas','nuevo','config'])assert.ok(nav.includes('id="medico-tab-'+id+'"'));
 assert.ok(nav.includes('id="cloud-wa-tab"'));
 assert.doesNotMatch(nav,/>Reportes<\/button>/);
 assert.match(html,/id="p-medico-config"[\s\S]*?Reportes y exportaciones/);
 assert.match(html,/id="p-medico-reportes"[\s\S]*?Volver a Ajustes/);
});

test('appointments before weekly metrics; people search before collapsed add form',()=>{
 const agenda=slice('id="p-medico-agenda"','id="p-medico-pacientes"');
 assert.ok(agenda.indexOf('id="agenda-list"')<agenda.indexOf('id="stats"'));
 assert.match(agenda,/medico-tab-nuevo/);
 const people=slice('id="p-medico-pacientes"','id="p-medico-nuevo"');
 assert.ok(people.indexOf('id="s-pac"')<people.indexOf('id="person-create-details"'));
 assert.match(people,/<details class="cithela-config-group person-create" id="person-create-details">/);
 assert.doesNotMatch(people,/<details[^>]*person-create[^>]*open/);
});

test('configuration prioritizes daily use; nested details remain balanced',()=>{
 const cfg=slice('id="p-medico-config"','<div class="byline">');
 const order=[...cfg.matchAll(/id="cfg-section-([^"]+)"/g)].map(m=>m[1]);
 assert.deepEqual(order,['hours','availability','services','resources','reminders','calendar','business','professional-preferences','branding','payments','cloud','infrastructure','security']);
 const nav=slice('<div id="screen-medico"','<div id="p-medico-agenda"');
 assert.ok(nav.includes('id="professional-public-booking-shortcut"'),'share shortcut moves to professional header');
 assert.ok(nav.indexOf('id="professional-public-booking-shortcut"')<nav.indexOf('id="professional-tabs"'));
 assert.equal(cfg.includes('id="professional-public-booking-shortcut"'),false,'do not repeat the share shortcut in settings');
 assert.ok(nav.includes('id="professional-booking-language"'),'language is visible in professional header');
 assert.equal(cfg.includes('id="professional-booking-language"'),false,'language must not be buried in settings');
 assert.ok(cfg.indexOf('id="cfg-section-infrastructure"')>cfg.indexOf('id="cfg-section-cloud"'),'advanced diagnostics stays inside account section');
 assert.match(cfg,/id="cfg-section-resources" hidden/);
 let depth=0;
 for(const token of (cfg.match(/<\/?details\b[^>]*>/g)||[])){
   depth+=token.startsWith('</')?-1:1;
   assert.ok(depth>=0,'details cannot close before opening');
 }
 assert.equal(depth,0,'every details closes');
});

test('report shortcut follows operational configuration and infrastructure',()=>{
 const cfg=slice('id="p-medico-config"','<div class="byline">');
 const reportPos=cfg.indexOf('class="mb ghost settings-report-link"');
 assert.ok(reportPos>cfg.indexOf('id="cfg-section-hours"'),'horarios first');
 assert.ok(reportPos>cfg.indexOf('id="cfg-section-security"'),'reports are last');
 assert.match(cfg.slice(0,reportPos),/Agenda y atención[\s\S]*?Establecimiento[\s\S]*?Cuenta y herramientas/);
});

test('login is CITHELA branded rather than tenant palette or local workspace',()=>{
 const loginCss=html.slice(html.indexOf('#screen-login{'),html.indexOf('}',html.indexOf('#screen-login{')));
 for(const css of ['--teal:#2f7d73','--teal2:#23665e','--ink:#243733','--bg:#f5f7f4'])
   assert.ok(loginCss.includes(css),'missing fixed login color '+css);
 assert.match(html,/if\(lb\)lb\.textContent='CITHELA'/);
 assert.match(html,/if\(lm\)lm\.textContent='Agenda · Organiza · Conecta'/);
 assert.match(html,/function renderProfessionalMode\(\)[\s\S]*?applyCithelaTheme\(tenant\?\.brand_theme\|\|'sage'\)/);
});

test('establishment is the primary brand in professional header without recoloring login',()=>{
 const nav=slice('<div id="screen-medico"','<div id="p-medico-agenda"');
 assert.match(nav,/id="professional-brand"/);
 assert.match(nav,/id="professional-business-name"/);
 assert.match(nav,/Agenda con CITHELA/);
 assert.match(nav,/id="professional-tenant-logo"/);
 assert.doesNotMatch(nav,/class="nb1 js-app-brand"/);
 const render=slice('function renderProfessionalMode(){','function renderReportSource(){');
 assert.match(render,/displayName=active/);
 assert.match(render,/tenant\?\.display_name/);
 assert.match(render,/businessName\.textContent=displayName/);
 assert.match(render,/classList\.toggle\('has-tenant-logo',!!url\)/);
 assert.match(html,/\.professional-brand\.has-tenant-logo::before\{display:none/);
 assert.match(html,/#screen-login\{/);
});

test('patient workspace uses larger company logo or tenant monogram and keeps names escaped',()=>{
 const portal=slice('function renderPatientPortalCards(){','async function patientRefreshPortal(){');
 assert.match(portal,/class="tenant-card-logo"/);
 assert.match(portal,/class="tenant-card-fallback"/);
 assert.match(portal,/class="sh tenant-business-title"/);
 assert.match(portal,/escHtml\(profile\.tenant_name\|\|'Establecimiento'\)/);
 assert.match(portal,/escHtml\(profile\.name\)/);
 assert.match(html,/\.patient-workspace \.tenant-card-logo,\.patient-workspace \.tenant-card-fallback\{width:64px;height:64px/);
});

test('mobile supports zoom, minimum touch targets and keyboard calendar',()=>{
 assert.match(html,/name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"/);
 assert.doesNotMatch(html,/<meta[^>]*maximum-scale=1/);
 assert.match(html,/\.wn-btn\{width:44px;height:44px/);
 assert.match(html,/\.cday\{min-height:48px/);
 assert.match(html,/return`<button type="button" class="cday/);
 assert.match(html,/aria-pressed="\$\{sel\}"/);
 assert.match(html,/\.contact-note,\.hint,\.ops-note,\.block-meta,\.slot-note\{font-size:\.75rem/);
});

test('old local backup clearly does not represent a Supabase cloud backup',()=>{
 const reports=slice('id="p-medico-reportes"','id="p-medico-config"');
 assert.match(reports,/No respalda datos de Supabase Cloud/);
});

test('logo upload accepts iPhone image formats and prepares photos before sending to Storage',()=>{
 assert.match(html,/id="cloud-brand-logo"[^>]*accept="image\/\*,\.heic,\.heif"/);
 assert.match(html,/function imageTypeForBrand\(file\)/);
 assert.match(html,/async function prepareCloudBrandImage\(file\)/);
 assert.match(html,/file\.size>15\*1024\*1024/);
 assert.match(html,/canvas\.toBlob\(resolve,'image\/jpeg',quality\)/);
 assert.match(html,/blob\.size<=524288/);
 assert.match(html,/new File\(\[blob\],'logo\.jpg',\{type:'image\/jpeg'\}\)/);
 assert.match(html,/async function selectCloudBrandLogo\(input\)/);
 assert.match(html,/await prepareCloudBrandImage\(selected\)/);
 assert.match(html,/id="cloud-brand-feedback"[^>]*role="status"/);
 assert.match(html,/class="cloud-brand-selected"/);
 assert.match(html,/uploadBrandLogo\(\{/);
});

test('logo failures remain visible, without modifying booking or Storage policy',()=>{
 assert.match(html,/cloudBrandFeedback\('No se guardó el logo: '\+message\)/);
 assert.match(html,/cloudBrandFeedback\('Logo subido\. Vinculándolo al establecimiento…'\)/);
 assert.match(html,/cloudBrandFeedback\('Identidad visual guardada correctamente/);
 assert.match(html,/cloudBrandSelectionId/);
 assert.match(html,/cloudBrandProcessing/);
 assert.match(html,/clearCloudBrandPreview\(\)/);
});

test('operations queue summarizes pending confirmations, deposits and reminders without sending automatically',()=>{
 const agenda=slice('id="p-medico-agenda"','id="p-medico-pacientes"');
 assert.match(agenda,/id="ops-queue-summary"[^>]*role="status"/);
 assert.match(agenda,/Abrir el chat no confirma envío ni lectura/);
 assert.match(html,/const pendingCount=all.filter/);
 assert.match(html,/const depositCount=all.filter/);
 assert.match(html,/const reminderCount=all.filter/);
 assert.match(html,/class="aitem ops-queue-card"/);
 assert.match(html,/\.ops-queue-card \.aitem-actions\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\);\}/);
 assert.match(html,/Esta acción NO realiza ningún cobro/);
 assert.match(html,/Abrir WhatsApp no confirma envío, recepción ni lectura/);
});

test('cloud patient list separates identity and thumb-sized actions on mobile',()=>{
 assert.match(html,/class="prow cloud-person-row"/);
 assert.match(html,/class="cloud-person-actions"/);
 assert.match(html,/\.cloud-person-row\{display:grid;grid-template-columns:38px minmax\(0,1fr\)/);
 assert.match(html,/\.cloud-person-actions \.mb\{width:100%;min-height:44px;\}/);
 assert.match(html,/onclick="cloudVerFicha\('/);
 assert.match(html,/onclick="openPatientWhatsApp\('/);
});

test('cloud reminders show only actionable device advance settings, not a misleading local template',()=>{
 const section=slice('id="cfg-section-reminders"','id="cfg-section-business"');
 assert.match(section,/id="cfg-reminder-days"/);
 assert.match(section,/id="cfg-reminder-cloud-note" hidden/);
 assert.match(section,/Agenda → Preparar recordatorio/);
 assert.match(section,/id="cfg-reminder-local-template"/);
 assert.match(section,/onclick="guardarRecordatoriosConfig\(\)"/);
 assert.match(html,/function renderReminderSettingsMode\(\)/);
 assert.match(html,/if\(local\)local\.hidden=cloud/);
 assert.match(html,/if\(note\)note\.hidden=!cloud/);
 assert.match(html,/renderReminderSettingsMode\(\)/);
 assert.match(html,/c\.reminderDays=\[0,1,2,3\]\.includes\(requested\)\?requested:1/);
 assert.match(html,/if\(!professionalCloudReady\(\)\)\s+c\.reminderTemplate=/);
});
test('real multi-device probe is hidden under advanced details with explicit opt-in',()=>{
 const config=slice('id="cfg-section-cloud"','id="cfg-section-infrastructure"');
 assert.match(config,/<details class="cithela-diagnostic-details" id="cloud-diagnostics"/);
 assert.match(config,/id="cloud-probe-form"/);
 assert.match(config,/crea una persona y un turno REALES/);
 assert.match(html,/Esta prueba creará una persona y un TURNO REAL/);
 assert.match(html,/function cloudCreateProbeAppointment\(slot\)/);
 assert.match(html,/if\(!confirm\('Esta prueba creará/);
 assert.match(html,/s\.signedIn&&s\.tenant/);
});
test('professional cloud status avoids developer-only SDK and AUTH labels',()=>{
 assert.match(html,/const sdk=s\.sdk\?'Cuenta CITHELA':'Conectando cuenta'/);
 assert.match(html,/s\.signedIn\?'CONECTADO':'LOCAL'/);
});


test('professional onboarding remains accessible after invitation redirects, without URL flags',()=>{
  assert.match(html,/const CITHELA_SECOND_TENANT_PILOT=new URLSearchParams\(location.search\)\.get\('pilotTenant'\)==='1'/);
  const login=slice('id="professional-login-fields"','id="professional-password-recovery"');
  assert.match(login,/id="professional-workspace-setup" hidden/);
  assert.match(login,/id="professional-workspace-name"/);
  const fnStart=html.indexOf('function showProfessionalWorkspaceSetup(){');
  const fnEnd=html.indexOf('async function professionalCancelPilotWorkspace(){',fnStart);
  assert.ok(fnStart>=0&&fnEnd>fnStart);
  const src=html.slice(fnStart,fnEnd);
  function attempt(enabled,state){
    const el={
      'professional-login-fields':{style:{}},
      'professional-workspace-setup':{hidden:true},
      'professional-workspace-status':{textContent:''}
    };
    const fn=new Function('CITHELA_SECOND_TENANT_PILOT','CithelaCloud','$',
      src+'\nreturn showProfessionalWorkspaceSetup;')(
      enabled,{state:()=>state},id=>el[id]);
    return {result:fn(),el};
  }
  // The private bootstrap grant, not a browser query parameter, decides authorization.
  assert.equal(attempt(false,{signedIn:true,email:'a@example.test',tenant:null,membership:null}).result,true);
  assert.equal(attempt(true,{signedIn:false,email:'a@example.test',tenant:null,membership:null}).result,false);
  assert.equal(attempt(true,{signedIn:true,email:'a@example.test',tenant:{id:'tenantA'},membership:{role:'owner'}}).result,false);
  const eligible=attempt(true,{signedIn:true,email:'b@example.test',tenant:null,membership:null});
  assert.equal(eligible.result,true);
  assert.equal(eligible.el['professional-workspace-setup'].hidden,false);
  assert.match(eligible.el['professional-workspace-status'].textContent,/b@example.test/);
});

test('second-tenant registration checks patient links and never creates a tenant for an existing member',async()=>{
  const start=html.indexOf('async function professionalCreatePilotWorkspace(){');
  const end=html.indexOf('function showProfessionalPasswordRecovery(){',start);
  assert.ok(start>=0&&end>start);
  const src=html.slice(start,end);
  let state={signedIn:true,email:'operatorB@example.test',tenant:null,membership:null};
  let profiles=[],calls=0,enterCount=0;
  const inputs={
    'professional-workspace-name':{value:'Establecimiento B'},
    'professional-workspace-create':{disabled:false},
    'professional-workspace-status':{textContent:''},
    'professional-workspace-setup':{hidden:false},
    'professional-login-fields':{style:{}}
  };
  const cloud={
    state:()=>state,
    patientPortal:async()=>({ok:true,profiles}),
    bootstrap:async name=>{
      calls++;
      assert.equal(name,'Establecimiento B');
      state={...state,membership:{role:'owner'},tenant:{id:'tenantB'}};
      return {ok:true,code:'workspace_created'};
    }
  };
  const run=new Function('CITHELA_SECOND_TENANT_PILOT','CithelaCloud','$','toast','loginWithCloudSession',
    src+'\nreturn professionalCreatePilotWorkspace;')(
      true,cloud,id=>inputs[id],()=>{},async()=>{enterCount++});
  profiles=[{person_id:'existing-patient'}];
  await run();
  assert.equal(calls,0,'must reject an existing patient account');
  assert.match(inputs['professional-workspace-status'].textContent,/ficha de paciente/);
  profiles=[];
  await run();
  assert.equal(calls,1);
  assert.equal(enterCount,1);
  assert.equal(inputs['professional-workspace-setup'].hidden,true);
  await run();
  assert.equal(calls,1,'existing member cannot create another tenant through pilot setup');
});


test('pilot login visibly exposes professional signup, without exposing it in ordinary mode',()=>{
  const login=slice('id="professional-login-fields"','id="professional-workspace-setup"');
  assert.match(login,/id="professional-signup-toggle" hidden/);
  assert.match(login,/Crear cuenta profesional \(piloto\)/);
  assert.match(login,/id="professional-signup-panel" hidden/);
  for(const id of ['professional-signup-email','professional-signup-password',
    'professional-signup-password-confirm','professional-signup-button','professional-signup-status'])
    assert.match(login,new RegExp('id="'+id+'"'));
  assert.match(html,/signup\.hidden=!\(r==='medico'&&CITHELA_SECOND_TENANT_PILOT\)/);
  assert.match(html,/professionalShowPilotSignUp\(\)/);
  assert.match(html,/professionalHidePilotSignUp\(\)/);
  assert.match(html,/options:\{emailRedirectTo:redirect\}/);
  assert.match(html,/CITHELA_PUBLIC_URL\+'\?pilotTenant=1'/);
});

test('pilot operator registration validates inputs before any Supabase Auth signUp',async()=>{
  const begin=html.indexOf('async function professionalCreatePilotAccount(){');
  const end=html.indexOf('function showProfessionalWorkspaceSetup(){',begin);
  assert.ok(begin>=0&&end>begin);
  const source=html.slice(begin,end);
  const ui={
    'professional-signup-email':{value:'invalid'},
    'professional-signup-password':{value:'secreto123'},
    'professional-signup-password-confirm':{value:'secreto123'},
    'professional-signup-button':{disabled:false},
    'professional-signup-status':{textContent:''},
    'l-cloud-email':{value:''},
    'professional-signup-panel':{hidden:false},
    'professional-login-fields':{style:{}}
  };
  let calls=0;let signedIn=false;
  const cloud={
    state:()=>({signedIn:false}),
    signUp:async(email,password)=>{
      calls++;assert.equal(email,'nuevo@example.test');assert.equal(password,'secreto123');
      return {signedIn};
    }
  };
  const run=new Function('CITHELA_SECOND_TENANT_PILOT','CithelaCloud','$','showProfessionalWorkspaceSetup',
    source+'\nreturn professionalCreatePilotAccount;')(true,cloud,id=>ui[id],()=>true);
  await run();
  assert.equal(calls,0);
  assert.match(ui['professional-signup-status'].textContent,/correo electrónico válido/);
  ui['professional-signup-email'].value='nuevo@example.test';
  ui['professional-signup-password-confirm'].value='distinta';
  await run();
  assert.equal(calls,0);
  assert.match(ui['professional-signup-status'].textContent,/no coinciden/);
  ui['professional-signup-password-confirm'].value='secreto123';
  await run();
  assert.equal(calls,1);
  assert.match(ui['professional-signup-status'].textContent,/Verificá|Revisá el correo/);
  assert.equal(ui['professional-signup-password'].value,'');
  assert.equal(ui['professional-signup-button'].disabled,false);
  await new Function('CITHELA_SECOND_TENANT_PILOT','CithelaCloud','$',
    source+'\nreturn professionalCreatePilotAccount;')(false,cloud,id=>ui[id])();
  assert.equal(calls,1,'No signup from ordinary login route');
});

test('legacy demonstration key never appears in a cloud professional account',()=>{
 const cfg=slice('id="cfg-section-security"','id="cfg-section-reports"');
 assert.match(html,/<details class="cithela-config-group" id="cfg-section-security" hidden>/);
 assert.match(html,/#cfg-section-security\[hidden\]\{display:none!important;\}/);
 const from=html.indexOf('function renderLocalDemoKeySection(){');
 const to=html.indexOf('function cargarConfig(){',from);
 assert.ok(from>0&&to>from);
 const body=html.slice(from,to);
 const panel={hidden:true,open:true};
 function visibility(demo,cloud){
   panel.hidden=true;panel.open=true;
   const fn=new Function('$','CITHELA_DEMO_MODE','professionalCloudReady',
     body+'\nreturn renderLocalDemoKeySection;')(
       id=>id==='cfg-section-security'?panel:null,demo,()=>cloud);
   fn();
   return {hidden:panel.hidden,open:panel.open};
 }
 assert.deepEqual(visibility(false,true),{hidden:true,open:false});
 assert.deepEqual(visibility(false,false),{hidden:true,open:false});
 assert.deepEqual(visibility(true,true),{hidden:true,open:false});
 assert.deepEqual(visibility(true,false),{hidden:false,open:true});
 assert.match(html,/function cargarConfig\(\)\{\s*renderLocalDemoKeySection\(\)/);
 assert.match(html,/function renderProfessionalMode\(\)\{[\s\S]*?renderLocalDemoKeySection\(\)/);
 assert.match(html,/function cambiarClave\(\)\{\s*if\(!CITHELA_DEMO_MODE\|\|professionalCloudReady\(\)\)return;/);
});

test('iPad WhatsApp uses HTTPS universal link, avoiding unsupported app URL schemes',()=>{
 const from=html.indexOf('function openWhatsAppMessage(phone,message){');
 const to=html.indexOf('function openWhatsApp(turnoId){',from);
 assert.ok(from>0&&to>from);
 const code=html.slice(from,to);
 assert.doesNotMatch(code,/whatsapp:\/\//);
 assert.match(code,/https:\/\/wa\.me\//);
 const calls=[];
 const wrapper=new Function('normalizePhone','validPhone','toast','navigator','window',
  code+'\nreturn openWhatsAppMessage;');
 const run=(agent,platform,maxTouchPoints)=>{
   const fn=wrapper(v=>String(v||'').replace(/\D/g,''),v=>v.length>=8&&v.length<=16,
    ()=>{}, {userAgent:agent,platform,maxTouchPoints},
    {location:{assign:x=>calls.push(x)},open:(x)=>calls.push('new-tab:'+x)});
   return fn('+5492216551930','Invitación con enlace #invite y espacios');
 };
 assert.equal(run('Mozilla/5.0 (iPad; CPU OS 26_1 like Mac OS X)','iPad',5),true);
 assert.match(calls.at(-1),/^https:\/\/wa\.me\/5492216551930\?text=/);
 assert.match(calls.at(-1),/Invitaci%C3%B3n/);
 assert.equal(run('Mozilla/5.0 (Macintosh; Intel Mac OS X)','MacIntel',5),true);
 assert.match(calls.at(-1),/^https:\/\/wa\.me\//);
 assert.equal(run('Mozilla/5.0 (Macintosh; Intel Mac OS X)','MacIntel',0),true);
 assert.match(calls.at(-1),/^new-tab:https:\/\/wa\.me\//);
 assert.equal(calls.some(x=>x.includes('whatsapp://')),false);
});
test('cloud scheduling clearly closes a day, hides inactive fields, and requires saving',()=>{
 const from=html.indexOf('function renderCloudWorkingHours(s){');
 const to=html.indexOf('async function cloudApplyWeeklyPreset(){',from);
 assert.ok(from>0&&to>from);
 const code=html.slice(from,to);
 assert.match(code,/Atiende este día/);
 assert.match(code,/Este día está cerrado/);
 assert.match(code,/Guardar día cerrado/);
 assert.match(code,/id="cloud-wh-\$\{day\}-shifts"/);
 assert.match(code,/if\(shifts\)shifts\.style\.display=checked\?'':'none'/);
 assert.match(code,/button\.textContent=checked\?'Guardar horario':'Guardar día cerrado'/);
 assert.match(html,/const periods=pairs\.filter/);
 assert.match(html,/weekday:Number\(day\),\s*periods/);
 assert.match(html,/setWorkingHours\(\{/);
});
test('phone invite allows copying personal URL on iPad without WhatsApp installed',()=>{
 const from=html.indexOf('async function cloudIssuePhoneInvite(personId){');
 const to=html.indexOf('async function cloudIssueInvite(personId){',from);
 const code=html.slice(from,to);
 assert.match(code,/copyPatientPhoneInviteLink\(\)/);
 assert.match(code,/Copiar enlace para enviarlo desde otro dispositivo/);
 assert.match(code,/navigator\.clipboard\?\.writeText/);
 assert.match(code,/document\.execCommand\('copy'\)/);
});

test('agenda keeps upcoming turn list prominent; secondary operations and calendar are collapsible',()=>{
 const agenda=slice('id="p-medico-agenda"','id="p-medico-pacientes"');
 assert.ok(agenda.indexOf('id="agenda-overview"')<agenda.indexOf('id="agenda-ops-details"'));
 assert.ok(agenda.indexOf('id="agenda-ops-details"')<agenda.indexOf('id="agenda-weekly-details"'));
 assert.match(agenda,/<details class="cithela-agenda-fold" id="agenda-ops-details">/);
 assert.match(agenda,/<details class="cithela-agenda-fold" id="agenda-weekly-details" open>/);
 assert.match(agenda,/id="agenda-list"/);
 assert.doesNotMatch(agenda,/id="professional-public-booking-shortcut"/);
 assert.match(html,/const calendar=\$\('agenda-weekly-details'\);if\(calendar\)calendar\.open=true/);
 assert.match(html,/const shareAllowed=active&&\['owner','admin','operator'\]/);
});

test('online booking settings have a direct owner/admin entry and task-oriented labels',()=>{
 const cfg=slice('id="p-medico-config"','<div class="byline">');
 assert.match(cfg,/id="cfg-booking-settings-link"[^>]*hidden/);
 assert.match(cfg,/Reservas online/);
 for(const name of ['Ausencias y vacaciones','Servicios y precios','Recordatorios de turnos','Clientes y funciones adicionales','Nombre, logo y colores','Mi cuenta y acceso'])assert.ok(cfg.includes(name));
 assert.match(html,/const canManage=allowed&&\['owner','admin'\]\.includes\(s\.membership\?\.role\);cfgLink\.hidden=!canManage/);
 assert.match(html,/qr\.textContent=\['owner','admin'\]\.includes\(s\.membership\?\.role\)\?'QR y ajustes':'Ver QR'/);
});


test('additional schedules use task language and link to the existing owner-only Calendar integration',()=>{
 const section=slice('id="cfg-section-resources"','id="cfg-section-reminders"');
 assert.match(section,/id="cfg-resource-calendar-link" type="button" hidden/);
 assert.match(section,/Ver integración con Google Calendar/);
 assert.match(html,/const visible=!!\(active&&s\?\.tenant\?\.id&&s\.userId&&s\.membership\?\.role==='owner'\)/);
 assert.match(html,/resourceLink\.hidden=!visible/);
 const shortcut=slice('function openResourceCalendarIntegration(){','async function loadCalendarConnections(){');
 assert.match(shortcut,/if\(!calendarUiKey\|\|!panel\|\|panel\.hidden\)return/);
 assert.match(shortcut,/panel\.open=true/);
 assert.doesNotMatch(shortcut,/calendarConnectionCommand|loadCalendarConnections\(|startCalendarConnection|sync_once/);
 const resources=slice('function renderResourcesConfig(){','function canManageCloudBlocks(){');
 assert.match(resources,/Los cambios de profesionales o espacios de atención no están disponibles desde aquí/);
 assert.doesNotMatch(resources,/catálogo cloud|Agenda independiente · nube|Recursos cloud/);
 assert.match(resources,/resourceGroup\.hidden=cloud&&list\.length<=1/);
 assert.match(resources,/editor\.style\.display=cloud\?'none':'block'/);
 assert.match(resources,/addResource\(\)/);
 assert.match(resources,/removeResource\(id\)/);
});
