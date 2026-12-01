import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
const html=readFileSync(new URL("./comercial-admin.html",import.meta.url),"utf8");

test("administración ofrece navegación accesible a módulos existentes",()=>{
  assert.match(html,/<nav class="console-nav" aria-label="Ir a sección de administración">/);
  for(const id of ["cuentas","selfservice-controls","package-controls","expiry-notices","pricing-controls","courtesy-controls","retention-controls","booking-admin"]){
    assert.match(html,new RegExp('href="#'+id+'"'));
    assert.match(html,new RegExp('id="'+id+'"'));
  }
});

test("autoservicio está próximo a cuentas y conserva sus formularios y permisos",()=>{
  assert.ok(html.indexOf('id="cuentas"')<html.indexOf('id="selfservice-controls"'));
  assert.ok(html.indexOf('id="selfservice-controls"')<html.indexOf('id="booking-admin"'));
  for(const token of ['name="enabled"','name="daily_limit"','name="active_limit"','id="selfservice-test-form"']){
    assert.ok(html.includes(token),token);
  }
  assert.match(html,/Cada profesional administra su enlace y QR desde su propia agenda/);
  assert.match(html,/Uso excepcional de soporte/);
});

test("sin modificaciones a acciones administrativas de servidor",()=>{
  for(const id of ["select-price","grant-free","revoke-free","reload","booking-copy","mp-test-check","retry","package-save","selfservice-test-form"]){
    assert.ok(html.includes('id="'+id+'"'),id);
  }
  assert.doesNotMatch(html,/delete\s+from\s+cithela_/i);
});

test("navegación agrupada conserva enlaces directos y muestra una sola sección",()=>{
 const start=html.indexOf("const ADMIN_GROUPS=");
 const end=html.indexOf("window.addEventListener('hashchange',renderAdminRoute)",start);
 assert.ok(start>0&&end>start);
 const groups={home:['admin-home','expiry-notices'],accounts:['cuentas','selfservice-controls','booking-admin'],modules:['package-controls'],subscriptions:['pricing-controls','courtesy-controls'],system:['retention-controls','mp-diagnostics']};
 const ids=Object.values(groups).flat();
 const elements=Object.fromEntries([...ids,'admin-finance-grid','admin-subnav'].map(id=>[id,{hidden:false}]));
 const context={$:id=>elements[id],window:{location:{hash:''}},document:{querySelectorAll:()=>[]}};
 runInNewContext(html.slice(start,end),context);
 for(const [group,sections] of Object.entries(groups))for(const section of sections){
  context.window.location.hash='#'+section;
  runInNewContext('renderAdminRoute()',context);
  assert.equal(ids.filter(id=>!elements[id].hidden).join(','),section);
  assert.equal(elements['admin-finance-grid'].hidden,!['subscriptions','system'].includes(group));
 }
 context.window.location.hash='#unknown';
 runInNewContext('renderAdminRoute()',context);
 assert.equal(ids.filter(id=>!elements[id].hidden).join(','),'admin-home');
});

test("resumen usa datos existentes, distingue vigencia y no inventa métricas faltantes",()=>{
 const start=html.indexOf("function commercialMetrics(");
 const end=html.indexOf("function renderCommercialMetrics(",start);
 assert.ok(start>0&&end>start);
 const context={now:Date.parse('2026-12-01T00:00:00Z'),snapshot:{tenants:[
  {status:'trialing',trial_ends_at:'2026-12-05T00:00:00Z'},
  {status:'trialing',trial_ends_at:'2026-11-25T00:00:00Z'},
  {status:'legacy'},
  {status:'active',complimentary:true}
 ],candidates:[{}]}};
 runInNewContext(html.slice(start,end),context);
 assert.equal(runInNewContext('JSON.stringify(commercialMetrics(snapshot,now))',context),
  '{"accounts":4,"trials":1,"courtesies":1,"review":1}');
 assert.equal(runInNewContext('JSON.stringify(commercialMetrics({},now))',context),
  '{"accounts":null,"trials":null,"courtesies":null,"review":null}');
});

test("escrituras existentes conservan confirmaciones de seguridad",()=>{
 assert.match(html,/¿Agregar la tarifa borrador/);
 assert.match(html,/¿Guardar estos plazos de revisión\?/);
 assert.match(html,/¿Seleccionar este precio/);
 assert.match(html,/¿Revocar la cortesía/);
});
