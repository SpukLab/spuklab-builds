import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac} from 'node:crypto';
import {handleCommercialWebhook,COMMERCIAL_SELLER} from './mercadopago-commercial-webhook.mjs';
const secret='commercial-secret-for-tests-only',testSecret='test-secret-for-tests-only',nowMs=Date.now();
function request({id='12345',reqId='request-1',mode=true,merchant=COMMERCIAL_SELLER,key=secret,ts=String(Math.floor(nowMs/1000))}={}){
 const sig=createHmac('sha256',key).update('id:'+id+';request-id:'+reqId+';ts:'+ts+';').digest('hex');
 return new Request('https://example.invalid/?type=payment&data.id='+id,{method:'POST',headers:{'x-signature':'ts='+ts+',v1='+sig,'x-request-id':reqId},body:JSON.stringify({type:'payment',data:{id},user_id:merchant,live_mode:mode,date_created:new Date(nowMs).toISOString()})});
}
function setup(){
 const stored=[];
 return {stored,config:{secret,testSecret,merchantUserId:COMMERCIAL_SELLER,nowMs,async storeSignedEvent(e){stored.push(e);return {ok:true,code:'recorded'};}}};
}
test('commercial signed notifications stored separately; new delivery on same resource is distinct',async()=>{
 const {config,stored}=setup();
 assert.equal((await handleCommercialWebhook(request(),config)).status,200);
 assert.equal((await handleCommercialWebhook(request({reqId:'request-2'}),config)).status,200);
 assert.equal((await handleCommercialWebhook(request(),config)).status,200);
 assert.ok(stored[0].eventId.startsWith('commercial_'));
 assert.notEqual(stored[0].eventId,stored[1].eventId);
 assert.equal(stored[0].eventId,stored[2].eventId);
});
test('simulator stays false-mode, invalid HMAC and other sellers rejected',async()=>{
 const {config,stored}=setup();
 assert.equal((await handleCommercialWebhook(request({mode:false}),config)).status,200);
 assert.equal(stored[0].liveMode,false);
 assert.equal((await handleCommercialWebhook(request({key:testSecret}),config)).status,401);
 assert.equal((await handleCommercialWebhook(request({merchant:'3813812326'}),config)).status,403);
 assert.equal((await handleCommercialWebhook(request({ts:'1600000000'}),config)).status,401);
 assert.equal(stored.length,1);
});
test('shared secret, missing configuration and unavailable storage fail closed',async()=>{
 const {config}=setup();
 assert.equal((await handleCommercialWebhook(request(),{...config,secret:testSecret})).status,503);
 assert.equal((await handleCommercialWebhook(request(),{...config,merchantUserId:''})).status,503);
 assert.equal((await handleCommercialWebhook(request(),{...config,storeSignedEvent:async()=>{throw Error('offline');}})).status,503);
});
