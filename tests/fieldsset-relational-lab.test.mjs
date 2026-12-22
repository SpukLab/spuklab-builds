// Run: node tests/fieldsset-relational-lab.test.mjs
import { chromium, webkit } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const html=await readFile(new URL('../spk_fieldsset_relational_lab01.html',import.meta.url));
const server=createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(html);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const engine=process.env.BROWSER==='webkit'?webkit:chromium;
let browser;
try{
 browser=await engine.launch({headless:true});
 const page=await browser.newPage({viewport:{width:1194,height:820}});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:'+server.address().port);
 await page.waitForFunction(()=>typeof relation!=='undefined'&&document.getElementById('deckWave3'));
 assert(!(await page.locator('#relEnabled').isChecked()));
 await page.locator('#btnPlay').click();
 await page.locator('#btnStop').click();
 await page.evaluate(()=>{
  for(const i of [2,3]){
   const e=entities[i],b=audioCtx.createBuffer(2,audioCtx.sampleRate*2,audioCtx.sampleRate);for(let c=0;c<2;c++){const a=b.getChannelData(c);for(let n=0;n<a.length;n++)a[n]=.6*Math.sin(2*Math.PI*(i===2?180:240)*n/b.sampleRate);}
   const id=poolAdd(b,{name:'Lab test tone',source:'synth'});Object.assign(materialPool[e.materialId],{audioId:id,buffer:b,name:'Lab test tone',duration:b.duration});e.view='loop';e.rhy.mode='none';e.level=.8;e._playMode='free';e.auto='off';e.mute=false;buildSegmentsForEntity(e);
   startLocalPlay(e);
  }
 });
 await page.waitForFunction(()=>entities[2].localPlaying&&entities[3].localPlaying&&entities[2].gainNode.gain.value>.65);
 assert.equal(await page.evaluate(()=>relationScale(entities[2])),1);
 await page.locator('#relEnabled').check();
 await page.waitForFunction(()=>relation.value<.5&&entities[2].gainNode.gain.value<.55,{},{timeout:10000});
 const opposed=await page.evaluate(()=>({base:entities[2].level,source:entities[3].gainNode.gain.value,scale:relationScale(entities[2])}));
 assert.equal(opposed.base,.8);assert(opposed.source>.65);assert(opposed.scale<.5);
 await page.locator('#relMode').selectOption('follow');
 await page.waitForFunction(()=>relation.value>.8&&entities[2].gainNode.gain.value>.6,{},{timeout:10000});
 await page.evaluate(()=>stopLocalPlay(entities[3]));
 await page.waitForFunction(()=>relation.value<.3&&entities[2].gainNode.gain.value<.35,{},{timeout:10000});
 await page.locator('#relMode').selectOption('lfo');
 await page.locator('#relPeriod').selectOption('1');
 await page.waitForFunction(()=>relation.value<.6,{},{timeout:10000});
 await page.locator('#relEnabled').uncheck();
 await page.waitForFunction(()=>relationScale(entities[2])===1&&entities[2].gainNode.gain.value>.65,{},{timeout:10000});
 assert.equal(await page.evaluate(()=>entities[2].level),.8);
 // FUTURE + relation must record actual processed audio rather than dry offline output.
 await page.locator('#relEnabled').check();
 await page.locator('#relMode').selectOption('lfo');
 await page.locator('#relPeriod').selectOption('1');
 await page.evaluate(()=>{state.bpm=120;document.getElementById('resampleMode').value='future1';document.getElementById('captureSource').value='FIELDS';document.getElementById('captureCombine').value='replace';document.getElementById('captureAutoStop').checked=true;});
 await page.locator('#deckRack .deckCard').nth(2).locator('[data-act=target]').click();
 assert(await page.evaluate(()=>liveResample&&liveResample.relationTake&&liveResample.target===2));
 await page.waitForFunction(()=>!liveResample&&decks[2].buffer&&!entities[2].localPlaying,{},{timeout:15000});
 const take=await page.evaluate(()=>({duration:decks[2].buffer.duration,peak:capturePeak(decks[2].buffer),name:decks[2].name,original:entities[2].level}));
 assert(Math.abs(take.duration-2)<.01,JSON.stringify(take));assert(take.peak>.01);assert(take.name.includes('RELATION'));assert.equal(take.original,.8);
 // The take must contain the modulation, not just nonzero dry audio.
 const envelope=await page.evaluate(()=>{const b=decks[2].buffer,x=b.getChannelData(0),n=Math.floor(x.length/8),out=[];for(let k=0;k<8;k++){let sum=0;for(let i=k*n;i<(k+1)*n;i++)sum+=x[i]*x[i];out.push(Math.sqrt(sum/n));}return out;});
 assert(Math.max(...envelope)>2*Math.min(...envelope),JSON.stringify(envelope));
 const banner=page.locator('#perfBannerToggle');
 assert(await page.locator('#perfPanel').isVisible());
 await banner.click();assert(!(await page.locator('#perfPanel').isVisible()));
 await banner.click();assert(await page.locator('#perfPanel').isVisible());


 assert.equal(await page.evaluate(()=>DB_NAME),'spukfields_relational_lab01_db');
 assert.deepEqual(errors,[]);
 console.log('PASS '+engine.name()+': live envelope, opposition, gate, LFO, bypass, base-state preservation');
}finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
