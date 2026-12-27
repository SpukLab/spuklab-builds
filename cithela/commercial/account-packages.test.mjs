import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import {handleCithelaCommercialAdmin} from "./commercial-admin-handler.mjs";
const read=(path)=>readFileSync(new URL("../"+path,import.meta.url),"utf8");
const admin="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const user="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
function request(action,payload={},token="real"){
 return new Request("https://mcqknmqhtmihegmifuka.supabase.co/functions/v1/cithela-commercial-admin",{
  method:"POST",headers:{"origin":"https://spuklab.github.io","authorization":"Bearer "+token},
  body:JSON.stringify({action,payload})
 });
}
const setup=(id=admin)=>({enabled:true,adminId:admin,
  resolveUser:async()=>({id,emailConfirmed:true}),
  execute:async(_id,action,payload)=>({ok:true,code:action==="modules_read"?"modules_snapshot":"module_saved",action,payload})});
test("rechaza módulo consultado por persona no administradora",async()=>{
 const resp=await handleCithelaCommercialAdmin(request("modules_read"),setup(user));
 assert.equal(resp.status,403);
 const body=await resp.json();assert.equal(body.code,"not_platform_admin");
});
test("rechaza payload ajeno y campos inesperados",async()=>{
 const resp=await handleCithelaCommercialAdmin(request("modules_set",{tenant_id:"x",inject:"sql"}),setup());
 assert.equal(resp.status,400);
 const obj=await resp.json();assert.equal(obj.code,"unexpected_field");
});
test("lectura y escritura se delegan al servidor, no al navegador",async()=>{
 const readResp=await handleCithelaCommercialAdmin(request("modules_read",{}),setup());
 assert.equal(readResp.status,200);
 const writeResp=await handleCithelaCommercialAdmin(request("modules_set",{
  tenant_id:admin,code:"salud",state:"requested",expires_at:null,
  quoted_minor:null,quoted_currency:null,note:"Sin habilitar",expected_version:0
 }),setup());
 assert.equal(writeResp.status,200);
 const value=await writeResp.json();assert.equal(value.action,"modules_set");
});
test("los cambios de paquetes no permiten pagos, contraseñas ni datos de pacientes",async()=>{
 for(const field of ["service_role","patient_id","diagnosis","card_number","paypal","charge_now","owner_user_id"]){
  const r=await handleCithelaCommercialAdmin(request("modules_set",{[field]:"test"}),setup());
  assert.equal(r.status,400,field);
 }
});
test("nueva estructura contiene RLS y acceso solo servidor para escritura",()=>{
 const sql=read("supabase/cithela_account_packages_20261117.sql");
 assert.match(sql,/alter table cithela_private\.cithela_tenant_package_access enable row level security/);
 assert.match(sql,/revoke all on function public\.cithela_package_admin_command\(uuid,text,jsonb\)/);
 assert.match(sql,/grant execute on function public\.cithela_package_admin_command\(uuid,text,jsonb\)\s+to service_role/);
 assert.match(sql,/v_state in \('pilot','active'\) and v_ready is distinct from true/);
 assert.match(sql,/version=version\+1/);
 assert.doesNotMatch(sql,/\bdelete\s+from\b|\bdrop\s+table\b/i);
});
test("el profesional solo puede consultar módulos de su propio establecimiento",()=>{
 const sql=read("supabase/cithela_account_packages_20261117.sql");
 assert.match(sql,/m\.tenant_id=p_tenant_id and m\.user_id=v_actor/);
 assert.match(sql,/commercial_entitlement_snapshot\(p_tenant_id\)/);
 assert.match(sql,/grant execute on function public\.cithela_professional_packages\(uuid\) to authenticated/);
});
test("la consola separa tarifas contractuales de pacientes y no envía WhatsApp",()=>{
 const html=read("comercial-admin.html");
 assert.match(html,/id="package-controls"/);
 assert.match(html,/id="expiry-notices"/);
 assert.match(html,/id="package-currency"/);
 assert.match(html,/id="package-amount"/);
 assert.match(html,/id="package-save"/);
 assert.match(html,/Copiar aviso para WhatsApp/);
 assert.match(html,/navigator\.clipboard\.writeText/);
 assert.doesNotMatch(html,/https:\/\/api\.whatsapp\.com\/send|whatsapp\.sendMessage/);
});
test("enrutado de Edge conduce módulos solo al RPC separado",()=>{
 const code=read("edge/cithela-commercial-admin/index.ts");
 assert.match(code,/modules=\['modules_read','modules_set','modules_toggle'\]\.includes\(action\)/);
 assert.match(code,/cithela_package_admin_command/);
});

