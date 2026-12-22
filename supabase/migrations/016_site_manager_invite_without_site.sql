-- SITE MANAGERS CAN BE INVITED WITHOUT A SITE (Dec 2026)
--
-- Since 013, an active site manager confirms deliveries from every site, so
-- the site an invitation gave a site manager no longer limits anything. The
-- invitation functions from 003 still required one. These versions are the
-- 003 functions unchanged except for that rule:
--   register_invitation(), reissue_invitation(): a site manager, like a
--     recycler, may be invited with no site (NULL counts as none); any sites
--     given are still checked (active, no duplicates).
--   consume_invitation(): only a collector must already have a site when
--     accepting.
-- Collectors still get exactly one site. Grants are restated beside each
-- function, unchanged (service_role only).

CREATE OR REPLACE FUNCTION public.register_invitation(
  p_auth_user_id UUID,
  p_email TEXT,
  p_full_name TEXT,
  p_role public.user_role,
  p_site_ids UUID[],
  p_invited_by UUID,
  p_code_hash TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_invitation_id UUID;
  v_site_count INTEGER;
  v_distinct_site_count INTEGER;
  v_auth_email TEXT;
  v_email_confirmed_at TIMESTAMPTZ;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles AS p
    WHERE p.id = p_invited_by
      AND p.role = 'admin'::public.user_role
      AND p.is_active = TRUE
  ) THEN
    RAISE EXCEPTION 'Inviting administrator is not active or authorized';
  END IF;

  IF p_role NOT IN (
    'collector'::public.user_role,
    'site_manager'::public.user_role,
    'recycler'::public.user_role
  ) THEN
    RAISE EXCEPTION 'Invalid invitation role';
  END IF;

  IF NULLIF(trim(p_email), '') IS NULL THEN
    RAISE EXCEPTION 'An email address is required';
  END IF;

  IF NULLIF(trim(p_full_name), '') IS NULL THEN
    RAISE EXCEPTION 'A full name is required';
  END IF;

  -- A collector's site is their group, so collectors need exactly one
  -- site. Site managers confirm deliveries from every site (013) and
  -- recyclers need none, so both may have none (NULL is treated as none).
  IF p_role IN ('recycler'::public.user_role, 'site_manager'::public.user_role) THEN
    p_site_ids := COALESCE(p_site_ids, '{}'::UUID[]);
  ELSIF p_site_ids IS NULL OR cardinality(p_site_ids) = 0 THEN
    RAISE EXCEPTION 'At least one site assignment is required';
  ELSIF p_role = 'collector'::public.user_role AND cardinality(p_site_ids) <> 1 THEN
    RAISE EXCEPTION 'A collector must be assigned exactly one site';
  END IF;

  SELECT COUNT(*), COUNT(DISTINCT selected_sites.site_id)
  INTO v_site_count, v_distinct_site_count
  FROM unnest(p_site_ids) AS selected_sites(site_id);

  IF v_site_count <> v_distinct_site_count THEN
    RAISE EXCEPTION 'Duplicate site assignments are not allowed';
  END IF;

  IF (
    SELECT COUNT(*) FROM public.sites AS s
    WHERE s.id = ANY(p_site_ids) AND s.active = TRUE
  ) <> v_distinct_site_count THEN
    RAISE EXCEPTION 'One or more selected sites are invalid or inactive';
  END IF;

  SELECT lower(u.email), u.email_confirmed_at
  INTO v_auth_email, v_email_confirmed_at
  FROM auth.users AS u
  WHERE u.id = p_auth_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invited Auth account does not exist';
  END IF;

  IF v_auth_email IS DISTINCT FROM lower(trim(p_email)) THEN
    RAISE EXCEPTION 'Auth account email does not match invitation email';
  END IF;

  IF v_email_confirmed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Cannot invite an already confirmed account';
  END IF;

  UPDATE public.profiles
  SET full_name = trim(p_full_name),
      role = p_role,
      is_active = FALSE
  WHERE id = p_auth_user_id
    AND is_active = FALSE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The invited user profile is missing or already active';
  END IF;

  INSERT INTO public.user_sites (user_id, site_id, assigned_by)
  SELECT p_auth_user_id, selected_sites.site_id, p_invited_by
  FROM unnest(p_site_ids) AS selected_sites(site_id);

  INSERT INTO public.invitations (
    auth_user_id, email, invited_by, role, code_hash, expires_at
  )
  VALUES (
    p_auth_user_id, lower(trim(p_email)), p_invited_by, p_role,
    p_code_hash, NOW() + INTERVAL '7 days'
  )
  RETURNING id INTO v_invitation_id;

  RETURN v_invitation_id;
