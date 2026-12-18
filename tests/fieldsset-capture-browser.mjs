// Browser-level integration test: node tests/fieldsset-capture-browser.mjs
import { chromium, webkit } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const html=await readFile(new URL('../spk_fieldsset_decks_test.html',import.meta.url));
const server=createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(html);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const engine=process.env.BROWSER==='webkit'?webkit:chromium;
let browser;
try{
  browser=await engine.launch({headless:true});
  const page=await browser.newPage({viewport:{width:1474,height:1024}});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.waitForFunction(()=>typeof decks!=='undefined'&&decks.length===4&&document.getElementById('deckWave3'));
  await page.locator('#btnPlay').click();await page.locator('#btnStop').click();
  await page.evaluate(()=>{
    state.bpm=180;
    function tone(hz){const b=audioCtx.createBuffer(2,audioCtx.sampleRate*2,audioCtx.sampleRate);for(let c=0;c<2;c++){const x=b.getChannelData(c);for(let i=0;i<x.length;i++)x[i]=.3*Math.sin(2*Math.PI*hz*i/b.sampleRate);}return b;}
    window.__testTone=tone;
    deckLoad(decks[0],tone(110),'base A');
    deckLoad(decks[1],tone(165),'base B');
    const e=entities[0],b=tone(220),id=poolAdd(b,{name:'test field',source:'synth'});const slot=materialPool[e.materialId];Object.assign(slot,{audioId:id,buffer:b,name:'test field',duration:b.duration});e.view='loop';e.level=.6;e.rhy.mode='none';e._playMode='sync';buildSegmentsForEntity(e);
  });
  await page.locator('#btnPlay').click();
  const initial=await page.evaluate(()=>({start:decks.slice(0,2).map(d=>d.startAt),playing:decks.map(d=>d.playing),fields:entities.map(e=>e.localPlaying)}));
  assert.equal(initial.start[0],initial.start[1]);assert.deepEqual(initial.playing,[true,true,false,false]);assert(initial.fields.every(x=>!x));
  await page.evaluate(()=>startLocalPlay(entities[0]));
  await page.waitForFunction(()=>entities[0].localPlaying&&!entities[0]._launchTimer&&entities[0].contActive,{},{timeout:10000});
  await page.evaluate(()=>{document.getElementById('resampleMode').value='future1';document.getElementById('captureSource').value='FIELDS';document.getElementById('captureCombine').value='replace';});
  await page.locator('#deckRack .deckCard').nth(2).locator('[data-act=target]').click();
  await page.waitForFunction(()=>!_fastDryBusy&&decks[2].buffer&&!entities[0].localPlaying,{},{timeout:30000});
  const captured=await page.evaluate(()=>({peak:capturePeak(decks[2].buffer),playing:decks.map(d=>d.playing),queue:audioQueue.items.length}));
  assert(captured.peak>0.00001);assert.deepEqual(captured.playing,[true,true,false,false]);assert(captured.queue>0);
  await page.evaluate(()=>{document.getElementById('routeFrom').value='2';document.getElementById('routeTo').value='3';document.getElementById('routeMode').value='replace';routeApply();});
  assert(await page.evaluate(()=>decks[3].buffer===decks[2].buffer));
  const refs=await page.evaluate(()=>{const doc=serializeProject();return {n:doc.decks.length,valid:validateDeckRefs(doc.decks,doc.audioPool),history:doc.decks[2].history.length};});
  assert.equal(refs.n,4);assert.equal(refs.valid,null);assert(refs.history>0);
  await page.locator('#btnStop').click();
  assert(await page.evaluate(()=>decks.every(d=>!d.playing)&&entities.every(e=>!e.localPlaying)));
  assert.deepEqual(errors,[]);console.log('PASS '+engine.name()+': master, sync, capture, auto stop, routing, persistence and STOP');
}finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
