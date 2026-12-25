import { chromium, webkit } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const html=await readFile(new URL('../spk_fieldsset_v32_capture_preview.html',import.meta.url));
const server=createServer((req,res)=>{res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(html);});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const engine=process.env.BROWSER==='webkit'?webkit:chromium;
let browser;
try{
 browser=await engine.launch({headless:true});
 const page=await browser.newPage({viewport:{width:1194,height:820},acceptDownloads:true});
 const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto('http://127.0.0.1:'+server.address().port);
 await page.waitForFunction(()=>typeof takeMasterWAV==='function'&&document.getElementById('deckWave3'));
 const math=await page.evaluate(async()=>{
   const v=take24(new Float32Array([-1,0,1]),new Float32Array([1,0,-1]),3);
   const blob=takeMasterWAV({frames:3,sr:48000,chunks:[v]});
   const d=new DataView(await blob.arrayBuffer());
   return {bytes:Array.from(v),size:blob.size,format:d.getUint16(20,true),channels:d.getUint16(22,true),rate:d.getUint32(24,true),bits:d.getUint16(34,true),data:d.getUint32(40,true),longFits:334*48000*6<TAKE_MASTER_LIMIT};
 });
 assert.deepEqual(math.bytes,[0,0,128,255,255,127,0,0,0,0,0,0,255,255,127,0,0,128]);assert.equal(math.size,62);assert.equal(math.format,1);assert.equal(math.channels,2);assert.equal(math.rate,48000);assert.equal(math.bits,24);assert.equal(math.data,18);assert(math.longFits);
 await page.locator('#btnPlay').click();
 await page.evaluate(()=>{
  const e=entities[0],b=audioCtx.createBuffer(2,audioCtx.sampleRate*2,audioCtx.sampleRate);for(let c=0;c<2;c++){const a=b.getChannelData(c);for(let n=0;n<a.length;n++)a[n]=.4*Math.sin(2*Math.PI*180*n/b.sampleRate);}
  const id=poolAdd(b,{name:'Record test tone',source:'synth'});Object.assign(materialPool[e.materialId],{audioId:id,buffer:b,name:'Record test tone',duration:b.duration});e.view='loop';e.rhy.mode='none';e.level=.8;e._playMode='free';e.auto='off';e.mute=false;buildSegmentsForEntity(e);startLocalPlay(e);
  TAKE_STEMS_LIMIT=4096*40*2; // force the short stems cap without a long run
 });
 await page.locator('#btnRecTake').click();
 await page.waitForFunction(()=>takeMaster&&takeMaster.frames>audioCtx.sampleRate*1.5&&takePCM&&takePCM.failed);
 await page.locator('#btnRecTake').click();
 const take=await page.evaluate(()=>{const t=captureEngine.takes[0],p=t.masterPCM;return {frames:p.frames,sr:p.sr,bytes:p.chunks.reduce((n,b)=>n+b.byteLength,0),nonzero:p.chunks.some(b=>b.some(x=>x!==0)),stems:!!t.pcm};});
 assert(take.frames>take.sr);assert.equal(take.bytes,take.frames*6);assert(take.nonzero);assert(!take.stems);
 const takesButton=page.locator('#btnTakes'),panel=page.locator('#takesPanel');
 assert.equal(await panel.isVisible(),false);
 assert.equal(await takesButton.getAttribute('aria-expanded'),'false');
 await takesButton.click(); // no second tap to hide the initial CSS-hidden state
 assert(await panel.isVisible());
 assert.equal(await takesButton.getAttribute('aria-expanded'),'true');
 const downloads=[];page.on('download',d=>downloads.push(d));
 await page.getByRole('button',{name:'MIX WAV',exact:true}).click();
 const link=page.locator('#renderStatus a[download]');
 assert(await link.isVisible());const file=await link.evaluate(async a=>{const b=await (await fetch(a.href)).arrayBuffer(),d=new DataView(b);return {size:b.byteLength,frames:d.getUint32(40,true)/6,format:d.getUint16(20,true)};});assert.equal(file.frames,take.frames);assert.equal(file.size,44+take.bytes);assert.equal(file.format,1);
 assert.equal(downloads.length,0,'MIX WAV prepares a link, not an automatic download');
 const before=await link.getAttribute('href');
 await takesButton.click();
 assert.equal(await panel.isVisible(),false);
 assert.equal(await takesButton.getAttribute('aria-expanded'),'false');
 await takesButton.click();
 assert(await panel.isVisible());
 assert.equal(await link.getAttribute('href'),before,'link must survive closing TAKES');
 const saving=page.waitForEvent('download');
 await link.click();
 const download=await saving;
 assert.match(download.suggestedFilename(),/_mix\.wav$/);
 assert.equal(await download.failure(),null);
 const saved=await readFile(await download.path());
 assert.equal(saved.length,44+take.bytes);
 assert.equal(saved.toString('ascii',0,4),'RIFF');
 assert.equal(saved.toString('ascii',8,12),'WAVE');
 assert.equal(saved.readUInt16LE(22),2);
 assert.equal(saved.readUInt32LE(24),take.sr);
 assert.equal(saved.readUInt16LE(34),24);
 assert.equal(saved.readUInt32LE(40),take.bytes);
 assert(saved.subarray(44).some(x=>x!==0));
 assert.equal(await link.getAttribute('href'),before,'saved link remains available for retry');
 assert(await page.evaluate(()=>!captureEngine.replaying));
 // At the master cap, keep the prefix and label it partial.
 await page.evaluate(()=>{TAKE_MASTER_LIMIT=4096*6*2;});
 await page.locator('#btnRecTake').click();
 await page.waitForFunction(()=>takeMaster&&takeMaster.truncated);
 await page.locator('#btnRecTake').click();
 const partial=await page.evaluate(()=>captureEngine.takes[1].masterPCM);
 assert(partial.truncated);assert.equal(partial.frames,8192);
 assert(await page.getByRole('button',{name:'MIX WAV (PARTIAL)',exact:true}).isVisible());
 assert.deepEqual(errors,[]);
 console.log('PASS '+engine.name()+': direct stereo, short-stem limit, 24-bit WAV, one-tap TAKES, manual WAV download, retryable link, partial take retention');
}finally{if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));}