test("módulos en prueba que vencen generan avisos distintos de los vencimientos de cuenta",async()=>{
 const html=read("comercial-admin.html");
 const start=html.indexOf("function renderExpiryNotices(){");
 const end=html.indexOf("async function saveSelectedModule(){",start);
 assert.ok(start>0&&end>start,"la consola debe declarar los avisos antes de guardar");
 const source=html.slice(start,end);
 const copied=[];
 const elements={
  "expiry-list":{children:[],replaceChildren(){this.children=[]},append(...items){this.children.push(...items)}},
  "expiry-empty":{hidden:false}
 };
 const document={
  createElement(tag){
   return {tag,children:[],className:"",textContent:"",
    handlers:{},append(...nodes){this.children.push(...nodes)},
    addEventListener(name,handler){this.handlers[name]=handler}};
  }
 };
 const moduleSnapshot={
  accounts:[{tenant_id:"clinic-pilot",name:"Consultorio ficticio",access_status:"complimentary",
    expires_at:new Date(Date.now()+50*86400000).toISOString()}],
  catalog:[{code:"salud",label:"Coberturas de salud"}],
  grants:[{tenant_id:"clinic-pilot",code:"salud",state:"pilot",
    expires_at:new Date(Date.now()+4*86400000).toISOString()}]
 };
 runInNewContext(source+"\nrenderExpiryNotices();",{
  moduleSnapshot,document,$:id=>elements[id],packageSay:()=>{},
  navigator:{clipboard:{writeText:async text=>copied.push(text)}},
  formatDay:x=>x.slice(0,10),Date,Map
 });
 assert.equal(elements["expiry-empty"].hidden,true);
 assert.equal(elements["expiry-list"].children.length,1,
   "una prueba de salud debe advertirse, aunque la cuenta siga vigente");
 const row=elements["expiry-list"].children[0];
 assert.match(row.children[0].textContent,/Módulo/);
 assert.match(row.children[1].textContent,/Coberturas de salud/);
 await row.children[2].handlers.click();
 assert.match(copied[0],/piloto del módulo Coberturas de salud/);
 assert.match(copied[0],/agenda y los datos existentes no se eliminan/);
});
test("una tarifa nueva no presupone precio gratuito",()=>{
 const html=read("configurar-coberturas.html");
 assert.match(html,/id="amount"[^>]*placeholder="Ej\. 8500,00" autocomplete="off"/);
 assert.match(html,/\$\('amount'\)\.value='';\$\('valid-until'\)\.value='';/);
 assert.match(html,/Ingresá un importe válido sin separadores de miles/);
});


test("administración distingue autorización y disponibilidad operativa",()=>{
 const html=read("comercial-admin.html");
 const start=html.indexOf("function packageAuthorizationStatus("),end=html.indexOf("function presentSelectedPackage(){",start);
 assert.ok(start>0&&end>start);
 const status=new Function(html.slice(start,end)+";return packageAuthorizationStatus;")();
 const now=Date.parse("2026-12-07T12:00:00Z"),account={can_book:true};
 const q={code:"presupuestos",available:true},h={code:"salud",available:true};
 assert.match(status({...q,available:false},null,account,now),/En preparación/);
 assert.match(status(q,{state:"requested"},account,now),/pendiente/);
 assert.match(status(h,{state:"pilot",expires_at:"2026-12-06T00:00:00Z"},account,now),/vencida/);
 assert.match(status(h,{state:"active"},{can_book:false},now),/no tiene acceso efectivo/);
 assert.match(status(q,{state:"active"},account,now),/Requiere habilitación técnica/);
 assert.match(status(h,{state:"pilot"},account,now),/Verificá el enlace/);
});

