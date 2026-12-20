-- Pilot only: review and test before applying to production.
BEGIN;
CREATE TABLE cithela_private.cithela_partners (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 email text UNIQUE CHECK (email=lower(btrim(email)) AND length(email) BETWEEN 3 AND 254),
 display_name text NOT NULL CHECK(length(btrim(display_name)) BETWEEN 1 AND 120),
 user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE RESTRICT,
 referral_code uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE cithela_private.cithela_partner_invitations (
 partner_id uuid PRIMARY KEY REFERENCES cithela_private.cithela_partners(id) ON DELETE RESTRICT,
 token_hash bytea NOT NULL UNIQUE,
 issued_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
 expires_at timestamptz NOT NULL,
 consumed_at timestamptz,
 revoked_at timestamptz
);
ALTER TABLE cithela_private.cithela_partner_invitations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cithela_private.cithela_partner_invitations FROM PUBLIC,anon,authenticated;

CREATE TABLE cithela_private.cithela_partner_referrals (
 owner_user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
 partner_id uuid NOT NULL REFERENCES cithela_private.cithela_partners(id) ON DELETE RESTRICT,
 consent_version text NOT NULL CHECK(consent_version='partner-v1'),
 claimed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE cithela_private.cithela_partners ENABLE ROW LEVEL SECURITY;
ALTER TABLE cithela_private.cithela_partner_referrals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cithela_private.cithela_partners,cithela_private.cithela_partner_referrals FROM PUBLIC,anon,authenticated;

-- Only the trusted commercial-admin Edge endpoint can issue/list/revoke.
-- Token returned once, never stored in plaintext, never used as an auth session.
CREATE FUNCTION public.cithela_partner_admin_command(p_actor uuid,p_action text,p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $
DECLARE v_token text; v_id uuid; v_name text; v_items jsonb; v_expiry timestamptz;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM auth.users WHERE id=p_actor AND email_confirmed_at IS NOT NULL)
 THEN RETURN jsonb_build_object('ok',false,'code','forbidden'); END IF;
 IF p_action='partners_list' THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.display_name,'email',p.email,
   'state',CASE WHEN i.revoked_at IS NOT NULL THEN 'revoked' WHEN p.active AND p.user_id IS NOT NULL THEN 'active'
   WHEN i.expires_at<=now() THEN 'expired' WHEN i.consumed_at IS NULL AND i.partner_id IS NOT NULL THEN 'invited' ELSE 'inactive' END,
   'expires_at',i.expires_at) ORDER BY p.created_at DESC),'[]'::jsonb) INTO v_items
  FROM cithela_private.cithela_partners p LEFT JOIN cithela_private.cithela_partner_invitations i ON i.partner_id=p.id;
  RETURN jsonb_build_object('ok',true,'code','partners_list','items',v_items);
 ELSIF p_action='partners_invite' THEN
  v_name:=btrim(coalesce(p_payload->>'name',''));
  IF length(v_name) NOT BETWEEN 1 AND 120 THEN RETURN jsonb_build_object('ok',false,'code','invalid_name'); END IF;
  v_token:=replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
  v_expiry:=now()+interval '48 hours';
  INSERT INTO cithela_private.cithela_partners(display_name,active) VALUES(v_name,false) RETURNING id INTO v_id;
  INSERT INTO cithela_private.cithela_partner_invitations(partner_id,token_hash,issued_by,expires_at)
  VALUES(v_id,sha256(convert_to(v_token,'UTF8')),p_actor,v_expiry);
  RETURN jsonb_build_object('ok',true,'code','partner_invited','name',v_name,'invitation_code',v_token,'expires_at',v_expiry);
 ELSIF p_action='partners_revoke' THEN
  UPDATE cithela_private.cithela_partners SET active=false WHERE id=(p_payload->>'partner_id')::uuid RETURNING id INTO v_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','not_found'); END IF;
  UPDATE cithela_private.cithela_partner_invitations SET revoked_at=coalesce(revoked_at,now()) WHERE partner_id=v_id;
  RETURN jsonb_build_object('ok',true,'code','partner_revoked');
 END IF;
 RETURN jsonb_build_object('ok',false,'code','invalid_action');
