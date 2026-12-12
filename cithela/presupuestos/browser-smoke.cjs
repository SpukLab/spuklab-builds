// CITHELA Presupuestos: navegador real, backend completamente simulado.
// No consulta a Supabase, no crea pacientes, no envía WhatsApp.
const fs=require("node:fs");
const path=require("node:path");
const http=require("node:http");
const assert=require("node:assert/strict");
const {chromium,webkit}=require("playwright");
const browserEngine=process.env.CITHELA_BROWSER_ENGINE==="webkit"?"webkit":"chromium";

const base=path.resolve(__dirname,"..");
const mime={".html":"text/html; charset=utf-8",".mjs":"text/javascript; charset=utf-8",
".js":"text/javascript; charset=utf-8",".png":"image/png",".svg":"image/svg+xml",
".css":"text/css; charset=utf-8"};
function server(){
  return http.createServer((req,res)=>{
    const url=new URL(req.url,"http://127.0.0.1");
    const target=path.resolve(base,"."+decodeURIComponent(url.pathname));
    if(!target.startsWith(base+path.sep)){res.writeHead(403);res.end();return;}
    fs.readFile(target,(err,buffer)=>{
      if(err){res.writeHead(404);res.end("Not found");return;}
      res.writeHead(200,{"Content-Type":mime[path.extname(target)]||"application/octet-stream"});
      res.end(buffer);
    });
  });
}
async function installMock(page,dentalEnabled=false){
  await page.addInitScript(dentalEnabled=>{
    const tenant="a1000000-0000-4000-8000-000000000001";
    const patients=[{id:"b1000000-0000-4000-8000-000000000001",tenant_id:tenant,display_name:"Paciente Ficticio A"},
                    {id:"b2000000-0000-4000-8000-000000000002",tenant_id:tenant,display_name:"Paciente Ficticio B"}];
    const catalog=[{id:"cat-demo-1",service_id:null,name:"Limpieza de ejemplo",unit_minor:3500000,currency:"ARS",active:true,updated_at:"2026-11-15T12:00:00Z"}];
    const saved=[];
    window.__quoteQAFailNextList=false;
    window.__quoteQASavedCount=()=>saved.length;
    let versions=0;
    const now=()=>new Date(Date.UTC(2026,10,15,12,0,versions++)).toISOString();
    class Query{
      constructor(table){this.table=table;this.conditions=[];this.onlyOne=false;this.cap=Infinity;}
      select(){return this;}
      eq(field,value){this.conditions.push([field,value]);return this;}
      order(){return this;}
      limit(n){this.cap=n;return this;}
      single(){this.onlyOne=true;return this;}
      then(resolve,reject){
        const rows={cithela_tenant_memberships:[{tenant_id:tenant,role:"owner",created_at:"2026-11-15T00:00:00Z"}],
          cithela_tenants:[{id:tenant,display_name:"Consultorio Ficticio",status:"active"}],
          cithela_people:patients,
          cithela_services:[{id:"service-demo-1",tenant_id:tenant,name:"Limpieza de ejemplo",active:true}]
        }[this.table]||[];
        const results=rows.filter(row=>this.conditions.every(([field,value])=>row[field]===value)).slice(0,this.cap);
        return Promise.resolve({data:this.onlyOne?(results[0]||null):results,error:null}).then(resolve,reject);
      }
    }
    const api={
      auth:{
        getSession:async()=>({data:{session:{user:{id:"staff-demo"}}},error:null}),
        onAuthStateChange:callback=>{
          window.__quoteQAEmitAuth=callback;
          return {data:{subscription:{unsubscribe(){}}}};
        }
      },
      from:table=>new Query(table),
      rpc:async(name,{p_tenant_id,p_command,p_payload})=>{
        if(name!=="cithela_quote_command"||p_tenant_id!==tenant)return {data:{ok:false,code:"forbidden"},error:null};
        switch(p_command){
          case "settings.get":return {data:{ok:true,dental_enabled:dentalEnabled},error:null};
          case "catalog.list":return {data:{ok:true,catalog},error:null};
          case "quote.list":
            if(window.__quoteQAFailNextList){
              window.__quoteQAFailNextList=false;
              return {data:null,error:{message:"Simulated loss of quote history connection"}};
            }
            return {data:{ok:true,quotes:saved
              .filter(x=>!p_payload.person_id||x.person_id===p_payload.person_id)
              .slice().reverse()},error:null};
          case "quote.save":{
            const subtotal=p_payload.items.reduce((sum,x)=>sum+x.unit_minor*x.quantity,0);
            const total=subtotal-p_payload.discount_minor;
            let quote=p_payload.id?saved.find(x=>x.id===p_payload.id):null;
            if(!quote){
              const sequence=saved.length+1;
              quote={
                id:"c1000000-0000-4000-8000-"+String(sequence).padStart(12,"0"),
                reference:"P-DEMO-"+String(sequence).padStart(4,"0"),
                created_at:now(),status:"borrador"
              };
              saved.push(quote);
            }
            Object.assign(quote,{person_id:p_payload.person_id,items:p_payload.items.map(x=>({...x,total_minor:x.unit_minor*x.quantity})),
              subtotal_minor:subtotal,discount_minor:p_payload.discount_minor,total_minor:total,
              validity_days:p_payload.validity_days,updated_at:now(),currency:"ARS"});
            return {data:{ok:true,code:"saved",id:quote.id,reference:quote.reference,
                status:quote.status,updated_at:quote.updated_at,total_minor:total},error:null};
          }
          case "quote.status":{
            const quote=saved.find(q=>q.id===p_payload.id);
            if(!quote)return {data:{ok:false,code:"not_found"},error:null};
            quote.status=p_payload.status;quote.updated_at=now();
            return {data:{ok:true,code:"status_updated",id:quote.id,status:quote.status,updated_at:quote.updated_at},error:null};
          }
          case "catalog.upsert":{
            const item={id:"cat-demo-2",name:p_payload.name,unit_minor:p_payload.unit_minor,
              currency:"ARS",active:true,updated_at:now()};
            catalog.push(item);
            return {data:{ok:true,catalog_item:item},error:null};
          }
          default:return {data:{ok:false,code:"unsupported_command"},error:null};
        }
      }
    };
    window.supabase={createClient:()=>api};
  },dentalEnabled);
}
async function main(){
  const httpServer=server();
  await new Promise(resolve=>httpServer.listen(0,"127.0.0.1",resolve));
  const origin="http://127.0.0.1:"+httpServer.address().port;
  const browser=await (browserEngine==="webkit"?webkit:chromium).launch({headless:true});
  try{
    for(const width of [320,390,768,1280]){
      const page=await browser.newPage({viewport:{width,height:900}});
      const errors=[];
      page.on("pageerror",error=>errors.push(error.message));
      await page.route("**/*",route=>{
        if(route.request().url().startsWith(origin)||route.request().url().startsWith("blob:"+origin+"/"))return route.continue();
        return route.abort();
      });
      const dentalEnabled=width!==1280;
      await installMock(page,dentalEnabled);
      await page.goto(origin+"/presupuestos/cloud.html#tenant=a1000000-0000-4000-8000-000000000001&person=b1000000-0000-4000-8000-000000000001",
        {waitUntil:"domcontentloaded"});
      await page.locator("#workspace:visible").waitFor({timeout:15000}).catch(async error=>{ console.log("Quote bootstrap:",await page.locator("#bootstrap-message").textContent(),errors); throw error; });
      await page.waitForFunction(()=>
        document.getElementById("patient")?.value==="b1000000-0000-4000-8000-000000000001",
        null,{timeout:7000}).catch(async error=>{
          console.log("QA patient preselection diagnostics",await page.evaluate(()=>({
            hash:location.hash,
            selected:document.getElementById("patient")?.value,
            options:[...document.querySelectorAll("#patient option")].map(x=>({value:x.value,label:x.textContent})),
            startup:document.getElementById("bootstrap-message")?.textContent,
            feedback:document.getElementById("feedback")?.textContent
          })));
          throw error;
        });
      assert.equal(await page.locator("#patient").inputValue(),"b1000000-0000-4000-8000-000000000001");
      const tabs=await page.locator(".quote-nav").evaluate(nav=>{
        const bounds=nav.getBoundingClientRect();
        return [...nav.querySelectorAll(".quote-tab:not([hidden])")].map(button=>{
          const rect=button.getBoundingClientRect(),label=button.querySelector("span");
          const text=label.getBoundingClientRect();
          return {label:button.textContent,buttonWidth:rect.width,textWidth:text.width,navWidth:bounds.width,
            fits:rect.width>0&&text.width>0&&rect.left>=bounds.left-1&&rect.right<=bounds.right+1&&text.left>=rect.left-1&&text.right<=rect.right+1&&label.scrollWidth<=label.clientWidth+1};
        });
      });
      assert.equal(tabs.length,dentalEnabled?5:4);
      assert.equal(tabs.some(t=>t.label==="Coberturas"),dentalEnabled);
      assert.deepEqual(tabs.map(t=>t.label),dentalEnabled?["Presupuesto","Catálogo","Coberturas","Resumen","Historial"]:["Presupuesto","Catálogo","Resumen","Historial"]);
      assert.ok(tabs.every(t=>t.fits),"Clipped tabs at "+width+": "+JSON.stringify(tabs));
      const topPositions=await page.evaluate(()=>{
        window.scrollTo(0,0);
        const nav=document.querySelector(".quote-nav");
        const before=nav.getBoundingClientRect().top;
        document.querySelector(".quote-tab[data-view=history]").click();
        const after=nav.getBoundingClientRect().top;
        document.querySelector(".quote-tab[data-view=editor]").click();
        return {before,after};
      });
      assert.ok(Math.abs(topPositions.before-topPositions.after)<=2,"Unnecessary navigation jump");
      const pinned=await page.evaluate(()=>{
        const nav=document.querySelector(".quote-nav"),anchor=document.getElementById("quote-nav-anchor");
        window.scrollTo(0,anchor.getBoundingClientRect().top+window.scrollY+60);
        const before=nav.getBoundingClientRect().top;
        document.querySelector(".quote-tab[data-view=history]").click();
        const after=nav.getBoundingClientRect().top;
        document.querySelector(".quote-tab[data-view=editor]").click();
        return {before,after};
      });
      assert.ok(Math.abs(pinned.before-pinned.after)<=2,"Pinned navigation moved: "+JSON.stringify(pinned));
      if(width===390){
        await page.goto(origin+"/presupuestos/cloud.html#tenant=a1000000-0000-4000-8000-000000000001&view=catalog",{waitUntil:"domcontentloaded"});
        await page.reload({waitUntil:"domcontentloaded"});
        await page.locator("#quote-catalog:visible").waitFor();
        assert.equal(await page.locator("#save-cat").isVisible(),true);
        await page.goto(origin+"/presupuestos/cloud.html#tenant=a1000000-0000-4000-8000-000000000001&person=b1000000-0000-4000-8000-000000000001",{waitUntil:"domcontentloaded"});
        await page.reload({waitUntil:"domcontentloaded"});
        await page.locator("#workspace:visible").waitFor();
        await page.waitForFunction(()=>document.getElementById("patient")?.value==="b1000000-0000-4000-8000-000000000001");
        assert.equal(await page.locator("#quote-catalog").isVisible(),false);
        await page.locator("#catalog-tab").click();
        assert.equal(await page.locator("#catalog-admin").evaluate(el=>el.open),true);
        assert.equal(await page.locator("#save-cat").isVisible(),true);
        await page.locator("#catalog-admin summary").click();
        assert.equal(await page.locator("#catalog-admin").evaluate(el=>el.open),false);
        await page.locator(".quote-tab[data-view=editor]").click();
      }
      await page.locator("#catalog-select").selectOption("cat-demo-1");
      assert.ok(await page.locator("#line-name").evaluate(el=>parseFloat(getComputedStyle(el).fontSize))>=16,"iOS input font size");
      await page.locator("#line-quantity").fill("2");
      await page.locator("#add-line").click();
      await page.locator(".quote-tab[data-view=summary]").click();
      await page.locator(".quote-tab[data-view=editor]").click();
      assert.equal(await page.locator("#lines .item").count(),1);
      await page.locator(".quote-tab[data-view=summary]").click();
      await page.locator("#discount-mode").selectOption("percent");
      await page.locator("#discount").fill("10");
      assert.match(await page.locator("#total").innerText(),/63\.000/);
      await page.locator("#discount").fill("101");
      assert.match(await page.locator("#subtotal").innerText(),/70\.000/);
      assert.equal(await page.locator("#save-quote").isDisabled(),true);
      await page.locator("#discount").fill("");
      assert.match(await page.locator("#total").innerText(),/70\.000/);
      await page.locator("#discount-mode").selectOption("amount");
      await page.locator("#discount").fill("500");
      assert.match(await page.locator("#total").innerText(),/69\.500/);
      await page.locator("#save-quote").click();
      await page.waitForFunction(()=>document.getElementById("reference").textContent==="P-DEMO-0001");
      assert.equal(await page.locator("#print-quote").isEnabled(),true);
      assert.equal(await page.locator("#reference").evaluate(el=>el.tagName),"SMALL");
      assert.match(await page.locator("#summary-title").textContent(),/Paciente Ficticio A · Limpieza de ejemplo/);
      await page.locator("#print-quote").click();
      await page.locator("#pdf-dialog[open]").waitFor();
      const pdf=await page.locator("#pdf-open").evaluate(async a=>{
        const response=await fetch(a.href);
        return {type:response.headers.get("Content-Type"),text:await response.text()};
      });
      assert.match(pdf.type,/application\/pdf/);
      assert.match(pdf.text,/^%PDF-1\.4/);
      assert.match(pdf.text,/P-DEMO-0001/);
      assert.match(pdf.text,/69\.500/);
      assert.match(pdf.text,/%%EOF/);
      await page.locator("#close-pdf").click();
      assert.equal(await page.locator("#pdf-open").getAttribute("href"),null);
      await page.locator("#prepare-share").click();
      await page.locator("#share-dialog[open]").waitFor();
      assert.match(await page.locator("#share-text").inputValue(),/Paciente Ficticio A/);
      await page.locator("#close-share").click();
      page.once("dialog",dialog=>dialog.accept());
      await page.locator("#mark-sent").click();
      await page.waitForFunction(()=>document.getElementById("quote-status").textContent==="Enviado");
      assert.equal(await page.locator("#add-line").isDisabled(),true);
      assert.equal(await page.locator("#save-quote").isDisabled(),true);
      assert.equal(await page.locator("#save-quote").innerText(),"Presupuesto enviado");
      assert.equal(await page.locator("#mark-rejected").innerText(),"No aceptado");
      if(width===390){
        // The RPC succeeds but the following list refresh fails: never create
        // a second quote when the professional repeats the action.
        await page.locator("#new-quote").click();
        await page.locator("#catalog-select").selectOption("cat-demo-1");
        await page.locator("#add-line").click();
        await page.locator(".quote-tab[data-view=summary]").click();
        await page.evaluate(()=>{window.__quoteQAFailNextList=true;});
        await page.locator("#save-quote").click();
        await page.waitForFunction(()=>
          document.getElementById("reference").textContent==="P-DEMO-0002");
        assert.equal(await page.locator("#print-quote").isEnabled(),true);
        assert.equal(await page.evaluate(()=>window.__quoteQASavedCount()),2);
        assert.match(await page.locator("#feedback").innerText(),/guardado/);
        assert.match(await page.locator("#feedback").innerText(),/historial/);
        // Navigating away from an unsaved draft requires confirmation.
        await page.locator("#new-quote").click();
        await page.locator("#catalog-select").selectOption("cat-demo-1");
        await page.locator("#add-line").click();
        page.once("dialog",dialog=>dialog.dismiss());
        await page.locator("#new-quote").click();
        assert.equal(await page.locator("#lines .item").count(),1);
        page.once("dialog",dialog=>dialog.accept());
        await page.locator("#new-quote").click();
        assert.equal(await page.locator("#lines .item").count(),0);
        await page.locator(".quote-tab[data-view=history]").click();
        const firstPdf=page.locator("#quote-list [data-pdf='c1000000-0000-4000-8000-000000000001']");
        assert.equal(await firstPdf.isVisible(),true);
        await firstPdf.click();
        await page.locator("#pdf-dialog[open]").waitFor();
        const reopened=await page.locator("#pdf-open").evaluate(async a=>(await fetch(a.href)).text());
        assert.match(reopened,/P-DEMO-0001/);
        assert.match(reopened,/69\.500/);
        assert.match(await page.locator("#pdf-download").getAttribute("download"),/Paciente-Ficticio-A-Limpieza-de-ejemplo/);
        await page.locator("#close-pdf").click();
        assert.equal(await page.locator("#reference").textContent(),"");
        await page.locator("#quote-list [data-quote='c1000000-0000-4000-8000-000000000001']").click();
        assert.equal(await page.locator("#quote-status").innerText(),"Enviado");
        await page.locator("#duplicate-quote").click();
        assert.equal(await page.locator("#reference").textContent(),"");
        assert.equal(await page.locator("#quote-status").innerText(),"Borrador nuevo");
        assert.equal(await page.locator("#lines .item").count(),1);
        assert.equal(await page.evaluate(()=>window.__quoteQASavedCount()),2);
        console.log("PASS history outage, unsaved draft guard and duplicate without overwriting sent quote");
      }
      const viewport=await page.evaluate(()=>({
        viewport:window.innerWidth,scrollWidth:document.documentElement.scrollWidth
      }));
      assert.ok(viewport.scrollWidth<=width+2,
        "Horizontal overflow at "+width+": "+JSON.stringify(viewport));
      assert.deepEqual(errors,[], "Runtime errors at "+width);
      await page.screenshot({path:path.join(process.cwd(),"cithela-quotes-layout-"+browserEngine+"-"+width+".png"),fullPage:true});
      if(width===1280){
        await page.evaluate(()=>window.__quoteQAEmitAuth("SIGNED_IN",{user:{id:"another-professional"}}));
        assert.equal(await page.locator("#workspace").isVisible(),false);
        assert.match(await page.locator("#bootstrap-message").innerText(),/Cambió la cuenta/);
        assert.equal(await page.locator("#quote-list").innerText(),"");
        console.log("PASS account switch clears quote and patient data");
      }
      console.log("PASS quote create/save/WhatsApp/status & layout "+width+"px");
      await page.close();
    }
  }finally{
    await browser.close();
    await new Promise(resolve=>httpServer.close(resolve));
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
