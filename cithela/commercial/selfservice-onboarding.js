(function(){
 'use strict';
 const $=id=>document.getElementById(id);
 const BASE='https://spuklab.github.io/spuklab-builds/cithela/';
 const API='https://mcqknmqhtmihegmifuka.supabase.co';
 const KEY='sb_publishable__QKhInQSZjLyncQsQoRJzw_dQuwf5jc';
 const client=window.supabase?.createClient(API,KEY,{auth:{persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
 if(!client){$('availability').textContent='No se pudo cargar el acceso seguro. Volvé a cargar la página.';return}
 window.CithelaAuthCaptcha.wrap(client);
 let available=null,session=null,resumeCode=null,busy=false,googleAvailable=false;
 const query=new URLSearchParams(window.location.search);
 const testMode=query.get('prueba')==='1';
 const candidate=query.get('ref')||'';
 const partnerRef=!testMode&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(candidate)?candidate.toLowerCase():null;
 const accountRedirect=BASE+'alta-autoservicio.html'+(testMode?'?prueba=1':partnerRef?'?ref='+encodeURIComponent(partnerRef):'');
 let testRegistration=false,checkSerial=0,resumeSerial=0,identityRevision=0;
 let checking=true,availabilityCode=null;
 const TRIAL_TERMS_VERSION='selfservice-trial-20261226';
 const validOffer=data=>data?.ok===true&&data.code==='available'&&data.terms_version===TRIAL_TERMS_VERSION&&typeof data.sitekey==='string'&&!!data.sitekey;
 const identity=()=>session?.user?.id||session?.user?.email||null;
 const descriptions={capacity_reached:'Por ahora se completó el cupo de pruebas. Podés ingresar si ya tenés cuenta.',admissions_closed:'Las altas automáticas están cerradas por el momento.',captcha_rejected:'La comprobación de seguridad venció o no pudo verificarse. Intentá nuevamente.',captcha_unavailable:'No se pudo verificar la seguridad. Intentá nuevamente.',email_unverified:'Confirmá tu correo antes de continuar.',trial_already_used:'Esta cuenta ya utilizó una prueba. Ingresá a tu agenda para consultar la continuidad.',existing_invitation:'Ya tenés una invitación. Abrí el enlace recibido para continuar.',terms_required:'Las condiciones se actualizaron. Volvé a comprobar la disponibilidad y revisalas.',admission_unavailable:'No se pudo autorizar la prueba. Intentá más adelante.',server_unavailable:'El servicio no respondió. Intentá nuevamente.'};
 function message(text){$('status').textContent=text;$('account-status').textContent=session?.user?.email_confirmed_at?'':text}
 function validatePassword(){
  const password=$('password').value,confirm=$('confirm').value;
  const note=$('password-hint');const mismatch=!!confirm&&password!==confirm;const short=!!password&&password.length<8;
  note.textContent=short?'La contraseña debe tener al menos 8 caracteres.':mismatch?'Las contraseñas no coinciden.':password.length>=8&&confirm===password?'Las contraseñas coinciden.':'Usá al menos 8 caracteres y repetí la misma contraseña.';
  note.setAttribute('data-invalid',String(short||mismatch));
  $('confirm').setAttribute('aria-invalid',String(mismatch));
  return password.length>=8&&password===confirm;
 }
 function setPasswordVisibility(id,visible){
  const field=$(id),toggle=$('toggle-'+id);
  field.type=visible?'text':'password';
  toggle.setAttribute('aria-pressed',String(visible));
  toggle.setAttribute('aria-label',visible?'Ocultar contraseña':'Mostrar contraseña');
 }
 for(const id of ['password','confirm'])$('toggle-'+id).addEventListener('click',()=>{if(!busy)setPasswordVisibility(id,$(id).type!=='text')});
 function render(){
  const verified=!!session?.user?.email_confirmed_at;
  if(busy||verified)for(const id of ['password','confirm'])setPasswordVisibility(id,false);
  $('account-card').hidden=verified;$('connected').hidden=!verified;$('register').hidden=verified;
  $('trial-terms').hidden=!!resumeCode;
  $('partner-consent').hidden=!partnerRef||!verified||!!resumeCode;
  $('accept-partner').disabled=busy;
  $('connected-title').textContent=resumeCode==='workspace_exists'?'Tu agenda está disponible':resumeCode==='grant_ready'?'Tu prueba está autorizada':'2. Comenzar prueba';
  for(const [id,current] of [['progress-account',!verified],['progress-trial',verified]]){
   const step=$(id);if(current)step.setAttribute('aria-current','step');else step.removeAttribute('aria-current');
  }
  $('identity').textContent=verified?'Correo verificado: '+session.user.email:'';
  const canRegister=!!available||testRegistration;
  $('create').disabled=busy||!canRegister;
  $('confirmation-fields').hidden=!canRegister;
  $('create').hidden=!canRegister;
  $('registration-note').hidden=canRegister||verified;
  $('registration-note').textContent=checking?'Estamos comprobando si podés crear una cuenta.':availabilityCode==='capacity_reached'?'No hay cupos disponibles. Podés ingresar con una cuenta existente o consultar por una invitación.':availabilityCode==='admissions_closed'?'El registro de nuevas cuentas está cerrado. Si ya tenés cuenta, podés ingresar. Si recibiste una invitación, usá su enlace.':'No pudimos comprobar el registro. Volvé a comprobar o ingresá con tu cuenta existente.';
  $('retry').hidden=checking||canRegister;
  validatePassword();
  $('login').disabled=busy;
  $('google-entry').hidden=!googleAvailable||!!session||(!available&&!testRegistration);
  $('google-login').disabled=busy||!googleAvailable||!!session||(!available&&!testRegistration);
  $('activate').disabled=busy||!available||!!resumeCode||!verified;
  $('activate').hidden=!!resumeCode;$('continue').hidden=!resumeCode;
  $('switch').disabled=busy;$('continue').disabled=busy;
 }
 async function checkGoogle(){
  try{
   const response=await fetch(API+'/auth/v1/settings',{headers:{apikey:KEY},cache:'no-store',signal:AbortSignal.timeout(5000)});
   googleAvailable=response.ok&&(await response.json())?.external?.google===true;
  }catch{googleAvailable=false}
  render();
 }
 async function invoke(action,payload={}){
  const {data,error}=await client.functions.invoke('cithela-selfservice',{body:{action,payload}});
  if(error){
   let code;try{code=(await error.context?.json())?.code}catch{}
   throw Object.assign(Error(descriptions[code]||'No se pudo conectar. Intentá nuevamente.'),{code});
  }
  if(data?.ok!==true)throw Object.assign(Error(descriptions[data?.code]||'No se pudo completar la solicitud.'),{code:data?.code});
  return data;
 }
 async function resume(){
  const serial=++resumeSerial,revision=identityRevision,uid=identity();
  resumeCode=null;
  if(session?.user?.email_confirmed_at){
   try{const out=await invoke('resume');if(serial===resumeSerial&&revision===identityRevision&&uid===identity()&&['grant_ready','workspace_exists'].includes(out.code))resumeCode=out.code}catch{}
  }
  if(serial===resumeSerial&&revision===identityRevision&&uid===identity())render();
 }
 async function check(){
  const serial=++checkSerial,revision=identityRevision,uid=identity();
  const current=()=>serial===checkSerial&&revision===identityRevision&&uid===identity();
  available=null;testRegistration=false;checking=true;availabilityCode=null;$('availability').textContent='Comprobando disponibilidad…';render();
  try{
   const res=await fetch(API+'/functions/v1/cithela-selfservice',{method:'POST',headers:{apikey:KEY,'content-type':'application/json'},body:JSON.stringify({action:'status',payload:{}}),signal:AbortSignal.timeout(8000)});
   const data=await res.json();
   if(!current())return;
   availabilityCode=data.code;
   if(res.ok&&validOffer(data)){available=data;$('availability').textContent='Hay cupo disponible. Se comprobará nuevamente al activar la prueba.'}
   else $('availability').textContent=data.code==='available'?descriptions.terms_required:(descriptions[data.code]||'Las altas automáticas no están disponibles. Podés consultar por WhatsApp.');
  }catch{if(!current())return;$('availability').textContent='No pudimos comprobar disponibilidad. Podés reintentar o consultar por WhatsApp.'}
  if(!available&&session?.user?.email_confirmed_at){
   try{const data=await invoke('test_status');if(!current())return;if(validOffer(data)){available=data;$('availability').textContent='Prueba controlada autorizada para tu correo. Las altas públicas siguen cerradas.'}else if(data.code==='available'){$('availability').textContent=descriptions.terms_required;}}catch{}
  }
  if(testMode&&!session){
   let cfg;try{cfg=await window.CithelaAuthCaptcha.config()}catch{}
   if(!current())return;
   testRegistration=cfg?.required===true&&!!cfg.sitekey;
   if(testRegistration)$('availability').textContent='Registro de prueba: usá solamente el correo autorizado en Administración. Crear una cuenta no concede acceso a una agenda.';
  }
  if(!current())return;
  checking=false;await resume();if(current())render();
 }
 $('google-login').addEventListener('click',async()=>{
  if(busy||!googleAvailable||session||(!available&&!testRegistration))return;
  busy=true;render();message('Conectando con Google…');
  try{
   const {error}=await client.auth.signInWithOAuth({provider:'google',options:{redirectTo:accountRedirect}});
   if(error)throw error;
  }catch{busy=false;render();message('No pudimos ingresar con Google. Reintentá o continuá con tu correo.')}
 });
 for(const id of ['password','confirm'])$(id).addEventListener('input',validatePassword);
 $('register').addEventListener('submit',async event=>{
  event.preventDefault();if(busy||(!available&&!testRegistration))return;
  const email=$('email').value.trim().toLowerCase(),password=$('password').value;
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return message('Ingresá un correo electrónico válido.');
  if(!validatePassword())return message('Las contraseñas deben coincidir y tener al menos 8 caracteres.');
  busy=true;render();message('Preparando el correo de confirmación…');
  try{
   const {data,error}=await client.auth.signUp({email,password,options:{emailRedirectTo:accountRedirect}});
   if(error)throw error;
   session=data?.session||null;
   message(session?'Revisando tu cuenta…':'Revisá tu correo y abrí el enlace de confirmación. Después volvé aquí e ingresá si hace falta. No solicites varios correos seguidos.');
   $('password').value='';$('confirm').value='';await resume();
  }catch(e){message(e.code==='over_email_send_rate_limit'?'Se alcanzó el límite de correos. Esperá antes de volver a intentar.':e.message||'No se pudo crear la cuenta.')}
  finally{busy=false;render()}
 });
 $('verify-email-code').addEventListener('click',async()=>{
  if(busy)return;
  const email=$('email').value.trim().toLowerCase(),token=$('email-code').value.trim();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||!/^\d{6}$/.test(token))return message('Ingresá tu correo y los seis números del código.');
  busy=true;render();message('Verificando correo…');
  try{const {data,error}=await client.auth.verifyOtp({email,token,type:'email'});if(error)throw error;session=data?.session||null;if(!session?.user?.email_confirmed_at)throw Error('No se pudo confirmar el correo.');await check();message('Correo verificado. Podés continuar con la prueba.')}
  catch{message('El código no es válido o venció. Revisá el último correo recibido.')}
  finally{busy=false;$('email-code').value='';render()}
 });
 $('login').addEventListener('click',async()=>{
  if(busy)return;busy=true;render();message('Ingresando…');
  try{
   const {data,error}=await client.auth.signInWithPassword({email:$('email').value.trim(),password:$('password').value});
   if(error)throw error;session=data.session;await check();
   message(resumeCode?'Tu acceso está disponible. Podés continuar con tu agenda.':session?.user?.email_confirmed_at?'Revisá las condiciones para comenzar la prueba.':'Confirmá tu correo antes de continuar.');
  }catch{message('No se pudo ingresar. Comprobá correo, contraseña y verificación.')}
  finally{busy=false;$('password').value='';render()}
 });
 $('activate').addEventListener('click',async()=>{
  if(busy||!available||!session?.user?.email_confirmed_at)return;
  if(!$('accept-terms').checked)return message('Revisá y aceptá las condiciones de la prueba.');
  const uid=identity(),revision=identityRevision,offer=available;
  const sameAccount=()=>revision===identityRevision&&uid===identity();
  busy=true;render();message('Comprobando tu solicitud…');
  try{
   const captchaToken=await window.CithelaAuthCaptcha.token(offer.sitekey,'cithela-admission');
   if(!sameAccount()||available!==offer||!$('accept-terms').checked)return;
   if(partnerRef&&$('accept-partner').checked){
    const {data:claim,error}=await client.rpc('cithela_partner_claim',{p_code:partnerRef,p_consent:'partner-v1'});
    if(!sameAccount())return;
    if(error||!claim?.ok)throw Error('No pudimos registrar la recomendación del vendedor. Reintentá o desmarcá la opción para continuar sin vincularla.');
   }
   if(!sameAccount()||available!==offer||!$('accept-terms').checked)return;
   const data=await invoke('admit',{terms_version:offer.terms_version,captchaToken});
   if(!sameAccount())return;
   if(!['grant_ready','workspace_exists'].includes(data.code))throw Error('Respuesta no reconocida.');
   window.location.assign(BASE+(data.code==='grant_ready'?'?pilotTenant=1':''));
  }catch(e){if(!sameAccount())return;message(e.message||'No se pudo activar la prueba.');if(['capacity_reached','admissions_closed','terms_required'].includes(e.code))await check()}
  finally{busy=false;render()}
 });
 $('continue').addEventListener('click',()=>{if(resumeCode)window.location.assign(BASE+(resumeCode==='grant_ready'?'?pilotTenant=1':''))});
 $('switch').addEventListener('click',async()=>{
  const {error}=await client.auth.signOut({scope:'local'});if(error)return message('No se pudo cerrar la sesión. Intentá nuevamente.');
  identityRevision++;checkSerial++;resumeSerial++;session=null;resumeCode=null;available=null;testRegistration=false;$('accept-terms').checked=false;$('accept-partner').checked=false;$('password').value='';$('confirm').value='';await check();message('Sesión cerrada. Ingresá con tu cuenta.');
 });
 $('retry').addEventListener('click',()=>{if(!busy){check();checkGoogle()}});
 client.auth.onAuthStateChange((_event,newSession)=>{
  const before=session?.user?.id||session?.user?.email||null;
  const after=newSession?.user?.id||newSession?.user?.email||null;
  session=newSession;
  if(before!==after){identityRevision++;checkSerial++;resumeSerial++;resumeCode=null;available=null;testRegistration=false;$('accept-terms').checked=false;$('accept-partner').checked=false;}
  render();setTimeout(()=>before!==after?check():resume(),0);
 });
 const initialRevision=identityRevision;
 client.auth.getSession().then(({data,error})=>{if(!error&&initialRevision===identityRevision)session=data?.session||null;check();checkGoogle()});
 render();
})();
