-- Candidato de habilitación individual; no cambia datos durante la migración.
-- Requiere tablas de paquetes y Presupuestos instaladas, conserva ACL existentes.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE OR REPLACE FUNCTION public.cithela_package_admin_command(p_actor uuid, p_action text, p_payload jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_tenant uuid; v_code text; v_state text; v_version bigint;
  v_expiry timestamptz; v_money bigint; v_currency text; v_note text;
  v_record cithela_private.cithela_tenant_package_access%rowtype;
  v_catalog jsonb; v_grants jsonb; v_accounts jsonb;
  v_ready boolean;
  v_switch boolean; v_dental boolean; v_prior cithela_private.cithela_tenant_package_access%rowtype;
begin
  -- Solo invocable por el servidor de administración con service_role.
  -- El Edge gateway confirma identidad y coincidencia exacta de UUID.
  if p_actor is null or not exists(
      select 1 from auth.users u where u.id=p_actor and u.email_confirmed_at is not null
     ) then return jsonb_build_object('ok',false,'code','admin_not_verified'); end if;
  if p_payload is null or jsonb_typeof(p_payload)<>'object'
      or length(p_payload::text)>2200 then
    return jsonb_build_object('ok',false,'code','invalid_payload');
  end if;

  if p_action='modules_read' then
    if p_payload<>'{}'::jsonb then return jsonb_build_object('ok',false,'code','invalid_payload');end if;
    select coalesce(jsonb_agg(jsonb_build_object(
      'code',c.code,'label',c.label,'summary',c.summary,
      'available',c.available,'price_ars_minor',c.price_ars_minor,
      'price_usd_minor',c.price_usd_minor,
      'price_published',c.price_published
    ) order by c.code),'[]'::jsonb) into v_catalog
    from cithela_private.cithela_package_catalog c;
    select coalesce(jsonb_agg(jsonb_build_object(
      'tenant_id',g.tenant_id,'code',g.code,'state',g.state,
      'expires_at',g.expires_at,'quoted_minor',g.quoted_minor,
      'quoted_currency',g.quoted_currency,'note',g.note,
      'version',g.version,'updated_at',g.updated_at
    ) order by g.tenant_id,g.code),'[]'::jsonb) into v_grants
    from cithela_private.cithela_tenant_package_access g;
    -- Servidor determina fecha efectiva, sin borrar cuentas tras vencimiento.
    select coalesce(jsonb_agg(jsonb_build_object(
      'tenant_id',t.id,'name',t.display_name,'status',e.status,
      'can_book',coalesce((snap.info->>'can_book')::boolean,false),
      'expires_at',case snap.info->>'status'
         when 'complimentary' then snap.info->>'complimentary_until'
         when 'trialing' then snap.info->>'trial_ends_at'
         when 'active' then snap.info->>'current_period_end'
         else null end,
      'access_status',snap.info->>'status',
      'quote_technical_enabled',coalesce(q.enabled,false),
      'quote_dental_enabled',coalesce(q.dental_enabled,false)
    ) order by t.created_at),'[]'::jsonb) into v_accounts
    from public.cithela_tenants t
    join cithela_private.cithela_commercial_entitlements e on e.tenant_id=t.id
    left join cithela_private.cithela_quote_enablements q on q.tenant_id=t.id
    cross join lateral (select cithela_private.commercial_entitlement_snapshot(t.id) as info) snap;
    return jsonb_build_object('ok',true,'code','modules_snapshot',
      'catalog',v_catalog,'grants',v_grants,'accounts',v_accounts,
      'automatic_deletion',false,'whatsapp_automatic',false,'module_switch',true);
  end if;

  -- Switch por establecimiento. No extiende la cuenta ni crea una contratación.
  if p_action='modules_toggle' then
    if (select array_agg(k order by k) from jsonb_object_keys(p_payload) k)
       is distinct from array['code','dental_enabled','enabled','expected_version','tenant_id']::text[]
       or coalesce(p_payload->>'tenant_id','') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
       or jsonb_typeof(p_payload->'code') is distinct from 'string'
       or jsonb_typeof(p_payload->'enabled') is distinct from 'boolean'
       or jsonb_typeof(p_payload->'dental_enabled') is distinct from 'boolean'
       or jsonb_typeof(p_payload->'expected_version') is distinct from 'number'
       or coalesce(p_payload->>'expected_version','') !~ '^(0|[1-9][0-9]{0,10})$' then
      return jsonb_build_object('ok',false,'code','invalid_payload');
    end if;
    v_tenant:=(p_payload->>'tenant_id')::uuid;
    v_code:=p_payload->>'code';
    v_switch:=(p_payload->>'enabled')::boolean;
    v_dental:=(p_payload->>'dental_enabled')::boolean;
    v_version:=(p_payload->>'expected_version')::bigint;
    if v_code not in ('salud','presupuestos') or
       (v_dental and (v_code<>'presupuestos' or not v_switch)) or
       not exists(select 1 from public.cithela_tenants t where t.id=v_tenant and t.status='active') then
      return jsonb_build_object('ok',false,'code','invalid_tenant_or_module');
    end if;
    select c.available into v_ready from cithela_private.cithela_package_catalog c where c.code=v_code for share;
    if not found then return jsonb_build_object('ok',false,'code','unknown_module');end if;
    if v_switch and v_ready is distinct from true then
      return jsonb_build_object('ok',false,'code','module_not_ready');
    end if;
    if v_switch and not coalesce((cithela_private.commercial_entitlement_snapshot(v_tenant)->>'can_book')::boolean,false) then
      return jsonb_build_object('ok',false,'code','account_access_required');
    end if;
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_tenant::text||'|'||v_code));
    select * into v_prior from cithela_private.cithela_tenant_package_access g
      where g.tenant_id=v_tenant and g.code=v_code for update;
    if found then
      if v_prior.version<>v_version then return jsonb_build_object('ok',false,'code','stale_write');end if;
      v_state:=case when not v_switch then 'disabled' when v_prior.state='active' then 'active' else 'pilot' end;
      update cithela_private.cithela_tenant_package_access
       set state=v_state,expires_at=null,updated_by=p_actor,version=version+1,updated_at=statement_timestamp()
       where tenant_id=v_tenant and code=v_code returning * into v_record;
    else
      if v_version<>0 then return jsonb_build_object('ok',false,'code','stale_write');end if;
      v_state:=case when v_switch then 'pilot' else 'disabled' end;
      insert into cithela_private.cithela_tenant_package_access(tenant_id,code,state,expires_at,updated_by)
        values(v_tenant,v_code,v_state,null,p_actor) returning * into v_record;
    end if;
    -- Presupuestos: ambos controles cambian en la misma transacción, dental opt-in.
    if v_code='presupuestos' then
      insert into cithela_private.cithela_quote_enablements as q(tenant_id,enabled,dental_enabled,enabled_at,updated_at)
        values(v_tenant,v_switch,v_dental,case when v_switch then statement_timestamp() else null end,statement_timestamp())
      on conflict(tenant_id) do update set enabled=excluded.enabled,dental_enabled=excluded.dental_enabled,
        enabled_at=case when excluded.enabled and not q.enabled then excluded.enabled_at else q.enabled_at end,
        updated_at=excluded.updated_at;
    end if;
    insert into cithela_private.cithela_package_admin_audit(actor_id,tenant_id,code,state,details)
      values(p_actor,v_tenant,v_code,v_state,jsonb_build_object(
        'source','admin_switch','version',v_record.version,'previous_state',v_prior.state,
        'previous_expires_at',v_prior.expires_at,'enabled',v_switch,'dental_enabled',v_dental,
        'inherits_commercial_access',true));
    return jsonb_build_object('ok',true,'code','module_saved','tenant_id',v_tenant,
      'module_code',v_code,'state',v_state,'version',v_record.version,'enabled',v_switch);
  end if;

  if p_action<>'modules_set' then return jsonb_build_object('ok',false,'code','unsupported_command'); end if;
  if (select count(*) from jsonb_object_keys(p_payload) as f(k)
      where k not in ('tenant_id','code','state','expires_at','quoted_minor',
                      'quoted_currency','note','expected_version'))>0 then
    return jsonb_build_object('ok',false,'code','invalid_payload');
  end if;
  if coalesce(p_payload->>'tenant_id','') !~
    '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
    or jsonb_typeof(p_payload->'code')<>'string'
    or jsonb_typeof(p_payload->'state')<>'string'
    or jsonb_typeof(p_payload->'expected_version')<>'number'
    or coalesce(p_payload->>'expected_version','')!~ '^(0|[1-9][0-9]{0,10})$' then
    return jsonb_build_object('ok',false,'code','invalid_payload');
  end if;
  v_tenant:=(p_payload->>'tenant_id')::uuid;
  v_code:=p_payload->>'code';
  v_state:=p_payload->>'state';
  v_version:=(p_payload->>'expected_version')::bigint;
  if v_state not in ('requested','pilot','active','disabled')
    or not exists(select 1 from public.cithela_tenants t where t.id=v_tenant and t.status='active') then
    return jsonb_build_object('ok',false,'code','invalid_tenant_or_state');
  end if;
  select c.available into v_ready from cithela_private.cithela_package_catalog c
    where c.code=v_code for share;
  if not found then return jsonb_build_object('ok',false,'code','unknown_module');end if;
  if v_state in ('pilot','active') and v_ready is distinct from true then
    return jsonb_build_object('ok',false,'code','module_not_ready');
  end if;
  if p_payload?'expires_at' and jsonb_typeof(p_payload->'expires_at')<>'null' then
    begin v_expiry:=(p_payload->>'expires_at')::timestamptz;
    exception when others then return jsonb_build_object('ok',false,'code','invalid_expiry');end;
    if not isfinite(v_expiry) or v_expiry<=statement_timestamp()
       or v_expiry>statement_timestamp()+interval '5 years' then
      return jsonb_build_object('ok',false,'code','invalid_expiry');
    end if;
  end if;
  v_note:=btrim(coalesce(p_payload->>'note',''));
  if length(v_note)>240 or v_note ~ '[[:cntrl:]]' then
    return jsonb_build_object('ok',false,'code','invalid_note'); end if;
  if p_payload?'quoted_minor' and jsonb_typeof(p_payload->'quoted_minor')<>'null' then
    if jsonb_typeof(p_payload->'quoted_minor')<>'number' or
      coalesce(p_payload->>'quoted_minor','')!~ '^(0|[1-9][0-9]{0,11})$' then
      return jsonb_build_object('ok',false,'code','invalid_price');end if;
    v_money:=(p_payload->>'quoted_minor')::bigint;
    if v_money>100000000000 then return jsonb_build_object('ok',false,'code','invalid_price');end if;
    v_currency:=p_payload->>'quoted_currency';
    if v_currency is null or v_currency not in ('ARS','USD') then
      return jsonb_build_object('ok',false,'code','invalid_currency');end if;
  elsif p_payload?'quoted_currency' and jsonb_typeof(p_payload->'quoted_currency')<>'null' then
    return jsonb_build_object('ok',false,'code','invalid_price');
  end if;
  -- Versionado con bloqueo por tenant + módulo para no pisar cambios simultáneos.
  perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext(v_tenant::text||'|'||v_code));
  select * into v_record from cithela_private.cithela_tenant_package_access g
    where g.tenant_id=v_tenant and g.code=v_code for update;
  if found then
    if v_record.version<>v_version then
      return jsonb_build_object('ok',false,'code','stale_write');end if;
    update cithela_private.cithela_tenant_package_access
       set state=v_state,expires_at=v_expiry,quoted_minor=v_money,
           quoted_currency=v_currency,note=v_note,updated_by=p_actor,
           version=version+1,updated_at=statement_timestamp()
       where tenant_id=v_tenant and code=v_code returning * into v_record;
  else
    if v_version<>0 then return jsonb_build_object('ok',false,'code','stale_write');end if;
    insert into cithela_private.cithela_tenant_package_access
      (tenant_id,code,state,expires_at,quoted_minor,quoted_currency,note,updated_by)
    values(v_tenant,v_code,v_state,v_expiry,v_money,v_currency,v_note,p_actor)
    returning * into v_record;
  end if;
  insert into cithela_private.cithela_package_admin_audit(actor_id,tenant_id,code,state,details)
   values(p_actor,v_tenant,v_code,v_state,jsonb_build_object(
     'version',v_record.version,'quoted_currency',v_currency,
     'quoted_minor',v_money,'expires_at',v_expiry));
  return jsonb_build_object('ok',true,'code','module_saved','tenant_id',v_tenant,
    'module_code',v_code,'state',v_state,'version',v_record.version);
end
$function$;
REVOKE ALL ON FUNCTION public.cithela_package_admin_command(uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cithela_package_admin_command(uuid,text,jsonb) TO service_role;
COMMIT;
