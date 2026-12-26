// Browser acceptance of the actual onboarding page with fully isolated fake Auth and admission.
const {chromium,webkit}=require("playwright");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const http=require("node:http");
const root=__dirname;
const prefix="/spuklab-builds/cithela/";
const pageName=prefix+"alta-autoservicio.html";
const mime={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".svg":"image/svg+xml",".png":"image/png",".webmanifest":"application/manifest+json"};
function server(){
 return http.createServer((req,res)=>{
  const url=new URL(req.url,"http://127.0.0.1");
  if(!url.pathname.startsWith(prefix)){res.writeHead(404);res.end();return;}
  const target=path.resolve(root,url.pathname.slice(prefix.length));
  if(!target.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}
  fs.readFile(target,(err,data)=>{
   if(err){res.writeHead(404);res.end();return;}
   res.writeHead(200,{"Content-Type":mime[path.extname(target)]||"application/octet-stream"});res.end(data);
  });
 });
}
async function setup(browser,origin,{width=390,authorized=true,existing=false,testMode=true,termsVersion='selfservice-trial-20261226'}={}){
 const page=await browser.newPage({viewport:{width,height:844}});
 const errors=[],navigations=[];
 page.on("pageerror",err=>errors.push(err.message));
 const apiOrigin="https://mcqknmqhtmihegmifuka.supabase.co";
 await page.addInitScript(({authorized,existing,termsVersion})=>{
  const calls=[];
  const verified={user:{id:"fixture-qa",email:"qa@invalid.example",email_confirmed_at:"2026-12-12T00:00:00Z"}};
  let session=existing?verified:null;
  window.__qaCalls=calls;
  const auth={getSession:async()=>({data:{session}}),onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),
   signUp:async input=>{calls.push(["signup",input.email]);return {data:{session:null},error:null}},
   verifyOtp:async input=>{calls.push(["verify",input.email,input.type]);session=verified;return {data:{session},error:null}},
   signOut:async()=>{session=null;return {error:null}},
   signInWithPassword:async()=>({data:{session:verified},error:null}),
   signInWithOAuth:async()=>{calls.push(["google"]);return {error:Error("simulated cancellation")}}
  };
  const functions={invoke:async(_name,{body})=>{
   calls.push([body.action,body.payload]);
   if(body.action==="resume")return {data:existing?{ok:true,code:"workspace_exists"}:{ok:false,code:"no_pending_admission"}};
   if(body.action==="test_status")return {data:authorized?{ok:true,code:"available",terms_version:termsVersion,sitekey:"fixture-sitekey"}:{ok:false,code:"admissions_closed"}};
   if(body.action==="admit")return {data:authorized&&session?{ok:true,code:"grant_ready"}:{ok:false,code:"admissions_closed"}};
   return {data:{ok:false,code:"unsupported"}};
  }};
  window.supabase={createClient:()=>({auth,functions})};
  window.CithelaAuthCaptcha={wrap(){},config:async()=>({required:true,sitekey:"fixture-sitekey"}),token:async()=>{calls.push(["captcha"]);return "fixture-captcha"}};
 },{authorized,existing,termsVersion});
 await page.route("**/*",async route=>{
  const url=new URL(route.request().url());
  if(url.origin===origin){
   if(url.pathname.endsWith("/commercial/auth-captcha.js"))return route.fulfill({contentType:"text/javascript",body:"/* isolated fixture */"});
   return route.continue();
  }
  if(url.hostname==="cdn.jsdelivr.net"&&url.pathname.includes("supabase"))return route.fulfill({contentType:"text/javascript",body:"/* isolated fixture */"});
  if(url.origin===apiOrigin){
   const headers={"access-control-allow-origin":origin,"access-control-allow-methods":"POST, GET, OPTIONS","access-control-allow-headers":"apikey, content-type","content-type":"application/json"};
   if(route.request().method()==="OPTIONS")return route.fulfill({status:204,headers});
   if(url.pathname==="/auth/v1/settings")return route.fulfill({status:200,headers,body:JSON.stringify({external:{google:true}})});
   if(url.pathname==="/functions/v1/cithela-selfservice")return route.fulfill({status:503,headers,body:JSON.stringify({ok:false,code:"admissions_closed"})});
  }
  if(url.origin==="https://spuklab.github.io"&&url.pathname===prefix){
   navigations.push(url.href);
   return route.fulfill({contentType:"text/html",body:"<h1>Destino simulado</h1>"});
  }
  return route.abort();
 });
 await page.goto(origin+pageName+(testMode?"?prueba=1":""));
 return {page,errors,navigations};
}
async function main(){
 const srv=server();
 await new Promise(resolve=>srv.listen(0,"127.0.0.1",resolve));
 const origin="http://127.0.0.1:"+srv.address().port;
 try{
  for(const [name,engine] of [["chromium",chromium],["webkit",webkit]]){
   const browser=await engine.launch({headless:true});
   try{
    for(const width of [320,390,768]){
     const {page,errors,navigations}=await setup(browser,origin,{width});
     await page.waitForFunction(()=>!document.getElementById("create").disabled);
     assert.equal(await page.locator("#connected").isVisible(),false);
     await page.locator("#email").fill("qa@invalid.example");
     await page.locator("#password").fill("fixture-password");
     await page.locator("#confirm").fill("fixture-password");
     await page.locator("#create").click();
     await page.waitForFunction(()=>document.getElementById("status").textContent.includes("Revisá tu correo"));
     assert.equal(await page.locator("#password").inputValue(),"");
     await page.locator("#email-code-panel summary").click();
     await page.locator("#email-code").fill("123456");
     await page.locator("#verify-email-code").click();
     await page.locator("#connected:visible").waitFor();
     await page.waitForFunction(()=>!document.getElementById("activate").disabled);
     assert.equal(await page.locator("#account-card").isVisible(),false);
     assert.equal(await page.locator("#progress-trial").getAttribute("aria-current"),"step");
     assert.match(await page.locator("#trial-terms").textContent(),/20 días sin tarjeta/);
     await page.locator("#activate").click();
     assert.equal(await page.evaluate(()=>window.__qaCalls.some(c=>c[0]==="admit")),false);
     await page.locator("#accept-terms").check();
     assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),"Horizontal overflow");
     await page.locator("#activate").click();
     await page.waitForURL("https://spuklab.github.io/spuklab-builds/cithela/?pilotTenant=1");
     assert.equal(navigations.length,1);
     assert.deepEqual(errors,[]);
     await page.close();
     console.log("PASS controlled signup and consent",name,width);
    }
    const closed=await setup(browser,origin,{testMode:false});
    await closed.page.waitForFunction(()=>document.getElementById("availability").textContent.includes("cerradas"));
    assert.equal(await closed.page.locator("#create").isDisabled(),true);
    assert.equal(await closed.page.locator("#login").isDisabled(),false);
    await closed.page.close();
    const stale=await setup(browser,origin,{termsVersion:"selfservice-trial-20261111"});
    await stale.page.waitForFunction(()=>!document.getElementById("create").disabled);
    await stale.page.locator("#email").fill("qa@invalid.example");
    await stale.page.locator("#email-code-panel summary").click();
    await stale.page.locator("#email-code").fill("123456");
    await stale.page.locator("#verify-email-code").click();
    await stale.page.locator("#connected:visible").waitFor();
    await stale.page.waitForFunction(()=>document.getElementById("availability").textContent.includes("condiciones se actualizaron"));
    assert.equal(await stale.page.locator("#activate").isDisabled(),true);
    assert.equal(await stale.page.evaluate(()=>window.__qaCalls.some(c=>c[0]==="admit")),false);
    await stale.page.close();
    const existing=await setup(browser,origin,{existing:true,testMode:false});
    await existing.page.locator("#continue:visible").waitFor();
    assert.equal(await existing.page.locator("#trial-terms").isVisible(),false);
    await existing.page.locator("#continue").click();
    await existing.page.waitForURL("https://spuklab.github.io/spuklab-builds/cithela/");
    assert.equal(existing.navigations.length,1);
    assert.deepEqual(existing.errors,[]);
    await existing.page.close();
    console.log("PASS closed admissions and existing-account continuation",name);
   }finally{await browser.close();}
  }
 }finally{await new Promise(resolve=>srv.close(resolve));}
}
main().catch(error=>{console.error(error);process.exitCode=1;});
