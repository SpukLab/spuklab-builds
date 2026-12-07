import {writeFileSync} from 'node:fs';
import {html,ui,sw,icon} from '../pilot.mjs';

const slots={A:120,B:180,C:240};
const rows=Object.entries(slots).map(([slot,seconds])=>
  '<li><p><strong>Aviso '+slot+'</strong> <output id="cm-state-'+slot+'">Sin consultar</output></p>'+
  '<button type="button" disabled id="cm-set-'+slot+'">Programar (+'+seconds/60+' min)</button> '+
  '<button type="button" disabled id="cm-cancel-'+slot+'">Cancelar '+slot+'</button></li>').join('');
const panel='<section aria-labelledby="cm-suite"><h2 id="cm-suite">Tres avisos de prueba</h2>'+
  '<p>Programá A, B y C. Después cancelá B y bloqueá el iPhone. Deberían aparecer A y C, una sola vez cada uno.</p>'+
  '<ol>'+rows+'</ol><button type="button" disabled id="cm-check">Consultar A, B y C</button></section><hr>';
const enable='<button id="enable" disabled>Activar notificaciones</button>';
const page=html.replace('ChronoMed: aviso de prueba','ChronoMed: piloto Cloudflare')
  .replace('<button id="enable" disabled>Activar</button> ','')
  .replace('</label></p><hr><section','</label></p><p>'+enable+'</p><hr>'+panel+'<section');
const suite=String.raw`
const suiteSlots=${JSON.stringify(slots)};
const suiteIds=Object.keys(suiteSlots);
let readingSuite=false;
const syncSuiteControls=()=>{
  for(const slot of suiteIds){
    el('cm-set-'+slot).disabled=!sub||busy||readingSuite;
    el('cm-cancel-'+slot).disabled=!sub||busy||readingSuite;
  }
  el('cm-check').disabled=!sub||busy||readingSuite;
};
function drawSuite(slot,j){
  if(j)el('cm-state-'+slot).textContent=(labels[j.state]||'Estado desconocido')+(j.at?' · '+new Date(j.at).toLocaleTimeString('es-AR'):'');
}
for(const slot of suiteIds){
  el('cm-set-'+slot).onclick=async()=>drawSuite(slot,await request('schedule',{slot,seconds:suiteSlots[slot]}));
  el('cm-cancel-'+slot).onclick=async()=>drawSuite(slot,await request('cancel',{slot}));
}
el('cm-check').onclick=async()=>{
  readingSuite=true;syncSuiteControls();
  try{
    for(const slot of suiteIds){
      const j=await request('status',{slot});if(!j)return;
      drawSuite(slot,j);
    }
    show('Estados actualizados. Un envío aceptado no confirma por sí solo lo que mostró el iPhone.');
  }finally{readingSuite=false;syncSuiteControls();}
};
syncSuiteControls();
`;
const js=ui.replace("const controls=()=>{","const controls=()=>{\n  if(el('cm-check').onclick)syncSuiteControls();")+'\n'+suite;
const worker=sw.replace("body:'Tenés un recordatorio de prueba.'", "body:['A','B','C'].includes(d.slot)?'Recordatorio de prueba '+d.slot+'.':'Tenés un recordatorio de prueba.'");
const assets={
 '/':[page,'text/html'],
 '/ui.js':[js,'text/javascript'],
 '/sw.js':[worker,'text/javascript'],
 '/icon.svg':[icon,'image/svg+xml']
};
writeFileSync(new URL('./generated-assets.mjs',import.meta.url),'export const assets='+JSON.stringify(assets)+';\n');
