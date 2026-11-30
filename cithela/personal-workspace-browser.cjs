// Isolated browser regression; no real credentials, network or patient records.
const { chromium, webkit }=require('playwright');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const assert=require('node:assert/strict');
(async()=>{
 for(const [name,engine] of [['chromium',chromium],['webkit',webkit]]){
  const browser=await engine.launch({headless:true});
  try{
   for(const mode of ['dual','empty','patient']){
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
    await page.route('http**/*',r=>r.abort());
    await page.addInitScript(({mode})=>{
     const user={id:'00000000-0000-4000-8000-000000000001',email:'qa@example.invalid'};
     const own='00000000-0000-4000-8000-000000000002',other='00000000-0000-4000-8000-000000000003';
     let session={user,access_token:'qa'},callback;
     const profile={tenant_id:other,person_id:'00000000-0000-4000-8000-000000000004',tenant_name:'Consultorio personal QA',name:'Paciente QA',timezone:'America/Argentina/Buenos_Aires',brand_theme:'sage',appointments:[]};
     const data={cithela_tenant_memberships:mode==='patient'?[]:[{tenant_id:own,role:'owner'}],cithela_tenants:{id:own,display_name:'Establecimiento propio QA',timezone:'America/Argentina/Buenos_Aires',status:'active',brand_theme:'sage'},cithela_people:[{id:'00000000-0000-4000-8000-000000000005',display_name:'Cliente privado QA'}]};
     const query=table=>{
      const result={data:data[table]??[],error:null};
      const q={select:()=>q,order:()=>q,eq:()=>q,limit:()=>q,single:()=>Promise.resolve(result),then:(yes,no)=>Promise.resolve(result).then(yes,no)};
      return q;
     };
     window.__qaPortalDelay=0;window.__qaPortalCalls=0;window.__qaSignOutCalls=0;
     window.__qaSwitch=()=>{session={user:{id:'00000000-0000-4000-8000-000000000009',email:'other@example.invalid'},access_token:'qa-other'};callback?.('SIGNED_IN',session);};
     window.supabase={createClient:()=>({
      auth:{onAuthStateChange:f=>{callback=f;return {data:{subscription:{unsubscribe(){}}}}},getSession:async()=>({data:{session},error:null}),getUser:async()=>({data:{user:session?.user},error:null}),signOut:async()=>{window.__qaSignOutCalls++;session=null;callback?.('SIGNED_OUT',null);return {error:null}}},
      from:query,channel:()=>{const ch={on:()=>ch,subscribe:()=>ch};return ch},removeChannel:async()=>{},
      rpc:async(name)=>{
       if(name==='cithela_patient_portal'){window.__qaPortalCalls++;const response={ok:true,profiles:mode==='empty'?[]:[profile]};if(window.__qaPortalDelay)await new Promise(r=>setTimeout(r,window.__qaPortalDelay));return {data:response,error:null};}
       return {data:{ok:true},error:null};
      }
     })};
    },{mode});
    await page.goto(pathToFileURL(path.join(__dirname,'index.html')).href,{waitUntil:'domcontentloaded'});
    if(mode==='patient'){
     await page.waitForSelector('#screen-patient-cloud.active',{timeout:20000});
     await page.waitForFunction(()=>document.querySelector('#patient-cloud-list')?.textContent.includes('Consultorio personal QA'));
     assert.equal(await page.locator('#personal-return-professional').isVisible(),false);
     assert.equal(await page.locator('#personal-workspace-tabs').isVisible(),false);
    }else{
     await page.waitForSelector('#screen-medico.active',{timeout:20000});
     assert.equal(await page.locator('#professional-tabs > #professional-open-personal.tab').count(),1);
     assert.equal(await page.locator('#professional-personal-entry').count(),0);
     await page.locator('#professional-open-personal').click();
     await page.waitForSelector('#screen-patient-cloud.active');
     if(mode==='dual'){
      await page.waitForFunction(()=>document.querySelector('#patient-cloud-list')?.textContent.includes('Consultorio personal QA'));
      assert.equal((await page.locator('#patient-cloud-list').textContent()).includes('Cliente privado QA'),false);
     }else{
      await page.waitForFunction(()=>document.querySelector('#patient-cloud-list')?.textContent.includes('Todavía no tenés turnos personales'));
     }
     assert.equal(await page.locator('#personal-return-professional').isVisible(),true);
     assert.equal(await page.locator('#personal-tabs > #personal-current-tab[aria-current="page"]').textContent(),'Mis turnos');
     await page.evaluate(()=>setCithelaUiLanguage('en'));
     assert.equal(await page.locator('#personal-return-professional').textContent(),'Back to my schedule');
     assert.equal(await page.locator('#personal-current-tab').textContent(),'My appointments');
     await page.locator('#personal-return-professional').click();
     await page.waitForSelector('#screen-medico.active');
     assert.equal(await page.locator('#medico-tab-agenda.on').count(),1);
     assert.equal(await page.locator('#personal-workspace-tabs').isVisible(),false);
     assert.equal(await page.locator('#patient-cloud-list').textContent(),'');
     assert.equal(await page.evaluate(()=>window.__qaSignOutCalls),0);
     if(mode==='dual'){
      await page.locator('#professional-open-personal').click();
      await page.waitForSelector('#screen-patient-cloud.active');
      await page.evaluate(()=>{window.__qaPortalDelay=250;patientRefreshPortal();window.__qaSwitch()});
      await page.waitForSelector('#screen-login.active');
      await page.waitForTimeout(400);
      assert.equal(await page.locator('#patient-cloud-list').textContent(),'');
      assert.equal(await page.locator('#personal-return-professional').isVisible(),false);
     }
    }
    console.log('PASS personal workspace '+name+' '+mode);
    await page.close();
   }
  }finally{await browser.close();}
 }
})().catch(e=>{console.error(e);process.exit(1)});