END;
$$;

REVOKE ALL ON FUNCTION public.register_invitation(
  UUID, TEXT, TEXT, public.user_role, UUID[], UUID, TEXT
)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.register_invitation(
  UUID, TEXT, TEXT, public.user_role, UUID[], UUID, TEXT
)
  TO service_role;

CREATE OR REPLACE FUNCTION public.reissue_invitation(
  p_old_invitation_id UUID,
  p_invited_by UUID,
  p_code_hash TEXT,
  p_full_name TEXT,
  p_role public.user_role,
  p_site_ids UUID[]
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_new_id UUID;
  v_auth_user_id UUID;
  v_email TEXT;
  v_status TEXT;
  v_expires_at TIMESTAMPTZ;
  v_site_count INTEGER;
  v_distinct_site_count INTEGER;
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles AS p
    WHERE p.id = p_invited_by
      AND p.role = 'admin'::public.user_role
      AND p.is_active = TRUE
  ) THEN
    RAISE EXCEPTION 'Inviting administrator is not active or authorized';
  END IF;

  IF p_role IS NULL OR p_role NOT IN (
    'collector'::public.user_role,
    'site_manager'::public.user_role,
    'recycler'::public.user_role
  ) THEN
    RAISE EXCEPTION 'Invalid invitation role';
  END IF;

  IF NULLIF(trim(p_full_name), '') IS NULL THEN
    RAISE EXCEPTION 'A full name is required';
  END IF;

  -- A collector's site is their group, so collectors need exactly one
  -- site. Site managers confirm deliveries from every site (013) and
  -- recyclers need none, so both may have none (NULL is treated as none).
  IF p_role IN ('recycler'::public.user_role, 'site_manager'::public.user_role) THEN
    p_site_ids := COALESCE(p_site_ids, '{}'::UUID[]);
  ELSIF p_site_ids IS NULL OR cardinality(p_site_ids) = 0 THEN
    RAISE EXCEPTION 'At least one site assignment is required';
  ELSIF p_role = 'collector'::public.user_role AND cardinality(p_site_ids) <> 1 THEN
    RAISE EXCEPTION 'A collector must be assigned exactly one site';
  END IF;

  SELECT COUNT(*), COUNT(DISTINCT selected_sites.site_id)
  INTO v_site_count, v_distinct_site_count
  FROM unnest(p_site_ids) AS selected_sites(site_id);

  IF v_site_count <> v_distinct_site_count THEN
    RAISE EXCEPTION 'Duplicate site assignments are not allowed';
  END IF;

  IF (
    SELECT COUNT(*) FROM public.sites AS s
    WHERE s.id = ANY(p_site_ids) AND s.active = TRUE
  ) <> v_distinct_site_count THEN
    RAISE EXCEPTION 'One or more selected sites are invalid or inactive';
  END IF;

  SELECT i.auth_user_id, i.email, i.status, i.expires_at
  INTO v_auth_user_id, v_email, v_status, v_expires_at
  FROM public.invitations AS i
  WHERE i.id = p_old_invitation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invitation not found';
  END IF;

  IF NOT (
    v_status = 'revoked'
    OR (v_status = 'pending' AND v_expires_at <= NOW())
  ) THEN
    RAISE EXCEPTION 'Only expired or revoked invitations can be reissued';
  END IF;

  -- Lock the profile for the rest of the transaction.
  PERFORM 1 FROM public.profiles AS p
  WHERE p.id = v_auth_user_id
    AND p.is_active = FALSE
    AND p.role <> 'admin'::public.user_role
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The invited user profile is missing or already active';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.invitations AS i
    WHERE i.auth_user_id = v_auth_user_id
      AND i.status = 'accepted'
  ) THEN
    RAISE EXCEPTION 'This user has already accepted an invitation';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.invitations AS i
    WHERE i.auth_user_id = v_auth_user_id
      AND i.status = 'pending'
      AND i.id <> p_old_invitation_id
  ) THEN
    RAISE EXCEPTION 'This user already has another pending invitation';
  END IF;

  -- Leave 'pending' first so the one-pending-per-user index allows the new
  -- row; superseded_by is filled in once the new row exists. Any activation
  -- claim on the old row is dropped with it.
  UPDATE public.invitations AS i
  SET status = 'superseded',
      claim_token = NULL,
      claim_expires_at = NULL
  WHERE i.id = p_old_invitation_id;

  INSERT INTO public.invitations (
    auth_user_id, email, invited_by, role, code_hash, expires_at
  )
  VALUES (
    v_auth_user_id, v_email, p_invited_by, p_role,
    p_code_hash, NOW() + INTERVAL '7 days'
  )
  RETURNING id INTO v_new_id;

  UPDATE public.invitations AS i
  SET superseded_by = v_new_id
  WHERE i.id = p_old_invitation_id;

  UPDATE public.profiles AS p
  SET full_name = trim(p_full_name),
      role = p_role
  WHERE p.id = v_auth_user_id;

  DELETE FROM public.user_sites AS us
  WHERE us.user_id = v_auth_user_id;

  INSERT INTO public.user_sites (user_id, site_id, assigned_by)
  SELECT v_auth_user_id, selected_sites.site_id, p_invited_by
  FROM unnest(p_site_ids) AS selected_sites(site_id);

  RETURN v_new_id;
