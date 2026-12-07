-- Synthetic tests against actual quote RPC, not production.
\set ON_ERROR_STOP on
begin;
insert into public.cithela_tenants(id) values ('00000000-0000-4000-8000-000000000001'),('00000000-0000-4000-8000-000000000002');
insert into auth.users values ('00000000-0000-4000-8000-000000000011'),('00000000-0000-4000-8000-000000000012'),('00000000-0000-4000-8000-000000000013'),('00000000-0000-4000-8000-000000000014');
insert into public.cithela_tenant_memberships values ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000011','owner'),('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000012','operator'),('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000013','viewer'),('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000014','owner');
insert into public.cithela_people values ('00000000-0000-4000-8000-000000000021','00000000-0000-4000-8000-000000000001','Synthetic A'),('00000000-0000-4000-8000-000000000022','00000000-0000-4000-8000-000000000002','Synthetic B');
insert into cithela_private.cithela_package_catalog values ('presupuestos',false);
insert into cithela_private.cithela_tenant_package_access values ('00000000-0000-4000-8000-000000000001','presupuestos','pilot',now()+interval '1 day');
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000011',true);
do $$ begin
 if has_table_privilege('authenticated','public.cithela_quotes','SELECT') or has_function_privilege('anon','public.cithela_quote_command(uuid,text,text,jsonb)','EXECUTE') then raise exception 'privilege leak';end if;
 if public.cithela_quote_command('00000000-0000-4000-8000-000000000001','default-01','settings.get','{}')->>'code' is distinct from 'feature_disabled' then raise exception 'default enabled';end if;
end $$;
reset role;
insert into cithela_private.cithela_quote_enablements(tenant_id,enabled,enabled_at,dental_enabled) values ('00000000-0000-4000-8000-000000000001',true,now(),true);
set local role authenticated;
do $$ begin
 if public.cithela_quote_command('00000000-0000-4000-8000-000000000001','catalog-off','settings.get','{}')->>'code' is distinct from 'feature_disabled' then raise exception 'catalog bypass';end if;
end $$;
reset role;
update cithela_private.cithela_package_catalog set available=true;
set local role authenticated;
do $$
declare t uuid:='00000000-0000-4000-8000-000000000001';t2 uuid:='00000000-0000-4000-8000-000000000002';
 owner_id uuid:='00000000-0000-4000-8000-000000000011';op uuid:='00000000-0000-4000-8000-000000000012';
 p jsonb;v jsonb;q jsonb; sent jsonb; cat jsonb;
begin
 v:=public.cithela_quote_command(t,'settings-01','settings.get','{}');if v->>'dental_enabled' is distinct from 'true' then raise exception 'settings %',v;end if;
 v:=public.cithela_quote_command(t2,'cross-tenant','settings.get','{}');if v->>'code' is distinct from 'forbidden' then raise exception 'cross tenant %',v;end if;
 cat:=public.cithela_quote_command(t,'catalog-01','catalog.upsert','{"name":"Synthetic fee","unit_minor":150000}');if cat->>'ok' is distinct from 'true' then raise exception 'catalog %',cat;end if;
 perform set_config('request.jwt.claim.sub',op::text,true);
 v:=public.cithela_quote_command(t,'operator-cat','catalog.upsert','{"name":"Forbidden","unit_minor":1}');if v->>'code' is distinct from 'forbidden' then raise exception 'operator writes catalog';end if;
 p:='{"person_id":"00000000-0000-4000-8000-000000000021","items":[{"name":"Synthetic fee","quantity":2,"unit_minor":150000}],"discount_minor":5000,"validity_days":7,"dental_coverage":{"kind":"obra_social","provider":"Synthetic","plan":"","status":"autorizada","covered_minor":100000}}';
 v:=public.cithela_quote_command(t,'invalid-null','quote.save',p-'discount_minor');if v->>'code' is distinct from 'invalid_payload' then raise exception 'missing discount %',v;end if;
 v:=public.cithela_quote_command(t,'invalid-validity','quote.save',jsonb_set(p,'{validity_days}','null'));if v->>'code' is distinct from 'invalid_payload' then raise exception 'null validity %',v;end if;
 v:=public.cithela_quote_command(t,'cross-person','quote.save',jsonb_set(p,'{person_id}','"00000000-0000-4000-8000-000000000022"'));if v->>'code' is distinct from 'person_not_found' then raise exception 'cross person %',v;end if;
 v:=public.cithela_quote_command(t,'coverage-limit','quote.save',jsonb_set(p,'{dental_coverage,covered_minor}','999999'));if v->>'code' is distinct from 'invalid_dental_coverage' then raise exception 'coverage exceeds total %',v;end if;
 q:=public.cithela_quote_command(t,'save-quote-01','quote.save',p);if q->>'total_minor' is distinct from '295000' then raise exception 'total %',q;end if;
 v:=public.cithela_quote_command(t,'save-quote-01','quote.save',p);if v->>'code' is distinct from 'replayed' or v->>'id' is distinct from q->>'id' then raise exception 'retry %',v;end if;
 v:=public.cithela_quote_command(t,'save-quote-01','quote.save',jsonb_set(p,'{discount_minor}','0'));if v->>'code' is distinct from 'idempotency_conflict' then raise exception 'retry changed %',v;end if;
 v:=public.cithela_quote_command(t,'list-quote-01','quote.list','{}');if jsonb_array_length(v->'quotes')<>1 or v->'quotes'->0->'dental_coverage'->>'covered_minor' is distinct from '100000' then raise exception 'persisted coverage %',v;end if;
 sent:=public.cithela_quote_command(t,'send-quote-01','quote.status',jsonb_build_object('id',q->>'id','status','enviado','expected_updated_at',q->>'updated_at'));if sent->>'status' is distinct from 'enviado' then raise exception 'send %',sent;end if;
 v:=public.cithela_quote_command(t,'edit-sent-01','quote.save',p||jsonb_build_object('id',q->>'id','expected_updated_at',sent->>'updated_at'));if v->>'code' is distinct from 'quote_immutable' then raise exception 'mutable sent %',v;end if;
 perform set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000013',true);
 v:=public.cithela_quote_command(t,'viewer-list','quote.list','{}');if v->>'code' is distinct from 'forbidden' then raise exception 'viewer reads %',v;end if;
 raise notice 'PASS quote calculation, coverage, permissions, tenant isolation, idempotency and immutable sent quote';
end $$;
reset role;
update cithela_private.cithela_tenant_package_access set expires_at=now()-interval '1 day';
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-4000-8000-000000000011',true);
do $$ begin
 if public.cithela_quote_command('00000000-0000-4000-8000-000000000001','expired-01','settings.get','{}')->>'code' is distinct from 'feature_disabled' then raise exception 'expired grant accepted';end if;
end $$;
rollback;
