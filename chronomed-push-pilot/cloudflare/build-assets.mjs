import {writeFileSync} from 'node:fs';
import {html,ui,sw,icon} from '../pilot.mjs';
const assets={
 '/':[html.replace('ChronoMed: aviso de prueba','ChronoMed: piloto Cloudflare'),'text/html'],
 '/ui.js':[ui,'text/javascript'],
 '/sw.js':[sw,'text/javascript'],
 '/icon.svg':[icon,'image/svg+xml']
};
writeFileSync(new URL('./generated-assets.mjs',import.meta.url),'export const assets='+JSON.stringify(assets)+';\n');