END $;
REVOKE ALL ON FUNCTION public.cithela_partner_admin_command(uuid,text,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.cithela_partner_admin_command(uuid,text,jsonb) TO service_role;
GRANT USAGE ON SCHEMA cithela_private TO service_role;
GRANT SELECT,INSERT,UPDATE ON cithela_private.cithela_partners,cithela_private.cithela_partner_invitations TO service_role;

CREATE FUNCTION cithela_private.partner_accept_invitation(p_token text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $
DECLARE actor uuid:=auth.uid(); verified_email text; v_id uuid;
BEGIN
 IF actor IS NULL THEN RETURN jsonb_build_object('ok',false,'code','unauthenticated'); END IF;
 IF p_token IS NULL OR p_token !~ '^[a-f0-9]{64} to exactly one administrator-authorized seller email.
-- No tenant membership is created and no patient information is returned.
CREATE FUNCTION cithela_private.partner_dashboard()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); verified_email text; p cithela_private.cithela_partners%rowtype; items jsonb;
BEGIN
 IF actor IS NULL THEN RETURN jsonb_build_object('ok',false,'code','unauthenticated'); END IF;
 SELECT lower(u.email) INTO verified_email FROM auth.users u
 WHERE u.id=actor AND u.email_confirmed_at IS NOT NULL;
 IF verified_email IS NULL THEN RETURN jsonb_build_object('ok',false,'code','email_unverified'); END IF;
 SELECT * INTO p FROM cithela_private.cithela_partners
 WHERE active AND (user_id=actor OR (user_id IS NULL AND email=verified_email))
 ORDER BY (user_id=actor) DESC NULLS LAST LIMIT 1 FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','not_authorized'); END IF;
 IF p.user_id IS NULL THEN
   UPDATE cithela_private.cithela_partners SET user_id=actor WHERE id=p.id;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object(
   'business',coalesce(t.display_name,'Registro referido'),
   'claimed_at',r.claimed_at,'trial_ends_at',e.trial_ends_at,
   'state',CASE WHEN e.tenant_id IS NULL THEN 'registered' ELSE e.status END
 ) ORDER BY r.claimed_at DESC),'[]'::jsonb) INTO items
 FROM cithela_private.cithela_partner_referrals r
 LEFT JOIN cithela_private.cithela_selfservice_admissions a ON a.user_id=r.owner_user_id AND a.accepted_at>=r.claimed_at
 LEFT JOIN LATERAL (
   SELECT e0.* FROM cithela_private.cithela_commercial_entitlements e0
   WHERE e0.owner_user_id=r.owner_user_id AND a.user_id IS NOT NULL
    AND e0.created_at>=r.claimed_at ORDER BY e0.created_at,e0.tenant_id LIMIT 1
 ) e ON true
 LEFT JOIN public.cithela_tenants t ON t.id=e.tenant_id
 WHERE r.partner_id=p.id;
 RETURN jsonb_build_object('ok',true,'name',p.display_name,'referral_code',p.referral_code,
 'referrals',items,'commissions_enabled',false);
END $$;
CREATE FUNCTION public.cithela_partner_dashboard()
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT cithela_private.partner_dashboard();
$$;
-- Explicit opt-in from the verified prospective owner, before the existing admission.
-- First claim wins. Existing professionals and self-referrals are excluded.
CREATE FUNCTION cithela_private.partner_claim(p_code uuid,p_consent text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); verified_email text; partner cithela_private.cithela_partners%rowtype; existing uuid;
BEGIN
 IF actor IS NULL THEN RETURN jsonb_build_object('ok',false,'code','unauthenticated'); END IF;
 IF p_consent IS DISTINCT FROM 'partner-v1' THEN RETURN jsonb_build_object('ok',false,'code','consent_required'); END IF;
 SELECT lower(u.email) INTO verified_email FROM auth.users u WHERE u.id=actor AND u.email_confirmed_at IS NOT NULL FOR UPDATE;
 IF verified_email IS NULL THEN RETURN jsonb_build_object('ok',false,'code','email_unverified'); END IF;
 SELECT partner_id INTO existing FROM cithela_private.cithela_partner_referrals WHERE owner_user_id=actor;
 IF FOUND THEN
  RETURN jsonb_build_object('ok',true,'code','already_attributed');
 END IF;
 IF EXISTS(SELECT 1 FROM public.cithela_tenant_memberships WHERE user_id=actor)
 OR EXISTS(SELECT 1 FROM cithela_private.cithela_selfservice_admissions WHERE user_id=actor)
 OR EXISTS(SELECT 1 FROM cithela_private.cithela_commercial_entitlements WHERE owner_user_id=actor)
 OR EXISTS(SELECT 1 FROM cithela_private.cithela_onboarding_grants WHERE user_id=actor)
 THEN RETURN jsonb_build_object('ok',false,'code','existing_account'); END IF;
 SELECT * INTO partner FROM cithela_private.cithela_partners WHERE referral_code=p_code AND active FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','invalid_referral'); END IF;
 IF partner.user_id=actor OR partner.email=verified_email
 OR EXISTS(SELECT 1 FROM cithela_private.cithela_partners WHERE user_id=actor OR email=verified_email)
 THEN RETURN jsonb_build_object('ok',false,'code','self_referral'); END IF;
 INSERT INTO cithela_private.cithela_partner_referrals(owner_user_id,partner_id,consent_version)
 VALUES(actor,partner.id,'partner-v1') ON CONFLICT(owner_user_id) DO NOTHING;
 RETURN jsonb_build_object('ok',true,'code','attributed');
