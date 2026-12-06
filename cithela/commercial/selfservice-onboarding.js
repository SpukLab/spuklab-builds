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
 const testMode=new URLSearchParams(window.location.search).get('prueba')==='1';
 let testRegistration=false;
 const descriptions={capacity_reached:'Por ahora se completó el cupo de pruebas. Podés ingresar si ya tenés cuenta.',admissions_closed:'Las altas automáticas están cerradas por el momento.',captcha_rejected:'La comprobación de seguridad venció o no pudo verificarse. Intentá nuevamente.',captcha_unavailable:'No se pudo verificar la seguridad. Intentá nuevamente.',email_unverified:'Confirmá tu correo antes de continuar.',trial_already_used:'Esta cuenta ya utilizó una prueba. Ingresá a tu agenda para consultar la continuidad.',existing_invitation:'Ya tenés una invitación. Abrí el enlace recibido para continuar.',terms_required:'Las condiciones se actualizaron. Volvé a comprobar la disponibilidad y revisalas.',admission_unavailable:'No se pudo autorizar la prueba. Intentá más adelante.',server_unavailable:'El servicio no respondió. Intentá nuevamente.'};
 function message(text){$('status').textContent=text}
 let profileUser=null;
 function profileValues(){return {version:1,profession:$('profile-profession').value,team:$('profile-team').value,needs:[...$('profile-needs').querySelectorAll('input:checked')].map(x=>x.value)}}
 function recommend(){
  const p=profileValues(),future=p.needs.includes('automation')||p.needs.includes('messages');
  $('profile-suggestion').textContent=!p.profession&&!p.team&&!p.needs.length?'':p.team==='institution'?'Podemos evaluar una configuración para tu institución.':future?'Empezá por la gestión de agenda. Registramos tu interés en futuras automatizaciones.':'Podés comenzar con una agenda y adaptarla a tu actividad.';
 }
 function restoreProfile(){
  const id=session?.user?.id||null;if(profileUser===id)return;profileUser=id;
  const p=session?.user?.user_metadata?.cithela_onboarding_profile||{};
  $('profile-profession').value=p.profession||'';$('profile-team').value=p.team||'';
  for(const x of $('profile-needs').querySelectorAll('input'))x.checked=Array.isArray(p.needs)&&p.needs.includes(x.value);
  recommend();
 }
 $('commercial-profile').addEventListener('change',recommend);
 async function saveProfile(){
  const p=profileValues();if(!p.profession&&!p.team&&!p.needs.length)return;
  const {error}=await client.auth.updateUser({data:{cithela_onboarding_profile:p}});
  if(error)throw Error('No se pudo guardar la personalización. Reintentá o dejá las respuestas vacías para continuar.');
 }
 function render(){
  const verified=!!session?.user?.email_confirmed_at;
  $('account-card').hidden=verified;$('connected').hidden=!verified;$('register').hidden=verified;
  $('trial-terms').hidden=!!resumeCode;$('commercial-profile').hidden=!!resumeCode;restoreProfile();
  $('connected-title').textContent=resumeCode==='workspace_exists'?'Tu agenda está disponible':resumeCode==='grant_ready'?'Tu prueba está autorizada':'2. Comenzar prueba';
  for(const [id,current] of [['progress-account',!verified],['progress-trial',verified]]){
   const step=$(id);if(current)step.setAttribute('aria-current','step');else step.removeAttribute('aria-current');
  }
  $('identity').textContent=verified?'Correo verificado: '+session.user.email:'';
  $('create').disabled=busy||(!available&&!testRegistration);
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
  resumeCode=null;
  if(session?.user?.email_confirmed_at){
   try{const out=await invoke('resume');if(['grant_ready','workspace_exists'].includes(out.code))resumeCode=out.code}catch{}
  }
  render();
 }
 async function check(){
  available=null;$('availability').textContent='Comprobando disponibilidad…';render();
  try{
   const res=await fetch(API+'/functions/v1/cithela-selfservice',{method:'POST',headers:{apikey:KEY,'content-type':'application/json'},body:JSON.stringify({action:'status',payload:{}}),signal:AbortSignal.timeout(8000)});
   const data=await res.json();
   if(res.ok&&data.ok&&data.code==='available'&&typeof data.terms_version==='string'&&typeof data.sitekey==='string'&&data.sitekey){available=data;$('availability').textContent='Hay cupo disponible. Se comprobará nuevamente al activar la prueba.'}
   else $('availability').textContent=descriptions[data.code]||'Las altas automáticas no están disponibles. Podés consultar por WhatsApp.';
  }catch{$('availability').textContent='No pudimos comprobar disponibilidad. Podés reintentar o consultar por WhatsApp.'}
  if(!available&&session?.user?.email_confirmed_at){
   try{const data=await invoke('test_status');if(data.code==='available'){available=data;$('availability').textContent='Prueba controlada autorizada para tu correo. Las altas públicas siguen cerradas.'}}catch{}
  }
  if(testMode&&!session){
   const cfg=await window.CithelaAuthCaptcha.config();
   testRegistration=cfg.required===true&&!!cfg.sitekey;
   if(testRegistration)$('availability').textContent='Registro de prueba: usá solamente el correo autorizado en Administración. Crear una cuenta no concede acceso a una agenda.';
  }
  await resume();render();
 }
 $('google-login').addEventListener('click',async()=>{
  if(busy||!googleAvailable||session||(!available&&!testRegistration))return;
  busy=true;render();message('Conectando con Google…');
  try{
   const {error}=await client.auth.signInWithOAuth({provider:'google',options:{redirectTo:BASE+'alta-autoservicio.html'+(testMode?'?prueba=1':'')}});
   if(error)throw error;
  }catch{busy=false;render();message('No pudimos ingresar con Google. Reintentá o continuá con tu correo.')}
 });
 $('register').addEventListener('submit',async event=>{
  event.preventDefault();if(busy||(!available&&!testRegistration))return;
  const email=$('email').value.trim().toLowerCase(),password=$('password').value;
  if(password.length<8||password!==$('confirm').value)return message('Las contraseñas deben coincidir y tener al menos 8 caracteres.');
  busy=true;render();message('Preparando el correo de confirmación…');
  try{
   const {data,error}=await client.auth.signUp({email,password,options:{emailRedirectTo:BASE+'alta-autoservicio.html'}});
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
  busy=true;render();message('Comprobando tu solicitud…');
  try{
   await saveProfile();
   const captchaToken=await window.CithelaAuthCaptcha.token(available.sitekey,'cithela-admission');
   const data=await invoke('admit',{terms_version:available.terms_version,captchaToken});
   if(!['grant_ready','workspace_exists'].includes(data.code))throw Error('Respuesta no reconocida.');
   window.location.assign(BASE+(data.code==='grant_ready'?'?pilotTenant=1':''));
  }catch(e){message(e.message||'No se pudo activar la prueba.');if(['capacity_reached','admissions_closed','terms_required'].includes(e.code))await check()}
  finally{busy=false;render()}
 });
 $('continue').addEventListener('click',()=>{if(resumeCode)window.location.assign(BASE+(resumeCode==='grant_ready'?'?pilotTenant=1':''))});
 $('switch').addEventListener('click',async()=>{
  const {error}=await client.auth.signOut({scope:'local'});if(error)return message('No se pudo cerrar la sesión. Intentá nuevamente.');
  session=null;resumeCode=null;$('accept-terms').checked=false;$('password').value='';$('confirm').value='';await check();message('Sesión cerrada. Ingresá con tu cuenta.');
 });
 $('retry').addEventListener('click',()=>{if(!busy){check();checkGoogle()}});
 client.auth.onAuthStateChange((_event,newSession)=>{
  const before=session?.user?.id||session?.user?.email||null;
  const after=newSession?.user?.id||newSession?.user?.email||null;
  session=newSession;
  if(before!==after){resumeCode=null;available=null;$('accept-terms').checked=false;}
  render();setTimeout(()=>before!==after?check():resume(),0);
 });
 client.auth.getSession().then(({data,error})=>{if(!error)session=data?.session||null;check();checkGoogle()});
 render();
})();
