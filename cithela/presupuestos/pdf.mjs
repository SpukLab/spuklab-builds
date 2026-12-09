// Local PDF 1.4 writer: standard fonts, ASCII serialization and WinAnsi text.
// No network requests, external scripts, patient-data logging or persistence.
const special={"€":128,"‚":130,"ƒ":131,"„":132,"…":133,"†":134,"‡":135,"ˆ":136,"‰":137,"Š":138,"‹":139,"Œ":140,"Ž":142,"‘":145,"’":146,"“":147,"”":148,"•":149,"–":150,"—":151,"˜":152,"™":153,"š":154,"›":155,"œ":156,"ž":158,"Ÿ":159};
function literal(value){
  return "("+Array.from(String(value).normalize("NFC"),ch=>{
    const code=ch.codePointAt(0);
    const byte=special[ch]??(code>=32&&code<=126||code>=160&&code<=255?code:ch==="−"?45:63);
    if(byte===40||byte===41||byte===92)return "\\"+String.fromCharCode(byte);
    return byte<127?String.fromCharCode(byte):"\\"+byte.toString(8).padStart(3,"0");
  }).join("")+")";
}
function wrap(value,max=73){
  return String(value).split(/\r?\n/).flatMap(line=>{
    const chars=Array.from(line.trim());
    if(!chars.length)return [""];
    const out=[];
    while(chars.length>max){
      let cut=chars.slice(0,max+1).lastIndexOf(" ");
      if(cut<1)cut=max;
      out.push(chars.splice(0,cut).join(""));
      while(chars[0]===" ")chars.shift();
    }
    if(chars.length)out.push(chars.join(""));
    return out;
  });
}
export function quotePdf({professional,patient,reference,issued,validity,items,subtotal,discount,total,coverage=""}){
  const pages=[];let commands=[],y=0;
  const draw=(value,x,yy,size=11,font="F1",color="0.14 0.22 0.20")=>{
    commands.push("BT /"+font+" "+size+" Tf "+color+" rg 1 0 0 1 "+x+" "+yy+" Tm "+literal(value)+" Tj ET");
  };
  function start(){
    commands=[];pages.push(commands);
    commands.push("0.14 0.40 0.37 rg 0 756 595 86 re f");
    draw("CITHELA",42,804,14,"F2","1 1 1");
    draw("Presupuesto estimado",42,773,24,"F2","1 1 1");
    y=727;
  }
  function text(value,{size=11,font="F1",gap=16,max=73}={}){
    for(const line of wrap(value,max)){
      if(y<72)start();
      draw(line,42,y,size,font);
      y-=gap;
    }
  }
  function rule(){
    if(y<90)start();
    commands.push("0.80 0.87 0.84 RG 42 "+y+" m 553 "+y+" l S");
    y-=20;
  }
  start();
  text(professional,{size:14,font:"F2",gap:22,max:53});
  text("Paciente: "+patient);
  text("Referencia: "+reference);
  text("Emisión: "+issued+"  |  Validez: "+validity);
  y-=8;rule();
  text("Conceptos",{font:"F2",size:14,gap:23,max:53});
  for(const item of items){
    text(item.name);
    text("  "+item.quantity+" × "+item.unit+"  |  "+item.amount);
    y-=6;
  }
  rule();text("Subtotal: "+subtotal);
  if(discount)text("Descuento: -"+discount);
  text("Total estimado: "+total,{font:"F2",size:16,gap:28,max:43});
  if(coverage){text(coverage);y-=10;}
  text("Sujeto a evaluación y confirmación profesional. No constituye factura ni comprobante de pago.",{size:10,gap:14,max:80});
  const objects=["<< /Type /Catalog /Pages 2 0 R >>","", "<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>","<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"];
  const kids=[];
  pages.forEach((cmd,i)=>{
    const pageId=objects.length+1,streamId=pageId+1;kids.push(pageId+" 0 R");
    const stream=cmd.join("\n")+"\nBT /F1 9 Tf 0.35 0.40 0.38 rg 1 0 0 1 42 40 Tm "+literal("Página "+(i+1)+" de "+pages.length)+" Tj ET\n";
    objects.push("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents "+streamId+" 0 R >>");
    objects.push("<< /Length "+stream.length+" >>\nstream\n"+stream+"endstream");
  });
  objects[1]="<< /Type /Pages /Count "+pages.length+" /Kids ["+kids.join(" ")+"] >>";
  let pdf="%PDF-1.4\n";const offsets=[0];
  objects.forEach((obj,i)=>{offsets.push(pdf.length);pdf+=(i+1)+" 0 obj\n"+obj+"\nendobj\n";});
  const xref=pdf.length;
  pdf+="xref\n0 "+offsets.length+"\n0000000000 65535 f \n"+offsets.slice(1).map(o=>String(o).padStart(10,"0")+" 00000 n \n").join("")+"trailer\n<< /Size "+offsets.length+" /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF\n";
  return new TextEncoder().encode(pdf);
}
