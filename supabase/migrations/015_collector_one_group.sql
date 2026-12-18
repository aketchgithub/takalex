-- A COLLECTOR HAS EXACTLY ONE GROUP (follow-up to 014, Dec 2026)
--
-- The collector app records every delivery for the collector's one site and
-- refuses to guess when there are none or several (lib/collectorContext.ts;
-- the invitation functions in 003 already give collectors exactly one).
-- admin_set_user_sites() and admin_set_user_role() from 014 could break
-- that rule; these versions keep it:
--   - setting a collector's groups needs exactly one group;
--   - making someone a collector needs them to have exactly one group
--     already (set it first while they have their current role).
-- Everything else in 014 is unchanged.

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
  IF p_role = 'collector'::public.user_role
     AND (SELECT pg_catalog.count(*) FROM public.user_sites AS us WHERE us.user_id = p_user_id) <> 1 THEN
    RAISE EXCEPTION 'A collector needs exactly one group. Set their group first, then change the role.'
      USING ERRCODE = '22023';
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

  IF v_role = 'collector'::public.user_role AND pg_catalog.cardinality(v_new) <> 1 THEN
    RAISE EXCEPTION 'A collector needs exactly one group' USING ERRCODE = '22023';
  END IF;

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
