import {commercialOffer} from './commercial-selfservice-offer.mjs';
const failure=code=>({ok:false,code,checkout_enabled:false});
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
// Adapter for a caller-scoped, read-only RPC. No service-role credentials,
// payment calls, writes, or client-supplied price/terms/owner.
export async function previewCommercialOffer({tenantId,jwt,resolveUser,loadSnapshot,enabled=false,termsVersion}={}){
 if(!uuid.test(tenantId||'')||typeof jwt!=='string'||!jwt.trim()||typeof resolveUser!=='function'||typeof loadSnapshot!=='function')return failure('invalid_request');
 try{
  const user=await resolveUser(jwt);
  if(!user?.id||!user.email_confirmed_at)return failure('verified_owner_required');
  const snapshot=await loadSnapshot(jwt,tenantId);
  if(snapshot?.ok!==true)return failure(['forbidden','verified_owner_required'].includes(snapshot?.code)?snapshot.code:'snapshot_unavailable');
  if(snapshot.actor?.id!==user.id||snapshot.tenant?.id!==tenantId)return failure('forbidden');
  return commercialOffer({...snapshot,actor:{id:user.id,emailVerified:true},enabled,termsVersion});
 }catch{return failure('snapshot_unavailable')}
}
