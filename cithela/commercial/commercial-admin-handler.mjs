// Commercial console server gate. Does not process a checkout or delete data.
// All actions are authorized by a verified server-side Supabase JWT and a single
// dedicated platform admin UUID secret. The browser cannot choose its role.
const ORIGIN='https://spuklab.github.io';
const HEADERS={
 'Access-Control-Allow-Origin':ORIGIN,
 'Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info',
 'Access-Control-Allow-Methods':'POST, OPTIONS',
 'Cache-Control':'no-store','Vary':'Origin'
};
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ACTIONS=new Set(['read','create_price','choose_price',
  'grant_free','extend_free','revoke_free','set_retention',
  'booking_read','booking_save','booking_timezone',
  'modules_read','modules_set','modules_toggle','partners_list','partners_invite','partners_revoke','partner_commissions_list','partner_commissions_record','partner_commissions_settle','partner_commissions_reverse']);
const send=(status,code,extra={})=>Response.json({ok:status===200,code,...extra},
  {status,headers:HEADERS});

export async function handleCithelaCommercialAdmin(request,settings) {
 if(request?.method==='OPTIONS')return new Response(null,{status:204,headers:HEADERS});
 if(request?.method!=='POST')return send(405,'method_not_allowed');
 if(request.headers.get('origin')!==ORIGIN)return send(403,'origin_denied');
 if(settings?.enabled!==true || !UUID.test(settings?.adminId||'') ||
    typeof settings?.resolveUser!=='function' ||
    typeof settings?.execute!=='function')
   return send(503,'console_not_enabled');

 const bearer=/^Bearer\s+([^\s]+)$/i.exec(request.headers.get('authorization')||'')?.[1];
 if(!bearer)return send(401,'unauthenticated');
 let user;
 try{user=await settings.resolveUser(bearer);}catch{return send(503,'auth_unavailable');}
 if(!user || !UUID.test(user.id||''))return send(401,'unauthenticated');
 if(user.emailConfirmed!==true || user.id.toLowerCase()!==settings.adminId.toLowerCase())
   return send(403,'not_platform_admin');

 const length=Number(request.headers.get('content-length')||0);
 if(length>3600)return send(413,'request_too_large');
 let input;
 try{
  const body=await request.text();
  if(body.length>3600)return send(413,'request_too_large');
  input=JSON.parse(body);
 }catch{return send(400,'invalid_body');}
 if(!input || typeof input!=='object' || Array.isArray(input) ||
    Object.keys(input).sort().join(',')!=='action,payload' ||
    !ACTIONS.has(input.action) ||
    !input.payload || typeof input.payload!=='object' || Array.isArray(input.payload))
   return send(400,'invalid_action');
 // Fail closed on unexpected fields. Every action has a tiny schema; no owner,
 // provider merchant, amount for charge, or production flags are client-controlled.
 const allowed={
  read:[],
  create_price:['label','amount_minor'],
  choose_price:['price_id'],
  grant_free:['tenant_id','reason','expires_at'],
  extend_free:['tenant_id','reason','days'],
  revoke_free:['tenant_id'],
  set_retention:['review_days','purge_review_days'],
  booking_read:['tenant_id'],
  booking_save:['tenant_id','slug','locale','enabled'],
  booking_timezone:['tenant_id','timezone'],
  partners_list:[],partners_invite:['name'],partners_revoke:['partner_id'],
  partner_commissions_list:[],
  partner_commissions_record:['tenant_id','amount_minor','billing_month','received_on','receipt_ref','confirmed'],
  partner_commissions_settle:['partner_id','expected_minor','ids','settlement_ref','confirmed'],
  partner_commissions_reverse:['id','reason'],
  modules_read:[],
  modules_toggle:['tenant_id','code','enabled','dental_enabled','expected_version'],
  modules_set:['tenant_id','code','state','expires_at','quoted_minor',
    'quoted_currency','note','expected_version']
 };
 if(Object.keys(input.payload).some(k=>!allowed[input.action].includes(k)))
    return send(400,'unexpected_field');
 if(input.action==='partners_invite'&&(typeof input.payload.name!=='string'||!input.payload.name.trim()||input.payload.name.trim().length>120))return send(400,'invalid_name');
 if(input.action==='partners_revoke'&&!UUID.test(input.payload.partner_id||''))return send(400,'invalid_partner');
 const p=input.payload;
 if(input.action==='modules_toggle'&&(!UUID.test(p.tenant_id||'')||!['salud','presupuestos'].includes(p.code)||typeof p.enabled!=='boolean'||typeof p.dental_enabled!=='boolean'||(p.dental_enabled&&(p.code!=='presupuestos'||!p.enabled))||!Number.isSafeInteger(p.expected_version)||p.expected_version<0||p.expected_version>99999999999))return send(400,'invalid_payload');
 const date=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v);
 const positive=v=>Number.isSafeInteger(v)&&v>0;
 if(input.action==='partner_commissions_record'&&(!UUID.test(p.tenant_id||'')||!positive(p.amount_minor)||!date(p.billing_month)||!date(p.received_on)||typeof p.receipt_ref!=='string'||!p.receipt_ref.trim()||p.confirmed!==true))return send(400,'invalid_receipt');
 if(input.action==='partner_commissions_settle'&&(!UUID.test(p.partner_id||'')||!positive(p.expected_minor)||!Array.isArray(p.ids)||p.ids.length<1||p.ids.length>80||new Set(p.ids).size!==p.ids.length||!p.ids.every(id=>typeof id==='string'&&UUID.test(id))||typeof p.settlement_ref!=='string'||p.settlement_ref.trim().length<3||p.confirmed!==true))return send(400,'invalid_settlement');
 if(input.action==='partner_commissions_reverse'&&(!UUID.test(p.id||'')||typeof p.reason!=='string'||p.reason.trim().length<3))return send(400,'invalid_reversal');
 try{
   const response=await settings.execute(user.id,input.action,input.payload);
   if(!response || typeof response.code!=='string' || typeof response.ok!=='boolean')
     return send(503,'invalid_server_response');
   // Return only the server's own constrained command result. Values in
   // business names are never interpreted as HTML by the client.
   return Response.json(response,{status:response.ok?200:400,headers:HEADERS});
 }catch{return send(503,'server_unavailable');}
}
