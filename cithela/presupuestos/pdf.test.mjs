import {test} from "node:test";
import assert from "node:assert/strict";
import {quotePdf} from "./pdf.mjs";
const sample={professional:"Estudio de prueba",patient:"Paciente Ficticio (Álvarez)",reference:"P-DEMO-01",issued:"9/12/2026",validity:"7 días",items:[{name:"Corte y confección",quantity:1,unit:"$ 50.000,00",amount:"$ 50.000,00"}],subtotal:"$ 50.000,00",discount:"$ 10.000,00",total:"$ 40.000,00"};
test("PDF offsets, stream lengths and escaped Spanish text",()=>{
  const bytes=quotePdf(sample),s=new TextDecoder().decode(bytes);
  assert.match(s,/^%PDF-1\.4/);
  assert.match(s,/P-DEMO-01/);
  assert.ok(s.includes("Total estimado: $ 40.000,00"));
  assert.ok(s.includes(String.raw`Paciente Ficticio \(\301lvarez\)`));
  const xref=Number(s.match(/startxref\n(\d+)/)[1]);
  assert.equal(s.slice(xref,xref+4),"xref");
  const entries=s.slice(xref).split("\n").slice(3).filter(l=>/^\d{10} 00000 n $/.test(l));
  entries.forEach((entry,i)=>assert.ok(s.startsWith((i+1)+" 0 obj",Number(entry.slice(0,10)))));
  for(const m of s.matchAll(/\/Length (\d+) >>\nstream\n([\s\S]*?)endstream/g))assert.equal(m[2].length,Number(m[1]));
});
test("long quote paginates and keeps all items and totals",()=>{
  const items=Array.from({length:90},(_,i)=>({...sample.items[0],name:"Concepto "+i+" "+"x".repeat(100)}));
  const s=new TextDecoder().decode(quotePdf({...sample,items}));
  assert.ok(Number(s.match(/\/Type \/Pages \/Count (\d+)/)[1])>1);
  assert.ok(s.includes("Concepto 89"));
  assert.ok(s.includes("Total estimado: $ 40.000,00"));
});