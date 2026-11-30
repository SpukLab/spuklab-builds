-- Private invite lifecycle: no personal data returned to a bearer of a consumed token.
begin;
create or replace function cithela_private.booking_invite_catalog(p_token text)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_slug text; v_consumed timestamptz;
begin
 if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return jsonb_build_object('ok',false,'code','invalid_invite'); end if;
 select s.slug,i.consumed_at into v_slug,v_consumed from cithela_private.booking_invites i
 join public.cithela_people p on p.tenant_id=i.tenant_id and p.id=i.person_id and p.phone_e164=i.phone_snapshot
 join public.cithela_public_booking_settings s on s.tenant_id=i.tenant_id and s.enabled
 where i.token_hash=extensions.digest(decode(p_token,'hex'),'sha256')
 and i.expires_at>statement_timestamp() and i.revoked_at is null
 and exists(select 1 from public.cithela_tenant_memberships m where m.tenant_id=i.tenant_id and m.user_id=i.issued_by and m.role in ('owner','admin','operator'));
 if v_slug is null then return jsonb_build_object('ok',false,'code','invalid_invite'); end if;
 if v_consumed is not null then return jsonb_build_object('ok',false,'code','already_used'); end if;
 return cithela_private.public_booking_catalog(v_slug)||jsonb_build_object('slug',v_slug);
end $$;
create or replace function cithela_private.booking_invite_status(p_tenant_id uuid,p_person_id uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_expires timestamptz;
begin
 if auth.uid() is null or not exists(select 1 from public.cithela_tenant_memberships m where m.tenant_id=p_tenant_id and m.user_id=auth.uid() and m.role in ('owner','admin','operator')) then return jsonb_build_object('ok',false,'code','forbidden'); end if;
 select max(i.expires_at) into v_expires from cithela_private.booking_invites i
 join public.cithela_people p on p.tenant_id=i.tenant_id and p.id=i.person_id and p.phone_e164=i.phone_snapshot
 where i.tenant_id=p_tenant_id and i.person_id=p_person_id and i.consumed_at is null and i.revoked_at is null and i.expires_at>statement_timestamp();
 return jsonb_build_object('ok',true,'active',v_expires is not null,'expires_at',v_expires);
end $$;
create or replace function public.cithela_booking_invite_status(p_tenant_id uuid,p_person_id uuid)
returns jsonb language sql stable security definer set search_path='' as $$select cithela_private.booking_invite_status(p_tenant_id,p_person_id)$$;
revoke all on function cithela_private.booking_invite_catalog(text),cithela_private.booking_invite_status(uuid,uuid),public.cithela_booking_invite_status(uuid,uuid) from public,anon,authenticated;
grant execute on function public.cithela_booking_invite_status(uuid,uuid) to authenticated;
commit;
