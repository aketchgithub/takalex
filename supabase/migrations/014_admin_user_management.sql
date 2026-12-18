-- ADMIN USER MANAGEMENT (pilot feedback, Dec 2026)
--
-- Active administrators see everyone who uses the app and manage their
-- access from the admin website, without SQL:
--   admin_list_users()      who is in the app, their role, groups, activity
--   admin_set_user_role()   collector, site manager or recycler
--   admin_set_user_active() deactivate or reactivate an account
--   admin_set_user_sites()  which groups (sites) a person is linked to
--
-- Clients still have no INSERT, UPDATE or DELETE on profiles or user_sites
-- (001); these SECURITY DEFINER functions are the only new writers.
--
-- Safety rules:
--   - Administrators are not made or unmade here: the admin role can be
--     neither given nor taken away, and an admin's groups are not set.
--     Admin accounts are still created by hand.
--   - Nobody changes their own role or deactivates themselves, so there is
--     always at least one active admin (the caller) after any call.
--   - Accounts are never deleted: deliveries and reviews refer to them.
--     Deactivating removes access at once, because every policy and
--     function already checks is_active.
--
-- Every change is recorded in public.user_events (who, for whom, when,
-- the value before and after), in the same transaction as the change.

-- AUDIT HISTORY
-- action 'role':   old/new role, e.g. 'collector' -> 'site_manager'
-- action 'active': 'true' / 'false'
-- action 'sites':  the linked site ids, sorted and comma-separated ('' for none)
CREATE TABLE public.user_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id),
  actor_id UUID NOT NULL REFERENCES public.profiles(id),
  action TEXT NOT NULL CHECK (action IN ('role', 'active', 'sites')),
  old_value TEXT NOT NULL,
  new_value TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT user_events_changed CHECK (old_value IS DISTINCT FROM new_value)
);

REVOKE ALL ON public.user_events FROM PUBLIC, anon, authenticated, service_role;

CREATE INDEX user_events_user_idx ON public.user_events (user_id, created_at);

ALTER TABLE public.user_events ENABLE ROW LEVEL SECURITY;

-- Only active admins read it. Nobody writes it directly: the functions below
-- (SECURITY DEFINER, owner postgres) are the only writers.
CREATE POLICY user_events_read_admin
  ON public.user_events FOR SELECT TO authenticated
  USING (public.is_active_admin());

GRANT SELECT ON public.user_events TO authenticated;

-- Internal: refuse unless the caller is an active admin. Not callable by
-- clients.
CREATE OR REPLACE FUNCTION public.assert_active_admin_for_users()
RETURNS UUID
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_admin_id UUID := auth.uid();
BEGIN
  IF v_admin_id IS NULL OR NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'Only an active administrator can manage users'
      USING ERRCODE = '42501';
  END IF;
  RETURN v_admin_id;
END;
$$;

REVOKE ALL ON FUNCTION public.assert_active_admin_for_users()
  FROM PUBLIC, anon, authenticated, service_role;

