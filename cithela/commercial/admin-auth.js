// Administrative sessions never read or copy the professional session.
(function(global){
 'use strict';
 const STORAGE_KEY='cithela-platform-admin-auth-v1';
 let client,providerUrl,providerKey;
 const BASE='https://spuklab.github.io/spuklab-builds/cithela/';
 const allowedPages=['comercial-admin.html','invitar-profesionales.html'];
 function createClient(url,key){
  providerUrl=url;providerKey=key;
  if(!client)client=global.supabase.createClient(url,key,{auth:{
   storageKey:STORAGE_KEY,persistSession:true,autoRefreshToken:true,detectSessionInUrl:false,flowType:'pkce'
  }});
  global.CithelaAuthCaptcha?.wrap(client);
  return client;
 }
 function callbackUrl(){
  const page=global.location?.pathname?.split('/').pop();
  return allowedPages.includes(page)?BASE+page+'?adminOAuth=1':null;
 }
 async function recoverGoogle(supa){
  if(!callbackUrl())return;
  const current=new URL(global.location.href);
  if(current.searchParams.get('adminOAuth')!=='1')return;
  const code=current.searchParams.get('code');
  const failure=current.searchParams.has('error')||current.searchParams.has('error_code')||current.hash.includes('error=');
  // Only this explicit administrative callback may exchange a PKCE code.
  // The verifier and session are stored under the dedicated admin storage key.
  let result=null;
  try{
   if(code&&!failure){
    const {error}=await supa.auth.exchangeCodeForSession(code);
    if(!error)result=true;
   }
  }catch{}
  finally{
   current.searchParams.delete('adminOAuth');current.searchParams.delete('code');
   for(const name of ['error','error_code','error_description'])current.searchParams.delete(name);
   current.hash='';
   global.history.replaceState(null,'',current.pathname+current.search);
  }
  return result===true;
 }
 async function googleEnabled(){
  try{
   const r=await global.fetch(providerUrl+'/auth/v1/settings',{headers:{apikey:providerKey},cache:'no-store',signal:AbortSignal.timeout(5000)});
   return r.ok&&(await r.json())?.external?.google===true;
  }catch{return false}
 }
 async function requireSession(supa,gate){
  const oauthResult=await recoverGoogle(supa);
  const {data,error}=await supa.auth.getSession();
  if(error)throw Error('No se pudo recuperar el acceso administrativo.');
  if(data?.session)return data.session;
  gate('Ingresá con la cuenta administradora. Este acceso es independiente de tu agenda.');
  const host=document.getElementById('gate');
  let form=document.getElementById('admin-login');
  if(form)form.remove();
  form=document.createElement('form');form.id='admin-login';
  form.innerHTML='<label for="admin-email">Correo administrativo</label><input id="admin-email" type="email" autocomplete="username" required><label for="admin-password">Contraseña</label><input id="admin-password" type="password" autocomplete="current-password" required><button type="submit" style="margin-top:16px">Ingresar a Administración</button><p role="status" aria-live="polite"></p>';
  host.append(form);
  if(oauthResult===false)form.querySelector('p').textContent='No se pudo completar el acceso con Google. Reintentá o ingresá con tu contraseña.';
  const redirectTo=callbackUrl();
  if(redirectTo){
   const google=document.createElement('button');google.type='button';google.id='admin-google-login';google.className='secondary';google.hidden=true;google.textContent='Continuar con Google';google.style.marginTop='12px';
   form.append(google);
   void googleEnabled().then(enabled=>{google.hidden=!enabled});
   google.addEventListener('click',async()=>{
    if(google.disabled||google.hidden)return;
    const submit=form.querySelector('[type=submit]'),status=form.querySelector('p');
    google.disabled=true;submit.disabled=true;status.textContent='Conectando con Google…';
    try{
     const {error}=await supa.auth.signInWithOAuth({provider:'google',options:{redirectTo,queryParams:{prompt:'select_account'}}});
     if(error)throw error;
    }catch{google.disabled=false;submit.disabled=false;status.textContent='No se pudo iniciar sesión con Google. Reintentá o usá tu contraseña.';}
   });
  }
  return new Promise(resolve=>{
   form.addEventListener('submit',async event=>{
    event.preventDefault();const button=form.querySelector('button'),status=form.querySelector('p');
    if(button.disabled)return;
    const google=form.querySelector('#admin-google-login');if(google)google.disabled=true;
    button.disabled=true;status.textContent='Comprobando acceso…';
    try{
     const {data,error}=await supa.auth.signInWithPassword({email:form.querySelector('[type=email]').value.trim(),password:form.querySelector('[type=password]').value});
     form.querySelector('[type=password]').value='';
     if(error||!data?.session){status.textContent='No se pudo ingresar. Revisá el correo, la contraseña y su verificación.';return;}
     form.remove();resolve(data.session);
    }catch{status.textContent='No se pudo contactar el servicio. Intentá nuevamente.';}
    finally{button.disabled=false;if(google)google.disabled=false;}
   });
  });
 }
 function addLogout(supa){
  if(document.getElementById('admin-logout'))return;
  const button=document.createElement('button');button.type='button';button.id='admin-logout';
  button.textContent='Cerrar sesión administrativa';button.className='secondary';
  button.addEventListener('click',async()=>{
   button.disabled=true;
   const {error}=await supa.auth.signOut({scope:'local'});
   if(error){button.disabled=false;return;}
   global.location.reload();
  });
  document.querySelector('header nav')?.append(button);
 }
 global.CithelaAdminAuth={createClient,requireSession,addLogout};
})(window);
