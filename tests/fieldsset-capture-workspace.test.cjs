// Run: node tests/fieldsset-capture-workspace.test.cjs
const fs=require('node:fs');const path=require('node:path');
function testCaptureWorkspace(html){
  const checks=[];
  function check(name,ok){if(!ok)throw Error(name);checks.push(name);}
  function part(a,b){const start=html.indexOf(a),end=html.indexOf(b,start);if(start<0||end<0)throw Error('missing '+a);return html.slice(start,end);}
  const scripts=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)];scripts.forEach(m=>new Function(m[1]));check('JavaScript syntax',scripts.length>0);
  const audioCode="var audioCtx={createBuffer:(c,n,s)=>({length:n,sampleRate:s,numberOfChannels:c,channels:Array.from({length:c},()=>new Float32Array(n)),getChannelData(i){return this.channels[i]}})};";
  const audioTest=new Function("check",audioCode+part("function capturePeak(","function retainCapture(")+`
    var a=audioCtx.createBuffer(2,4,48000),b=audioCtx.createBuffer(2,2,48000),eq=(x,y)=>Math.abs(x-y)<1e-6;
    a.channels.forEach(c=>c.fill(.4));b.channels.forEach(c=>c.fill(.2));
    check('additive layer repeats shorter source',eq(combineDeckBuffers(a,b,.5,'layer').channels[0][3],.5));
    check('original buffer unchanged',eq(a.channels[0][0],.4));
    check('blend proportional',eq(combineDeckBuffers(a,b,.5,'blend').channels[0][0],.3));
    check('zero contribution retains original',eq(combineDeckBuffers(a,b,0,'layer').channels[0][0],.4));
    a.channels.forEach(c=>c.set([.9,.2,.9,.2]));b.channels.forEach(c=>c.fill(.9));
    var z=combineDeckBuffers(a,b,1,'layer');
    check('peak protection',capturePeak(z)<=1.000001);
    check('peak protection reduces new layer only',eq(z.channels[0][1],.3));
    check('old peak unchanged in source',eq(a.channels[0][0],.9));
    var mono=audioCtx.createBuffer(1,2,24000);mono.channels[0].set([.2,.4]);a.channels.forEach(c=>c.fill(.1));
    z=combineDeckBuffers(a,mono,.5,'layer');check('mono and differing sample rates',eq(z.channels[1][1],.25));
  `);audioTest(check);
  const autoTest=new Function("check", "var es=[{id:'a',localPlaying:true,_captureGeneration:1},{id:'b',localPlaying:true,_captureGeneration:2},{id:'c',localPlaying:true,_captureGeneration:1}],stopped=[];function getEntity(id){return es.find(e=>e.id===id)}function stopLocalPlay(e){stopped.push(e.id);e.localPlaying=false;}"+part("function captureParticipant(","function capturePeak(")+`
    stopCapturedFields([{id:'a',generation:1},{id:'b',generation:1}]);
    check('auto stop only captured generation',stopped.join(',')==='a'&&es[1].localPlaying&&es[2].localPlaying);
  `);autoTest(check);
  const refs=new Function("return "+part("function validateDeckRefs(","function restoreDeckState(").trim())();
  check('legacy project accepted',refs([{audioId:'a'},{audioId:null}],{a:{}})===null);
  check('four decks with history accepted',refs([{},{},{audioId:'a',history:[{audioId:'b'}]},{}],{a:{},b:{}})===null);
  check('missing deck audio rejected',!!refs([{},{},{audioId:'missing'}],{}));
  check('missing history rejected',!!refs([{history:[{audioId:'missing'}]}],{}));
  check('invalid shape rejected',!!refs({},{})&&!!refs([null],{}));
  const globalTest=new Function("check","var deckClock=3,decks=[{i:0,mode:'sync'},{i:1,mode:'sync'},{i:2,mode:'sync'},{i:3,mode:'free'}],calls=[];function deckPlay(d,t,at){calls.push([d.i,at])}function deckStop(d){calls.push(d.i)}"+part("function deckGlobal(","function deckRemember(")+`
    deckGlobal(true);check('master launches only A/B on same clock',JSON.stringify(calls)==='[[0,3],[1,3]]');calls=[];deckGlobal(false);check('master stops all decks',calls.join(',')==='0,1,2,3');
  `);globalTest(check);
  check('capture cancellation checked after async render',html.includes('if(epoch!==captureEpoch)'));
  check('field sync and auto stop default',html.includes("return e._playMode==='free'?'free':'sync'")&&html.includes('id="captureAutoStop" type="checkbox" checked'));
  return checks;
}

const checks=testCaptureWorkspace(fs.readFileSync(path.join(__dirname,'..','spk_fieldsset_decks_test.html'),'utf8'));for(const check of checks)console.log('PASS '+check);console.log(checks.length+' checks passed');
