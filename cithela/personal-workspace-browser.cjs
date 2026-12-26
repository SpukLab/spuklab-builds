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
     data.cithela_resources=mode==='dual'?[{id:'00000000-0000-4000-8000-000000000008',name:'Profesional QA',active:true},{id:'00000000-0000-4000-8000-000000000010',name:'Consultorio QA',active:true}]:[{id:'00000000-0000-4000-8000-000000000008',name:'Profesional QA',active:true}];
     const date=new Date(Date.now()+7*86400000).toISOString().slice(0,10);
     const appt='00000000-0000-4000-8000-000000000006';
     data.cithela_people[0].phone_e164='+12025550101';
     data.cithela_appointments=mode==='dual'?[{id:appt,person_id:data.cithela_people[0].id,service_id:'00000000-0000-4000-8000-000000000007',resource_id:'00000000-0000-4000-8000-000000000008',starts_at:date+'T17:30:00.000Z',ends_at:date+'T18:00:00.000Z',status:'pending',service_name:'Consulta QA',duration_min:30,resource_name:'Profesional QA',row_version:1}]:[];
     window.__qaApptId=appt;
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
      rpc:async(name,args)=>{
       if(name==='cithela_availability_query')return {data:{ok:true,slots:['10:15','11:00']},error:null};
       if(name==='cithela_reservation_command'&&args.p_command==='appointment.reschedule'){
        const a=data.cithela_appointments[0];a.starts_at=args.p_payload.starts_at;a.ends_at=new Date(Date.parse(a.starts_at)+1800000).toISOString();a.row_version++;
        return {data:{ok:true},error:null};
       }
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
    }else{
     await page.waitForSelector('#screen-medico.active',{timeout:20000});
     assert.equal(await page.locator('#professional-brand #professional-open-personal').count(),1);
     assert.equal(await page.locator('#professional-tabs > button').count(),5);
     assert.equal(await page.locator('#professional-personal-entry').count(),0);
     if(mode==='dual'){
      // Real settings rendering from fixture resources; Calendar shortcut is navigation only.
      await page.locator('#medico-tab-config').click();
      const group=page.locator('#cfg-section-resources'),link=page.locator('#cfg-resource-calendar-link'),calendar=page.locator('#cfg-section-calendar');
      await group.locator('summary').click();
      const rows=await group.locator('#cfg-resource-list').textContent();
      assert.match(rows,/Profesional QA/);assert.match(rows,/Consultorio QA/);
      assert.match(rows,/Los cambios de profesionales o espacios de atención no están disponibles desde aquí/);
      assert.doesNotMatch(rows,/\b(?:cloud|nube|pendiente|solo lectura)\b/i);
      assert.equal(await page.locator('#cfg-resource-local-editor').isVisible(),false);
      assert.equal(await link.isVisible(),true);
      await page.evaluate(()=>{window.__qaCalendarCalls=0;loadCalendarConnections=()=>{window.__qaCalendarCalls++}});
      await link.click();
      assert.equal(await calendar.evaluate(el=>el.open),true);
      assert.equal(await page.locator('#calendar-connection-list').textContent(),'');
      assert.equal(await page.evaluate(()=>window.__qaCalendarCalls),0);
      assert.match(await calendar.textContent(),/Disponible únicamente para cuentas autorizadas/);
      await page.screenshot({path:path.join(process.cwd(),'cithela-layout-resource-calendar-'+name+'.png'),fullPage:true});
      await page.evaluate(()=>setCithelaUiLanguage('en'));
      assert.equal((await link.textContent()).trim(),'View Google Calendar integration');
      await page.evaluate(()=>{setCithelaUiLanguage('es');const s=CithelaCloud.state();renderCalendarIntegration(true,{...s,membership:{role:'operator'}})});
      assert.equal(await link.isVisible(),false);
      assert.equal(await calendar.isVisible(),false);
      await page.evaluate(()=>renderCalendarIntegration(true,CithelaCloud.state()));
      assert.equal(await link.isVisible(),true);
      await page.locator('#medico-tab-agenda').click();
      console.log('PASS additional schedules and Calendar navigation '+name);
      await page.evaluate(()=>cloudOpenReprogram(window.__qaApptId));
      await page.waitForFunction(()=>cloudReprogSlots.includes('10:15'));
      await page.evaluate(async()=>{pickReprogSlot('10:15');await confirmReprogram()});
      await page.waitForSelector('#m-whatsapp.on');
      assert.equal(await page.locator('#wa-draft-kind').inputValue(),'rescheduled');
      const message=await page.locator('#wa-draft-text').inputValue();
      assert.match(message,/Tu turno fue reprogramado/);
      assert.match(message,/Horario anterior: .*14:30/);
      assert.match(message,/Nuevo horario: .*10:15/);
      assert.match(message,/pendiente de confirmación/);
      assert.doesNotMatch(message,/Recibimos tu solicitud/);
      await page.evaluate(()=>{closeCloudWhatsAppDraft();cloudOpenWhatsApp(window.__qaApptId)});
      assert.equal(await page.locator('#wa-draft-kind').inputValue(),'rescheduled');
      await page.evaluate(()=>{closeCloudWhatsAppDraft();cloudOpenWhatsApp(window.__qaApptId,'reminder')});
      assert.equal(await page.locator('#wa-draft-kind').inputValue(),'reminder');
      await page.evaluate(()=>closeCloudWhatsAppDraft());
      console.log('PASS automatic reschedule notice '+name);
     }
     await page.locator('#professional-open-personal').click();
     await page.waitForSelector('#screen-patient-cloud.active');
     if(mode==='dual'){
      await page.waitForFunction(()=>document.querySelector('#patient-cloud-list')?.textContent.includes('Consultorio personal QA'));
      assert.equal((await page.locator('#patient-cloud-list').textContent()).includes('Cliente privado QA'),false);
     }else{
      await page.waitForFunction(()=>document.querySelector('#patient-cloud-list')?.textContent.includes('Todavía no tenés turnos personales'));
     }
     assert.equal(await page.locator('#personal-return-professional').isVisible(),true);
     await page.evaluate(()=>setCithelaUiLanguage('en'));
     assert.equal(await page.locator('#personal-return-professional').textContent(),'Back to my schedule');
     await page.locator('#personal-return-professional').click();
     await page.waitForSelector('#screen-medico.active');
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