test("switch only accepts verified platform administrator, scoped boolean operation, no price or expiry",async()=>{
 const payload={tenant_id:admin,code:"presupuestos",enabled:true,dental_enabled:true,expected_version:0};
 let executed=0;const ctx={...setup(),execute:async(actor,action,body)=>{executed++;assert.equal(actor,admin);assert.equal(action,"modules_toggle");assert.deepEqual(body,payload);return {ok:true,code:"module_saved"}}};
 assert.equal((await handleCithelaCommercialAdmin(request("modules_toggle",payload),ctx)).status,200);
 assert.equal((await handleCithelaCommercialAdmin(request("modules_toggle",payload),setup(user))).status,403);
 for(const invalid of [{...payload,expires_at:null},{...payload,quoted_minor:0},{...payload,code:"sms"},{...payload,code:"salud"},{...payload,enabled:false},{...payload,expected_version:-1},{...payload,enabled:"true"},{...payload,dental_enabled:null}]){
  assert.equal((await handleCithelaCommercialAdmin(request("modules_toggle",invalid),ctx)).status,400);
 }
 assert.equal(executed,1);
});
test("admin switch submits only selected tenant, module and revision; dental explicit and stale state handled by server",async()=>{
 const html=read("comercial-admin.html");
 const start=html.indexOf("async function saveSelectedModuleSwitch(){"),end=html.indexOf("$('package-toggle').addEventListener",start);
 assert.ok(start>0&&end>start);assert.match(html,/id="package-toggle"[^>]*|role="switch" id="package-toggle"/);
 const fixture={module_switch:true,accounts:[{tenant_id:admin,name:"Clínica ficticia",can_book:true},{tenant_id:user,name:"Otro",can_book:true}],catalog:[{code:"presupuestos",label:"Presupuestos",available:true}],grants:[{tenant_id:admin,code:"presupuestos",version:7}]};
 const nodes={"package-tenant":{value:admin},"package-code":{value:"presupuestos"},"package-toggle":{checked:true},"package-dental":{checked:true},"package-toggle-save":{disabled:false}};
 const calls=[],messages=[];
 const save=runInNewContext(html.slice(start,end)+"\nsaveSelectedModuleSwitch",{moduleLoading:false,moduleSnapshot:fixture,$:id=>nodes[id],window:{confirm:()=>true},call:async(a,p)=>calls.push([a,JSON.parse(JSON.stringify(p))]),loadModules:async()=>{},packageSay:(m)=>messages.push(m)});
 await save();assert.deepEqual(calls,[["modules_toggle",{tenant_id:admin,code:"presupuestos",enabled:true,dental_enabled:true,expected_version:7}]]);
 nodes["package-toggle"].checked=false;await save();assert.equal(calls[1][1].dental_enabled,false);
 nodes["package-toggle"].checked=true;fixture.accounts[0].can_book=false;await save();assert.equal(calls.length,2);assert.match(messages.at(-1),/vigentes/);
});


test("20-day commercial trial never auto-grants unvalidated add-ons, or changes legacy entitlements",()=>{
 const trial=read("supabase/commercial-trial-20-days-20261226.sql");
 const bootstrap=trial.slice(trial.indexOf("CREATE OR REPLACE FUNCTION"),trial.indexOf("ALTER TABLE cithela_private.cithela_selfservice_settings"));
 assert.match(bootstrap,/INSERT INTO cithela_private\.cithela_commercial_entitlements/);
 assert.match(bootstrap,/interval '20 days'/);
 assert.doesNotMatch(bootstrap,/cithela_tenant_package_access|cithela_quote_enablements|commercial_price|charge_now/);
 const packs=read("supabase/cithela_account_packages_20261117.sql");
 assert.match(packs,/c\.available and g\.state in \('pilot','active'\)/);
 assert.match(packs,/g\.expires_at is null or g\.expires_at>statement_timestamp\(\)/);
 const quote=read("supabase/cithela_quotes_v1.sql"),health=read("supabase/cithela_health_rates_live_20261117.sql");
 assert.match(quote,/cithela_quote_enablements e/);assert.match(quote,/c\.code='presupuestos' and c\.available=true/);
 assert.match(health,/cithela_health_ready/);assert.match(health,/a\.tenant_id=p_tenant_id and a\.state in \('pilot','active'\)/);
});