END $$;
CREATE FUNCTION public.cithela_partner_claim(p_code uuid,p_consent text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT cithela_private.partner_claim(p_code,p_consent);
$$;
REVOKE ALL ON FUNCTION cithela_private.partner_dashboard(),public.cithela_partner_dashboard(),cithela_private.partner_claim(uuid,text),public.cithela_partner_claim(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION cithela_private.partner_dashboard(),public.cithela_partner_dashboard(),cithela_private.partner_claim(uuid,text),public.cithela_partner_claim(uuid,text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
 THEN RETURN jsonb_build_object('ok',false,'code','invalid_invitation'); END IF;
 SELECT lower(u.email) INTO verified_email FROM auth.users u WHERE u.id=actor AND u.email_confirmed_at IS NOT NULL FOR UPDATE;
 IF verified_email IS NULL THEN RETURN jsonb_build_object('ok',false,'code','email_unverified'); END IF;
 IF EXISTS(SELECT 1 FROM cithela_private.cithela_partners WHERE user_id=actor OR email=verified_email)
 THEN RETURN jsonb_build_object('ok',false,'code','already_partner'); END IF;
 SELECT p.id INTO v_id FROM cithela_private.cithela_partners p
 JOIN cithela_private.cithela_partner_invitations i ON i.partner_id=p.id
 WHERE i.token_hash=sha256(convert_to(p_token,'UTF8')) AND i.expires_at>now()
 AND i.consumed_at IS NULL AND i.revoked_at IS NULL AND NOT p.active AND p.user_id IS NULL
 FOR UPDATE OF p,i;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','invalid_invitation'); END IF;
 UPDATE cithela_private.cithela_partners SET email=verified_email,user_id=actor,active=true WHERE id=v_id;
 UPDATE cithela_private.cithela_partner_invitations SET consumed_at=now() WHERE partner_id=v_id;
 RETURN jsonb_build_object('ok',true,'code','partner_activated');
END $;
CREATE FUNCTION public.cithela_partner_accept_invitation(p_token text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $
 SELECT cithela_private.partner_accept_invitation(p_token);
$;
REVOKE ALL ON FUNCTION cithela_private.partner_accept_invitation(text),public.cithela_partner_accept_invitation(text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION cithela_private.partner_accept_invitation(text),public.cithela_partner_accept_invitation(text) TO authenticated;

-- A verified account can bind to exactly one administrator-authorized seller email.
-- No tenant membership is created and no patient information is returned.
CREATE FUNCTION cithela_private.partner_dashboard()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); verified_email text; p cithela_private.cithela_partners%rowtype; items jsonb;
BEGIN
 IF actor IS NULL THEN RETURN jsonb_build_object('ok',false,'code','unauthenticated'); END IF;
 SELECT lower(u.email) INTO verified_email FROM auth.users u
 WHERE u.id=actor AND u.email_confirmed_at IS NOT NULL;
 IF verified_email IS NULL THEN RETURN jsonb_build_object('ok',false,'code','email_unverified'); END IF;
 SELECT * INTO p FROM cithela_private.cithela_partners
 WHERE active AND (user_id=actor OR (user_id IS NULL AND email=verified_email))
 ORDER BY (user_id=actor) DESC NULLS LAST LIMIT 1 FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','not_authorized'); END IF;
 IF p.user_id IS NULL THEN
   UPDATE cithela_private.cithela_partners SET user_id=actor WHERE id=p.id;
 END IF;
 SELECT coalesce(jsonb_agg(jsonb_build_object(
   'business',coalesce(t.display_name,'Registro referido'),
   'claimed_at',r.claimed_at,'trial_ends_at',e.trial_ends_at,
   'state',CASE WHEN e.tenant_id IS NULL THEN 'registered' ELSE e.status END
 ) ORDER BY r.claimed_at DESC),'[]'::jsonb) INTO items
 FROM cithela_private.cithela_partner_referrals r
 LEFT JOIN cithela_private.cithela_selfservice_admissions a ON a.user_id=r.owner_user_id AND a.accepted_at>=r.claimed_at
 LEFT JOIN LATERAL (
   SELECT e0.* FROM cithela_private.cithela_commercial_entitlements e0
   WHERE e0.owner_user_id=r.owner_user_id AND a.user_id IS NOT NULL
    AND e0.created_at>=r.claimed_at ORDER BY e0.created_at,e0.tenant_id LIMIT 1
 ) e ON true
 LEFT JOIN public.cithela_tenants t ON t.id=e.tenant_id
 WHERE r.partner_id=p.id;
 RETURN jsonb_build_object('ok',true,'name',p.display_name,'referral_code',p.referral_code,
 'referrals',items,'commissions_enabled',false);
END $$;
CREATE FUNCTION public.cithela_partner_dashboard()
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT cithela_private.partner_dashboard();
$$;
-- Explicit opt-in from the verified prospective owner, before the existing admission.
-- First claim wins. Existing professionals and self-referrals are excluded.
CREATE FUNCTION cithela_private.partner_claim(p_code uuid,p_consent text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); verified_email text; partner cithela_private.cithela_partners%rowtype; existing uuid;
BEGIN
 IF actor IS NULL THEN RETURN jsonb_build_object('ok',false,'code','unauthenticated'); END IF;
 IF p_consent IS DISTINCT FROM 'partner-v1' THEN RETURN jsonb_build_object('ok',false,'code','consent_required'); END IF;
 SELECT lower(u.email) INTO verified_email FROM auth.users u WHERE u.id=actor AND u.email_confirmed_at IS NOT NULL FOR UPDATE;
 IF verified_email IS NULL THEN RETURN jsonb_build_object('ok',false,'code','email_unverified'); END IF;
 SELECT partner_id INTO existing FROM cithela_private.cithela_partner_referrals WHERE owner_user_id=actor;
 IF FOUND THEN
  RETURN jsonb_build_object('ok',true,'code','already_attributed');
 END IF;
 IF EXISTS(SELECT 1 FROM public.cithela_tenant_memberships WHERE user_id=actor)
 OR EXISTS(SELECT 1 FROM cithela_private.cithela_selfservice_admissions WHERE user_id=actor)
 OR EXISTS(SELECT 1 FROM cithela_private.cithela_commercial_entitlements WHERE owner_user_id=actor)
 OR EXISTS(SELECT 1 FROM cithela_private.cithela_onboarding_grants WHERE user_id=actor)
 THEN RETURN jsonb_build_object('ok',false,'code','existing_account'); END IF;
 SELECT * INTO partner FROM cithela_private.cithela_partners WHERE referral_code=p_code AND active FOR SHARE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'code','invalid_referral'); END IF;
 IF partner.user_id=actor OR partner.email=verified_email
 OR EXISTS(SELECT 1 FROM cithela_private.cithela_partners WHERE user_id=actor OR email=verified_email)
 THEN RETURN jsonb_build_object('ok',false,'code','self_referral'); END IF;
 INSERT INTO cithela_private.cithela_partner_referrals(owner_user_id,partner_id,consent_version)
 VALUES(actor,partner.id,'partner-v1') ON CONFLICT(owner_user_id) DO NOTHING;
 RETURN jsonb_build_object('ok',true,'code','attributed');
END $$;
CREATE FUNCTION public.cithela_partner_claim(p_code uuid,p_consent text)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path='' AS $$
 SELECT cithela_private.partner_claim(p_code,p_consent);
$$;
REVOKE ALL ON FUNCTION cithela_private.partner_dashboard(),public.cithela_partner_dashboard(),cithela_private.partner_claim(uuid,text),public.cithela_partner_claim(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION cithela_private.partner_dashboard(),public.cithela_partner_dashboard(),cithela_private.partner_claim(uuid,text),public.cithela_partner_claim(uuid,text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
