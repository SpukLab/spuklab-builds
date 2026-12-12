import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const root=new URL("../index.html",import.meta.url);
const main=fs.readFileSync(root,"utf8");
const ui=fs.readFileSync(new URL("./cloud-ui.mjs",import.meta.url),"utf8");
const adapter=fs.readFileSync(new URL("./cloud.mjs",import.meta.url),"utf8");
const html=fs.readFileSync(new URL("./cloud.html",import.meta.url),"utf8");
const sql=fs.readFileSync(new URL("../supabase/cithela_quotes_v1.sql",import.meta.url),"utf8");

test("patient history keeps async behavior",()=>{
  assert.match(main,/async function cloudVerFicha\(id\)\{/);
  assert.match(main,/function openCithelaQuoteForPerson\(personId\)\{/);
});
test("the quote action is gated inside the patient record, without a sixth tab",()=>{
  assert.doesNotMatch(main,/CITHELA_QUOTES_PREVIEW_ENABLED/);
  assert.match(main,/hidden id="cloud-person-quote-action"/);
  assert.match(main,/p_command:'settings.get'/);
  assert.match(main,/state\.session\?\.user\?\.id===userId/);
  assert.match(main,/if\(!await CithelaCloud\.professionalQuoteAccess\(\)\)/);
  assert.match(main,/quoteButton\.hidden=false/);
  assert.doesNotMatch(main,/id="medico-tab-presupuestos"/);
});
test("patient handoff selects only a person in the currently-authorized tenant",()=>{
  assert.match(ui,/state\.people\.some\(p=>p\.id===target\)/);
  assert.match(ui,/await refreshQuotes\(\)/);
});
test("frontend does not access quote tables directly or include secret API keys",()=>{
  assert.doesNotMatch(adapter,/\.from\(["']cithela_quotes["']\)/);
  assert.doesNotMatch(adapter,/sb_secret_/i);
  assert.match(adapter,/\.rpc\("cithela_quote_command"/);
});
test("production data stays inaccessible without manual tenant enablement",()=>{
  assert.match(sql,/cithela_private\.cithela_quote_enablements/);
  assert.match(sql,/enabled=true/);
  assert.match(sql,/code','feature_disabled'/);
  assert.match(sql,/revoke all on public\.cithela_quotes from public,anon,authenticated/);
  assert.match(sql,/enable row level security/);
});
test("PDF and WhatsApp are prepared only from saved snapshots",()=>{
  assert.match(ui,/if\(!storedReady\(\)\)return;/);
  assert.match(ui,/const q=state\.current/);
  assert.match(html,/id="print-quote"/);
  assert.match(html,/id="prepare-share"/);
});

test("SQL has one complete migration and checks current commercial package",()=>{
  assert.equal((sql.match(/create or replace function public\.cithela_quote_command\(/g)||[]).length,1);
  assert.match(sql,/to authenticated;\s*$/);
  assert.match(sql,/c\.code='presupuestos' and c\.available=true/);
  assert.match(sql,/g\.tenant_id=p_tenant_id and g\.state in \('pilot','active'\)/);
  assert.match(sql,/g\.expires_at>statement_timestamp\(\)/);
  assert.match(sql,/commercial_entitlement_snapshot\(p_tenant_id,statement_timestamp\(\)\)/);
});

test("Services exposes the commercial catalog only after owner/admin and quote access checks",()=>{
  const start=main.indexOf('function updateServiceCatalogShortcut(');
  const end=main.indexOf('function updateHealthShortcut(',start);
  const guard=main.slice(start,end);
  assert.match(main,/id="cfg-service-commercial" hidden/);
  assert.match(guard,/professionalQuoteAccess\(\)/);
  assert.match(guard,/now\.session\?\.user\?\.id!==uid/);
  assert.match(guard,/now\.tenant\?\.id!==tenant\.id/);
  assert.match(guard,/\['owner','admin'\]/);
  assert.match(guard,/view=catalog/);
  assert.match(ui,/catalogRequested&&canView\("catalog"\)/);
  const coverage=fs.readFileSync(new URL("../configurar-coberturas.html",import.meta.url),"utf8");
  assert.match(coverage,/state\.accounts\.some\(a=>a\.tenant_id===target\)/);
});

test("mobile quote navigation uses a common anchor and aligned professional actions",()=>{
  assert.match(html,/id="quote-nav-anchor"/);
  assert.match(ui,/anchor\.getBoundingClientRect\(\)\.top\+window\.scrollY/);
  assert.doesNotMatch(ui,/querySelector\("\.quote-nav"\)\.scrollIntoView/);
  assert.match(main,/cloud-profile-action-grid\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(main,/id="cloud-person-quote-action" class="mb teal"/);
});
