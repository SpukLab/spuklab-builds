-- Pilot only: review and test before applying to production.
BEGIN;
CREATE TABLE cithela_private.cithela_partners (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 email text NOT NULL UNIQUE CHECK (email=lower(btrim(email)) AND length(email) BETWEEN 3 AND 254),
 display_name text NOT NULL CHECK(length(btrim(display_name)) BETWEEN 1 AND 120),
 user_id uuid UNIQUE REFERENCES auth.users(id) ON DELETE RESTRICT,
 referral_code uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 active boolean NOT NULL DEFAULT true,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE cithela_private.cithela_partner_referrals (
 owner_user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
 partner_id uuid NOT NULL REFERENCES cithela_private.cithela_partners(id) ON DELETE RESTRICT,
 consent_version text NOT NULL CHECK(consent_version='partner-v1'),
 claimed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE cithela_private.cithela_partners ENABLE ROW LEVEL SECURITY;
ALTER TABLE cithela_private.cithela_partner_referrals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON cithela_private.cithela_partners,cithela_private.cithela_partner_referrals FROM PUBLIC,anon,authenticated;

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
