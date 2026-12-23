-- ACCOUNT DELETION BY ANONYMISATION (Google Play account deletion, Dec 2026)
--
-- People can ask Chemolex to delete their Takalex account (the /privacy and
-- /delete-account pages). Accounts cannot simply be deleted: deliveries,
-- reviews and audit rows refer to the profile (014: "Accounts are never
-- deleted"). Instead an active admin anonymises the account:
--
--   admin_list_users() also returns anonymised_at (when, or NULL)
--   admin_anonymise_user(user)
--     removed   the sign-in (email, phone and password cleared, identities
--               and sessions deleted, banned for good), the name and phone
--               on the profile, the links to groups, the person's
--               invitations and access requests, and the device location
--               on their deliveries
--     kept      the deliveries themselves (material, weights, dates, site,
--               review), shown as "Deleted user", and the audit history
--     recorded  in user_events as action 'anonymised'
--
-- The photos are removed next, by the admin website, because Supabase does
-- not allow deleting storage objects with SQL:
--   admin_anonymised_photo_paths(user)  the photo files still to remove
--                                       (from collection_evidence: no slow
--                                       folder listing)
--   Storage API remove                  the new policy below lets an active
--                                       admin delete objects, but only in
--                                       the folder of an anonymised account
--   admin_forget_removed_photos(user)   deletes the photo rows whose files
--                                       are gone from storage
-- Until the last step the photo rows stay, so "Remove photos" can always
-- finish the job if the website was closed half way.
--
-- An anonymised account can never be changed again (role, groups, active):
-- a trigger on profiles and user_sites refuses it, whoever calls.
-- Administrator accounts are not anonymised here (removed by hand).

-- WHEN AN ACCOUNT WAS ANONYMISED (NULL: a normal account)
ALTER TABLE public.profiles ADD COLUMN anonymised_at TIMESTAMPTZ;

-- user_events gets a fourth action. old_value 'account', new_value
-- 'anonymised' (the CHECK in 014 requires them to differ).
ALTER TABLE public.user_events DROP CONSTRAINT user_events_action_check;
ALTER TABLE public.user_events ADD CONSTRAINT user_events_action_check
  CHECK (action IN ('role', 'active', 'sites', 'anonymised'));

-- AN ANONYMISED ACCOUNT STAYS ANONYMISED
CREATE OR REPLACE FUNCTION public.protect_anonymised_profile()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF OLD.anonymised_at IS NOT NULL THEN
    RAISE EXCEPTION 'This account was deleted and cannot be changed'
      USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

-- Trigger function: no EXECUTE for anyone (not checked when a trigger fires).
REVOKE ALL ON FUNCTION public.protect_anonymised_profile()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER profiles_protect_anonymised
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_anonymised_profile();

CREATE OR REPLACE FUNCTION public.protect_anonymised_user_site()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.profiles AS p
    WHERE p.id = NEW.user_id AND p.anonymised_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'This account was deleted and cannot be changed'
      USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

-- Trigger function: no EXECUTE for anyone (not checked when a trigger fires).
REVOKE ALL ON FUNCTION public.protect_anonymised_user_site()
  FROM PUBLIC, anon, authenticated, service_role;

CREATE TRIGGER user_sites_protect_anonymised
  BEFORE INSERT OR UPDATE ON public.user_sites
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_anonymised_user_site();

-- DELIVERY LOCATIONS CAN BE CLEARED, AND ONLY BY ANONYMISATION
-- Same rules as 001, with one exception: while admin_anonymise_user() runs
-- for this delivery's collector (a transaction-local setting it sets), the
-- three device location columns may be set to NULL, on any status, and
-- nothing else may change. Clients have no UPDATE on collection_logs, and
-- the setting lasts only until the end of that function's transaction.
CREATE OR REPLACE FUNCTION public.protect_collection_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF pg_catalog.current_setting('takalex.anonymise_collector', true) = OLD.collector_id::TEXT
    AND NEW.device_latitude IS NULL
    AND NEW.device_longitude IS NULL
    AND NEW.device_accuracy_m IS NULL
    AND (pg_catalog.to_jsonb(NEW) - ARRAY['device_latitude', 'device_longitude', 'device_accuracy_m'])
      = (pg_catalog.to_jsonb(OLD) - ARRAY['device_latitude', 'device_longitude', 'device_accuracy_m'])
  THEN
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.client_record_id IS DISTINCT FROM OLD.client_record_id
    OR NEW.collector_id IS DISTINCT FROM OLD.collector_id
    OR NEW.site_id IS DISTINCT FROM OLD.site_id
    OR NEW.material_code IS DISTINCT FROM OLD.material_code
    OR NEW.reported_weight_kg IS DISTINCT FROM OLD.reported_weight_kg
    OR NEW.captured_at IS DISTINCT FROM OLD.captured_at
    OR NEW.device_latitude IS DISTINCT FROM OLD.device_latitude
    OR NEW.device_longitude IS DISTINCT FROM OLD.device_longitude
    OR NEW.device_accuracy_m IS DISTINCT FROM OLD.device_accuracy_m
    OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  THEN
    RAISE EXCEPTION 'Submitted collection details cannot be changed';
  END IF;

  IF OLD.status <> 'pending'::public.collection_status THEN
    RAISE EXCEPTION 'Reviewed collections cannot be changed';
  END IF;

  RETURN NEW;
END;
$$;

-- Trigger function: no EXECUTE for anyone (not checked when a trigger fires).
REVOKE ALL ON FUNCTION public.protect_collection_update()
  FROM PUBLIC, anon, authenticated, service_role;

-- ANONYMISE AN ACCOUNT
--   42501  the caller is not an active admin
--   P0002  no such user
--   22023  the caller's own account, an administrator's account, or an
--          account that is already anonymised
CREATE OR REPLACE FUNCTION public.admin_anonymise_user(p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_admin_id UUID := public.assert_active_admin_for_users();
  v_profile public.profiles%ROWTYPE;
  v_email TEXT;
  v_phones TEXT[];
BEGIN
  IF p_user_id = v_admin_id THEN
    RAISE EXCEPTION 'You cannot delete your own account here'
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_profile FROM public.profiles AS p WHERE p.id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_profile.role = 'admin'::public.user_role THEN
    RAISE EXCEPTION 'Administrator accounts cannot be deleted here'
      USING ERRCODE = '22023';
  END IF;
  IF v_profile.anonymised_at IS NOT NULL THEN
    RAISE EXCEPTION 'This account was already deleted' USING ERRCODE = '22023';
  END IF;

  SELECT u.email::TEXT INTO v_email FROM auth.users AS u WHERE u.id = p_user_id FOR UPDATE;
  -- Phone numbers to match access requests by: the last 9 digits of the
  -- profile's and the sign-in's number (07XX..., +2547XX... and 2547XX...
  -- all end the same), only when there are at least 9.
  SELECT COALESCE(pg_catalog.array_agg(DISTINCT pg_catalog.right(d, 9)), '{}')
  INTO v_phones
  FROM (
    SELECT pg_catalog.regexp_replace(x, '[^0-9]', '', 'g') AS d
    FROM pg_catalog.unnest(ARRAY[
      v_profile.phone,
      (SELECT u.phone::TEXT FROM auth.users AS u WHERE u.id = p_user_id)
    ]) AS x
    WHERE x IS NOT NULL
  ) AS digits
  WHERE pg_catalog.length(d) >= 9;

  -- Device locations on their deliveries and in the submission audit rows.
  PERFORM pg_catalog.set_config('takalex.anonymise_collector', p_user_id::TEXT, true);
  UPDATE public.collection_logs AS c
  SET device_latitude = NULL, device_longitude = NULL, device_accuracy_m = NULL
  WHERE c.collector_id = p_user_id
    AND (c.device_latitude IS NOT NULL OR c.device_longitude IS NOT NULL OR c.device_accuracy_m IS NOT NULL);
  PERFORM pg_catalog.set_config('takalex.anonymise_collector', '', true);

  UPDATE public.collection_events AS ev
  SET details = ev.details - ARRAY['device_latitude', 'device_longitude', 'device_accuracy_m']
  FROM public.collection_logs AS c
  WHERE ev.collection_id = c.id
    AND c.collector_id = p_user_id
    AND ev.details ?| ARRAY['device_latitude', 'device_longitude', 'device_accuracy_m'];

  -- Their access requests (by email or phone) and invitations.
  DELETE FROM public.access_requests AS r
  WHERE (v_email IS NOT NULL AND pg_catalog.lower(pg_catalog.btrim(r.email)) = pg_catalog.lower(pg_catalog.btrim(v_email)))
     OR (r.phone IS NOT NULL
         AND pg_catalog.right(pg_catalog.regexp_replace(r.phone, '[^0-9]', '', 'g'), 9) = ANY (v_phones));
  DELETE FROM public.invitations AS i WHERE i.auth_user_id = p_user_id;

  -- Links to groups.
  DELETE FROM public.user_sites AS us WHERE us.user_id = p_user_id;

  -- The sign-in: no email, phone or password left, and banned for good.
  -- (sync_auth_user_profile copies the cleared phone to the profile.)
  UPDATE auth.users AS u
  SET email = 'deleted-' || u.id::TEXT || '@deleted.invalid',
      phone = NULL,
      encrypted_password = NULL,
      raw_user_meta_data = '{}'::JSONB,
      banned_until = 'infinity'::TIMESTAMPTZ
  WHERE u.id = p_user_id;
  DELETE FROM auth.identities AS i WHERE i.user_id = p_user_id;
  DELETE FROM auth.sessions AS s WHERE s.user_id = p_user_id;

  -- The profile, last: after this it cannot change again.
  UPDATE public.profiles
  SET full_name = 'Deleted user', phone = NULL, is_active = false, anonymised_at = pg_catalog.now()
  WHERE id = p_user_id;

  INSERT INTO public.user_events (user_id, actor_id, action, old_value, new_value)
  VALUES (p_user_id, v_admin_id, 'anonymised', 'account', 'anonymised');
END;
$$;

REVOKE ALL ON FUNCTION public.admin_anonymise_user(UUID)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_anonymise_user(UUID)
  TO authenticated;

-- LIST USERS, NOW WITH anonymised_at
-- Same as 014, plus when the account was anonymised (NULL for a normal
-- account), so the admin website can show it as deleted. The return type
-- changes, so the function is dropped and created again with the same
-- signature and grants.
DROP FUNCTION public.admin_list_users(UUID);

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
  deliveries_reviewed BIGINT,
  anonymised_at TIMESTAMPTZ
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
    (SELECT pg_catalog.count(*) FROM public.collection_logs AS c WHERE c.verified_by = p.id),
    p.anonymised_at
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

-- PHOTOS OF AN ANONYMISED ACCOUNT
-- The storage paths of the photos of an anonymised account's deliveries
-- that still have a photo row, oldest first.
--   42501  the caller is not an active admin
--   P0002  no such user
--   22023  the account is not anonymised
CREATE OR REPLACE FUNCTION public.admin_anonymised_photo_paths(p_user_id UUID)
RETURNS SETOF TEXT
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_anonymised_at TIMESTAMPTZ;
BEGIN
  PERFORM public.assert_active_admin_for_users();
  SELECT p.anonymised_at INTO v_anonymised_at FROM public.profiles AS p WHERE p.id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_anonymised_at IS NULL THEN
    RAISE EXCEPTION 'This account is not deleted' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT e.storage_path
  FROM public.collection_evidence AS e
  JOIN public.collection_logs AS c ON c.id = e.collection_id
  WHERE c.collector_id = p_user_id
  ORDER BY e.uploaded_at, e.storage_path;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_anonymised_photo_paths(UUID)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_anonymised_photo_paths(UUID)
  TO authenticated;

-- After the files are removed through Storage: deletes the photo rows of an
-- anonymised account whose file is no longer in the bucket, and returns how
-- many. A row whose file is still there is kept, so it is retried.
--   42501  the caller is not an active admin
--   P0002  no such user
--   22023  the account is not anonymised
CREATE OR REPLACE FUNCTION public.admin_forget_removed_photos(p_user_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_anonymised_at TIMESTAMPTZ;
  v_count INTEGER;
BEGIN
  PERFORM public.assert_active_admin_for_users();
  SELECT p.anonymised_at INTO v_anonymised_at FROM public.profiles AS p WHERE p.id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'User not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_anonymised_at IS NULL THEN
    RAISE EXCEPTION 'This account is not deleted' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.collection_evidence AS e
  USING public.collection_logs AS c
  WHERE e.collection_id = c.id
    AND c.collector_id = p_user_id
    AND NOT EXISTS (
      SELECT 1 FROM storage.objects AS o
      WHERE o.bucket_id = 'collection-evidence' AND o.name = e.storage_path
    );
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_forget_removed_photos(UUID)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_forget_removed_photos(UUID)
  TO authenticated;

-- PHOTO FILES OF ANONYMISED ACCOUNTS
-- An active admin may delete objects in the collection-evidence bucket, but
-- only in the folder ({collector_uid}/...) of an anonymised account. Every
-- other object still cannot be deleted by any client (006). The Storage API
-- also needs SELECT on the object, which admins have through
-- collection_evidence_objects_select (can_review_site).
CREATE POLICY collection_evidence_objects_delete_anonymised
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'collection-evidence'
    AND public.is_active_admin()
    AND EXISTS (
      SELECT 1
      FROM public.profiles AS p
      WHERE p.id::TEXT = split_part(objects.name, '/', 1)
        AND p.anonymised_at IS NOT NULL
    )
  );
