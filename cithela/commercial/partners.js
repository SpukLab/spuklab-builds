(function(){
'use strict';
const $=id=>document.getElementById(id),BASE='https://spuklab.github.io/spuklab-builds/cithela/';
const client=window.supabase?.createClient('https://mcqknmqhtmihegmifuka.supabase.co','sb_publishable__QKhInQSZjLyncQsQoRJzw_dQuwf5jc',{auth:{storageKey:'cithela-partner-auth-v1',persistSession:true,autoRefreshToken:true,detectSessionInUrl:true}});
function status(message,error=false){$('status').textContent=message;$('status').dataset.error=String(error)}
if(!client||!window.CithelaAuthCaptcha){status('No pudimos cargar el acceso seguro. Recargá la página.',true);return}
window.CithelaAuthCaptcha.wrap(client);
let busy=false,generation=0;
const labels={registered:'Registro iniciado',trialing:'Prueba activa',active:'Suscripción activa',trial_expired:'Prueba vencida',expired:'Acceso vencido',past_due:'Pago pendiente',canceled:'Suscripción cancelada',cancelled:'Suscripción cancelada'};
async function load(){
 const rev=++generation;$('panel').hidden=true;$('login').hidden=true;$('logout').hidden=true;$('invitation').hidden=true;
 try{
  const {data:{user},error}=await client.auth.getUser();
  if(rev!==generation)return;
  if(error||!user){$('login').hidden=false;status('Ingresá para consultar tus referidos.');return}
  $('logout').hidden=false;
  const {data,error:rpcError}=await client.rpc('cithela_partner_dashboard');
  if(rev!==generation)return;
  if(rpcError)throw Error('No pudimos consultar el panel. Reintentá.');
  if(!data?.ok){if(data?.code==='not_authorized'){$('invitation').hidden=false;status('Correo identificado. Ingresá tu código de invitación para activar el acceso.');}else status('No pudimos verificar tu acceso. Contactá a CITHELA.',true);return}
  $('name').textContent=data.name;
  const url=new URL('alta-autoservicio.html',BASE);url.searchParams.set('ref',data.referral_code);$('link').value=url.href;
  const items=Array.isArray(data.referrals)?data.referrals:[];
  $('count').textContent=String(items.length);$('trials').textContent=String(items.filter(x=>x.state==='trialing'&&Date.parse(x.trial_ends_at)>Date.now()).length);
  $('items').replaceChildren();
  for(const item of items){const row=document.createElement('div');row.className='item';const name=document.createElement('strong');name.textContent=item.business;const detail=document.createElement('p');detail.textContent=labels[item.state]||'Estado por consultar';if(item.state==='trialing'&&Date.parse(item.trial_ends_at)>Date.now())detail.textContent+=' · vence '+new Intl.DateTimeFormat('es-AR',{dateStyle:'short',timeZone:'America/Argentina/Buenos_Aires'}).format(new Date(item.trial_ends_at));else if(item.state==='trialing')detail.textContent='Prueba vencida';row.append(name,detail);$('items').append(row)}
  if(!items.length){const empty=document.createElement('p');empty.textContent='Todavía no hay referidos registrados.';$('items').append(empty)}
  $('panel').hidden=false;status('Panel actualizado.');
 }catch(e){if(rev===generation)status(e.message||'No pudimos consultar el panel.',true)}
}
$('login-form').addEventListener('submit',async e=>{e.preventDefault();if(busy)return;busy=true;$('send').disabled=true;try{const {error}=await client.auth.signInWithOtp({email:$('email').value.trim(),options:{emailRedirectTo:BASE+'partners.html'}});if(error)throw error;status('Revisá tu correo y abrí el enlace de acceso.')}catch{status('No pudimos enviar el enlace. Revisá el correo e intentá nuevamente.',true)}finally{busy=false;$('send').disabled=false}});
$('invite-form').addEventListener('submit',async e=>{e.preventDefault();if(busy)return;const token=$('invite-code').value.trim().toLowerCase();if(!/^[a-f0-9]{64}$/.test(token)){status('Revisá el código de invitación.',true);return}busy=true;$('accept-invite').disabled=true;try{const {data,error}=await client.rpc('cithela_partner_accept_invitation',{p_token:token});if(error||!data?.ok)throw Error('Código inválido, vencido o ya utilizado. Pedí una nueva invitación.');$('invite-code').value='';await load()}catch(e){status(e.message,true)}finally{busy=false;$('accept-invite').disabled=false}});
$('copy').addEventListener('click',async()=>{try{await navigator.clipboard.writeText($('link').value);status('Enlace copiado.')}catch{$('link').select();status('Seleccioná y copiá el enlace.')}});
$('wa').addEventListener('click',()=>{if(!$('link').value)return;window.open('https://wa.me/?text='+encodeURIComponent('Probá CITHELA: organizá tu agenda y recibí reservas online. '+$('link').value),'_blank','noopener')});
$('refresh').addEventListener('click',load);
$('logout').addEventListener('click',async()=>{++generation;$('panel').hidden=true;$('items').replaceChildren();$('link').value='';const {error}=await client.auth.signOut({scope:'local'});if(error){status('No se pudo cerrar la sesión. Reintentá.',true);return}await load()});
client.auth.onAuthStateChange(()=>setTimeout(load,0));void load();
})();