-- LIST USERS
-- Everyone with a profile, or one person with p_user_id. Groups are the
-- linked sites, by name. last_sign_in_at comes from auth.users.
--   42501  the caller is not an active admin
CREATE OR REPLACE FUNCTION public.admin_list_users(p_user_id UUID DEFAULT NULL)
RETURNS TABLE (
  user_id UUID,
  full_name TEXT,
  email TEXT,
  phone TEXT,
  role public.user_role,
  is_active BOOLEAN,
  created_at TIMESTAMPTZ,
  last_sign_in_at TIMESTAMPTZ,
  site_ids UUID[],
  site_names TEXT[],
  deliveries_recorded BIGINT,
  deliveries_reviewed BIGINT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  PERFORM public.assert_active_admin_for_users();

  RETURN QUERY
  SELECT
    p.id,
    p.full_name,
    u.email::TEXT,
    p.phone,
    p.role,
    p.is_active,
    p.created_at,
    u.last_sign_in_at,
    COALESCE(
      (SELECT pg_catalog.array_agg(s.id ORDER BY pg_catalog.lower(s.name))
       FROM public.user_sites AS us JOIN public.sites AS s ON s.id = us.site_id
       WHERE us.user_id = p.id),
      '{}'::UUID[]),
    COALESCE(
      (SELECT pg_catalog.array_agg(s.name ORDER BY pg_catalog.lower(s.name))
       FROM public.user_sites AS us JOIN public.sites AS s ON s.id = us.site_id
       WHERE us.user_id = p.id),
      '{}'::TEXT[]),
    (SELECT pg_catalog.count(*) FROM public.collection_logs AS c WHERE c.collector_id = p.id),
    (SELECT pg_catalog.count(*) FROM public.collection_logs AS c WHERE c.verified_by = p.id)
  FROM public.profiles AS p
  LEFT JOIN auth.users AS u ON u.id = p.id
  WHERE p_user_id IS NULL OR p.id = p_user_id
  ORDER BY pg_catalog.lower(COALESCE(p.full_name, u.email::TEXT, '')), p.id;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_users(UUID)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_list_users(UUID)
  TO authenticated;

-- CHANGE A ROLE
-- Between collector, site_manager and recycler only.
--   42501  the caller is not an active admin
--   P0002  no such user
--   22023  NULL or 'admin' role, the caller's own account, an admin's
--          account, or nothing would change
CREATE OR REPLACE FUNCTION public.admin_set_user_role(p_user_id UUID, p_role public.user_role)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_admin_id UUID := public.assert_active_admin_for_users();
  v_old public.user_role;
BEGIN
  IF p_role IS NULL OR p_role = 'admin'::public.user_role THEN
    RAISE EXCEPTION 'Choose collector, site manager or recycler'
      USING ERRCODE = '22023';
  END IF;
  IF p_user_id = v_admin_id THEN
    RAISE EXCEPTION 'You cannot change your own role'
      USING ERRCODE = '22023';
  END IF;

  SELECT p.role INTO v_old FROM public.profiles AS p WHERE p.id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_old = 'admin'::public.user_role THEN
    RAISE EXCEPTION 'An administrator''s role cannot be changed here'
      USING ERRCODE = '22023';
  END IF;
  IF v_old = p_role THEN
    RAISE EXCEPTION 'Nothing to change' USING ERRCODE = '22023';
  END IF;

  UPDATE public.profiles SET role = p_role WHERE id = p_user_id;
  INSERT INTO public.user_events (user_id, actor_id, action, old_value, new_value)
  VALUES (p_user_id, v_admin_id, 'role', v_old::TEXT, p_role::TEXT);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_user_role(UUID, public.user_role)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_set_user_role(UUID, public.user_role)
  TO authenticated;

-- DEACTIVATE OR REACTIVATE
--   42501  the caller is not an active admin
--   P0002  no such user
--   22023  NULL flag, the caller's own account, or nothing would change
CREATE OR REPLACE FUNCTION public.admin_set_user_active(p_user_id UUID, p_active BOOLEAN)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_admin_id UUID := public.assert_active_admin_for_users();
  v_old BOOLEAN;
BEGIN
  IF p_active IS NULL THEN
    RAISE EXCEPTION 'Say whether the account is active' USING ERRCODE = '22023';
  END IF;
  IF p_user_id = v_admin_id THEN
    RAISE EXCEPTION 'You cannot deactivate or reactivate your own account'
      USING ERRCODE = '22023';
  END IF;

  SELECT p.is_active INTO v_old FROM public.profiles AS p WHERE p.id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_old = p_active THEN
    RAISE EXCEPTION 'Nothing to change' USING ERRCODE = '22023';
  END IF;

  UPDATE public.profiles SET is_active = p_active WHERE id = p_user_id;
  INSERT INTO public.user_events (user_id, actor_id, action, old_value, new_value)
  VALUES (p_user_id, v_admin_id, 'active', v_old::TEXT, p_active::TEXT);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_user_active(UUID, BOOLEAN)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_set_user_active(UUID, BOOLEAN)
  TO authenticated;

-- SET A PERSON'S GROUPS
-- Replaces the person's user_sites links with exactly p_site_ids (duplicates
-- ignored; an empty array removes every link). Inactive sites may be kept or
-- added: deactivating a site does not unlink anyone (009).
--   42501  the caller is not an active admin
--   P0002  no such user, or an unknown site id
--   22023  NULL array or NULL id, an admin's account, or nothing would change
CREATE OR REPLACE FUNCTION public.admin_set_user_sites(p_user_id UUID, p_site_ids UUID[])
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_admin_id UUID := public.assert_active_admin_for_users();
  v_role public.user_role;
  v_new UUID[];
  v_old UUID[];
BEGIN
  IF p_site_ids IS NULL OR pg_catalog.array_position(p_site_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'Give the list of groups (it may be empty)' USING ERRCODE = '22023';
  END IF;

  SELECT p.role INTO v_role FROM public.profiles AS p WHERE p.id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_role = 'admin'::public.user_role THEN
    RAISE EXCEPTION 'Administrators are not linked to groups' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(pg_catalog.array_agg(DISTINCT x ORDER BY x), '{}'::UUID[]) INTO v_new
  FROM pg_catalog.unnest(p_site_ids) AS x;

  IF EXISTS (
    SELECT 1 FROM pg_catalog.unnest(v_new) AS x
    WHERE NOT EXISTS (SELECT 1 FROM public.sites AS s WHERE s.id = x)
  ) THEN
    RAISE EXCEPTION 'Group not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT COALESCE(pg_catalog.array_agg(us.site_id ORDER BY us.site_id), '{}'::UUID[]) INTO v_old
  FROM public.user_sites AS us
  WHERE us.user_id = p_user_id;

  IF v_old = v_new THEN
    RAISE EXCEPTION 'Nothing to change' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.user_sites AS us
  WHERE us.user_id = p_user_id AND us.site_id <> ALL (v_new);

  INSERT INTO public.user_sites (user_id, site_id, assigned_by)
  SELECT p_user_id, x, v_admin_id
  FROM pg_catalog.unnest(v_new) AS x
  WHERE x <> ALL (v_old);

  INSERT INTO public.user_events (user_id, actor_id, action, old_value, new_value)
  VALUES (p_user_id, v_admin_id, 'sites',
          pg_catalog.array_to_string(v_old, ','), pg_catalog.array_to_string(v_new, ','));
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_user_sites(UUID, UUID[])
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_set_user_sites(UUID, UUID[])
  TO authenticated;