END;
$$;

REVOKE ALL ON FUNCTION public.reissue_invitation(
  UUID, UUID, TEXT, TEXT, public.user_role, UUID[]
)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.reissue_invitation(
  UUID, UUID, TEXT, TEXT, public.user_role, UUID[]
)
  TO service_role;

CREATE OR REPLACE FUNCTION public.consume_invitation(
  p_invitation_id UUID,
  p_claim_token UUID
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_auth_user_id UUID;
  v_email TEXT;
  v_role public.user_role;
  v_status TEXT;
  v_expires_at TIMESTAMPTZ;
  v_failed_attempts INTEGER;
  v_claim_token UUID;
  v_auth_email TEXT;
  v_email_confirmed_at TIMESTAMPTZ;
  v_deleted_at TIMESTAMPTZ;
  v_banned_until TIMESTAMPTZ;
BEGIN
  SELECT i.auth_user_id, i.email, i.role, i.status, i.expires_at,
         i.failed_attempts, i.claim_token
  INTO v_auth_user_id, v_email, v_role, v_status, v_expires_at,
       v_failed_attempts, v_claim_token
  FROM public.invitations AS i
  WHERE i.id = p_invitation_id
  FOR UPDATE;

  IF NOT FOUND
    OR v_status <> 'pending'
    OR v_expires_at <= NOW()
    OR v_failed_attempts >= 5
  THEN
    RAISE EXCEPTION 'Invitation is not valid';
  END IF;

  IF p_claim_token IS NULL OR v_claim_token IS DISTINCT FROM p_claim_token THEN
    RAISE EXCEPTION 'Invitation claim is not held';
  END IF;

  SELECT u.email, u.email_confirmed_at, u.deleted_at, u.banned_until
  INTO v_auth_email, v_email_confirmed_at, v_deleted_at, v_banned_until
  FROM auth.users AS u
  WHERE u.id = v_auth_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invited Auth account does not exist';
  END IF;

  IF v_deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'Invited Auth account has been deleted';
  END IF;

  IF v_banned_until IS NOT NULL AND v_banned_until > NOW() THEN
    RAISE EXCEPTION 'Invited Auth account is banned';
  END IF;

  IF v_email_confirmed_at IS NULL THEN
    RAISE EXCEPTION 'Invited Auth account email is not confirmed';
  END IF;

  IF lower(trim(v_auth_email)) IS DISTINCT FROM lower(trim(v_email)) THEN
    RAISE EXCEPTION 'Auth account email does not match invitation email';
  END IF;

  -- Collectors need their one site; site managers (who confirm deliveries
  -- from every site since 013) and recyclers may have none.
  IF v_role = 'collector'::public.user_role
    AND NOT EXISTS (
      SELECT 1 FROM public.user_sites AS us
      WHERE us.user_id = v_auth_user_id
    )
  THEN
    RAISE EXCEPTION 'No site assignment exists for this invitation';
  END IF;

  UPDATE public.profiles AS p
  SET is_active = TRUE
  WHERE p.id = v_auth_user_id
    AND p.role = v_role
    AND p.role <> 'admin'::public.user_role
    AND p.is_active = FALSE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'The invited profile is missing or does not match the invitation';
  END IF;

  UPDATE public.invitations AS i
  SET status = 'accepted',
      accepted_at = NOW(),
      claim_token = NULL,
      claim_expires_at = NULL
  WHERE i.id = p_invitation_id;

  RETURN p_invitation_id;
END;
$$;

REVOKE ALL ON FUNCTION public.consume_invitation(UUID, UUID)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.consume_invitation(UUID, UUID)
  TO service_role;
