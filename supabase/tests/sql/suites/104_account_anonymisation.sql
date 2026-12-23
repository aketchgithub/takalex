-- ACCOUNT ANONYMISATION (migration 020): admin_anonymise_user() removes a
-- person's sign-in, name, phone, groups, invitations, access requests and
-- delivery locations, keeps their deliveries and reviews, records it, and
-- the account can never change again. Only an active admin, never for
-- themselves or another admin. Photos: admin_anonymised_photo_paths() lists
-- the files, an active admin may delete objects only in an anonymised
-- account's folder, and admin_forget_removed_photos() then deletes the photo
-- rows whose files are gone.
SET client_min_messages = notice;

DO $$ BEGIN
  PERFORM t.mkuser('admin', 'admin@example.test', true);
  PERFORM public.bootstrap_first_admin('admin@example.test');
  PERFORM t.mkuser('admin2', 'admin2@example.test', true);
  PERFORM t.set_profile(t.id('admin2'), 'admin', true);
  PERFORM t.mkuser('admin_off', 'adminoff@example.test', true);
  PERFORM t.set_profile(t.id('admin_off'), 'admin', false);
  PERFORM t.mkuser('c1', 'c1@example.test', true);       -- the person deleted
  PERFORM t.set_profile(t.id('c1'), 'collector', true);
  PERFORM t.assign(t.id('c1'), t.site(1));
  PERFORM t.mkuser('c2', 'c2@example.test', true);       -- another collector, untouched
  PERFORM t.set_profile(t.id('c2'), 'collector', true);
  PERFORM t.assign(t.id('c2'), t.site(1));
  PERFORM t.mkuser('m1', 'm1@example.test', true);       -- reviews c1's deliveries
  PERFORM t.set_profile(t.id('m1'), 'site_manager', true);
  PERFORM t.assign(t.id('m1'), t.site(1));
  PERFORM t.as_owner(format($q$
    UPDATE auth.users SET phone = '254712345678', encrypted_password = 'hash',
      raw_user_meta_data = '{"full_name":"Collector One"}' WHERE id = %L;
    UPDATE public.profiles SET full_name = 'Collector One' WHERE id = %L;
    INSERT INTO auth.identities (user_id, identity_data) VALUES (%L, '{"email":"c1@example.test"}');
    INSERT INTO auth.sessions (user_id) VALUES (%L);
    INSERT INTO auth.identities (user_id) VALUES (%L);
    INSERT INTO auth.sessions (user_id) VALUES (%L);
  $q$, t.id('c1'), t.id('c1'), t.id('c1'), t.id('c1'), t.id('c2'), t.id('c2')));
END $$;

-- A delivery by p_user with a device location and a load photo (object +
-- evidence row). Returns the delivery id.
CREATE FUNCTION t.a_delivery(p_key TEXT, p_user TEXT) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE v_rec UUID := gen_random_uuid(); v_id UUID; v_path TEXT;
BEGIN
  PERFORM t.as_user(t.id(p_user));
  INSERT INTO public.collection_logs (client_record_id, site_id, material_code, reported_weight_kg,
                                      device_latitude, device_longitude, device_accuracy_m)
  VALUES (v_rec, t.site(1), 'PET', 5, -1.2921, 36.8219, 12.5);
  PERFORM t.become('postgres');
  SELECT id INTO STRICT v_id FROM public.collection_logs WHERE client_record_id = v_rec;
  v_path := t.put_object(t.evidence_path(t.id(p_user), v_rec));
  PERFORM t.as_user(t.id(p_user));
  INSERT INTO public.collection_evidence (collection_id, storage_path, content_type)
  VALUES (v_id, v_path, 'image/jpeg');
  PERFORM t.become('postgres');
  RETURN t.put(p_key, v_id);
END $$;

-- 'ok', or SQLSTATE and message, for p_sql run as p_user.
CREATE FUNCTION t.try_as(p_user UUID, p_sql TEXT) RETURNS TEXT
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    IF p_user IS NULL THEN PERFORM t.become('anon'); ELSE PERFORM t.as_user(p_user); END IF;
    EXECUTE p_sql;
    PERFORM t.become('postgres');
    RETURN 'ok';
  EXCEPTION WHEN OTHERS THEN
    PERFORM t.become('postgres');
    RETURN SQLSTATE || ' ' || SQLERRM;
  END;
END $$;

DO $$ BEGIN
  PERFORM t.a_delivery('d_pending', 'c1');
  PERFORM t.a_delivery('d_approved', 'c1');
  PERFORM t.a_delivery('d_other', 'c2');
  PERFORM t.as_user(t.id('m1'));
  PERFORM public.review_collection(t.id('d_approved'), true, '[{"material_code":"PET","weight_kg":4.5}]', NULL);
  PERFORM t.become('postgres');
  -- c1's access request (matched by phone in another format), someone else's, and c1's invitation.
  INSERT INTO public.access_requests (full_name, email, phone, role, site_id)
  VALUES ('Collector One', NULL, '0712 345 678', 'collector', t.site(1)),
         ('Someone Else', 'else@example.test', '+254 799 000 111', 'collector', t.site(1));
  INSERT INTO public.invitations (auth_user_id, email, invited_by, role, code_hash, expires_at)
  VALUES (t.id('c1'), 'c1@example.test', t.id('admin'), 'collector', repeat('a', 64), now() + interval '7 days');
END $$;

-- 1: only an active admin may anonymise, and never themselves or an admin
DO $$
DECLARE u TEXT; r TEXT;
BEGIN
  FOREACH u IN ARRAY ARRAY['admin_off', 'c2', 'm1'] LOOP
    r := t.try_as(t.id(u), format('SELECT public.admin_anonymise_user(%L)', t.id('c1')));
    ASSERT r LIKE '42501 %', u || ': ' || r;
  END LOOP;
  r := t.try_as(NULL, format('SELECT public.admin_anonymise_user(%L)', t.id('c1')));
  ASSERT r LIKE '42501 %', 'anon: ' || r;
  r := t.try_as(t.id('admin'), format('SELECT public.admin_anonymise_user(%L)', t.id('admin')));
  ASSERT r LIKE '22023 %', 'self: ' || r;
  r := t.try_as(t.id('admin'), format('SELECT public.admin_anonymise_user(%L)', t.id('admin2')));
  ASSERT r LIKE '22023 %', 'other admin: ' || r;
  r := t.try_as(t.id('admin'), format('SELECT public.admin_anonymise_user(%L)', gen_random_uuid()));
  ASSERT r LIKE 'P0002 %', 'unknown: ' || r;
  ASSERT (SELECT anonymised_at FROM public.profiles WHERE id = t.id('c1')) IS NULL;
  ASSERT (SELECT count(*) FROM public.user_events WHERE action = 'anonymised') = 0;
  PERFORM t.pass('admin_anonymise_user: active admins only (42501), never themselves or an admin (22023), unknown user P0002');
END $$;

-- 2: an admin anonymises c1: personal data gone, deliveries kept, recorded
DO $$
DECLARE p public.profiles; u RECORD; e public.user_events;
BEGIN
  PERFORM t.as_user(t.id('admin'));
  PERFORM public.admin_anonymise_user(t.id('c1'));
  PERFORM t.become('postgres');

  SELECT * INTO STRICT p FROM public.profiles WHERE id = t.id('c1');
  ASSERT p.full_name = 'Deleted user' AND p.phone IS NULL AND NOT p.is_active AND p.anonymised_at IS NOT NULL,
    'profile ' || to_jsonb(p)::text;
  ASSERT p.role = 'collector', 'role kept';

  SELECT * INTO STRICT u FROM auth.users WHERE id = t.id('c1');
  ASSERT u.email = 'deleted-' || t.id('c1') || '@deleted.invalid', 'email ' || u.email;
  ASSERT u.phone IS NULL AND u.encrypted_password IS NULL AND u.raw_user_meta_data = '{}'::jsonb;
  ASSERT u.banned_until = 'infinity'::timestamptz;
  ASSERT NOT EXISTS (SELECT 1 FROM auth.identities WHERE user_id = t.id('c1'));
  ASSERT NOT EXISTS (SELECT 1 FROM auth.sessions WHERE user_id = t.id('c1'));

  ASSERT t.sites_of(t.id('c1')) = '{}';
  ASSERT NOT EXISTS (SELECT 1 FROM public.invitations WHERE auth_user_id = t.id('c1'));
  ASSERT NOT EXISTS (SELECT 1 FROM public.access_requests WHERE full_name = 'Collector One'), 'request by phone';

  ASSERT (SELECT count(*) FROM public.collection_logs WHERE collector_id = t.id('c1')) = 2, 'deliveries kept';
  ASSERT (SELECT status FROM public.collection_logs WHERE id = t.id('d_approved')) = 'approved';
  ASSERT (SELECT verified_weight_kg FROM public.collection_logs WHERE id = t.id('d_approved')) = 4.5;
  ASSERT NOT EXISTS (SELECT 1 FROM public.collection_logs WHERE collector_id = t.id('c1')
                     AND (device_latitude IS NOT NULL OR device_longitude IS NOT NULL OR device_accuracy_m IS NOT NULL)),
    'locations cleared';
  ASSERT NOT EXISTS (SELECT 1 FROM public.collection_events ev JOIN public.collection_logs c ON c.id = ev.collection_id
                     WHERE c.collector_id = t.id('c1') AND ev.details ?| ARRAY['device_latitude','device_longitude','device_accuracy_m']),
    'event locations cleared';
  ASSERT (SELECT count(*) FROM public.collection_events ev JOIN public.collection_logs c ON c.id = ev.collection_id
          WHERE c.collector_id = t.id('c1')) = 3, 'audit rows kept (2 submitted + 1 approved)';
  ASSERT (SELECT count(*) FROM public.collection_evidence ev JOIN public.collection_logs c ON c.id = ev.collection_id
          WHERE c.collector_id = t.id('c1')) = 2, 'photo rows kept until the files are removed';

  PERFORM t.as_user(t.id('admin'));
  ASSERT (SELECT anonymised_at FROM public.admin_list_users(t.id('c1'))) = p.anonymised_at, 'listed as anonymised';
  ASSERT (SELECT anonymised_at FROM public.admin_list_users(t.id('c2'))) IS NULL, 'others not';
  PERFORM t.become('postgres');

  SELECT * INTO STRICT e FROM public.user_events WHERE user_id = t.id('c1') AND action = 'anonymised';
  ASSERT e.actor_id = t.id('admin') AND e.old_value = 'account' AND e.new_value = 'anonymised';
  PERFORM t.pass('anonymising removes sign-in, name, phone, groups, invitations, requests and locations; keeps deliveries and (for now) photo rows; recorded; listed with anonymised_at');
END $$;

-- 3: everyone else is untouched
DO $$
DECLARE c public.collection_logs;
BEGIN
  ASSERT (SELECT full_name FROM public.profiles WHERE id = t.id('c2')) IS DISTINCT FROM 'Deleted user';
  ASSERT (SELECT is_active FROM public.profiles WHERE id = t.id('c2'));
  ASSERT (SELECT email FROM auth.users WHERE id = t.id('c2')) = 'c2@example.test';
  ASSERT EXISTS (SELECT 1 FROM auth.identities WHERE user_id = t.id('c2'));
  ASSERT EXISTS (SELECT 1 FROM auth.sessions WHERE user_id = t.id('c2'));
  ASSERT t.sites_of(t.id('c2')) = ARRAY[t.site(1)];
  SELECT * INTO STRICT c FROM public.collection_logs WHERE id = t.id('d_other');
  ASSERT c.device_latitude = -1.2921 AND c.device_longitude = 36.8219 AND c.device_accuracy_m = 12.5;
  ASSERT EXISTS (SELECT 1 FROM public.collection_evidence WHERE collection_id = t.id('d_other'));
  ASSERT EXISTS (SELECT 1 FROM public.access_requests WHERE email = 'else@example.test');
  ASSERT (SELECT is_active FROM public.profiles WHERE id = t.id('m1'));
  PERFORM t.pass('other people, their deliveries, photos, locations and requests are untouched');
END $$;

-- 4: an anonymised account can never change again, whoever tries
DO $$
DECLARE r TEXT;
BEGIN
  r := t.try_as(t.id('admin'), format('SELECT public.admin_anonymise_user(%L)', t.id('c1')));
  ASSERT r LIKE '22023 %', 'twice: ' || r;
  r := t.try_as(t.id('admin'), format('SELECT public.admin_set_user_active(%L, true)', t.id('c1')));
  ASSERT r LIKE '22023 %', 'reactivate: ' || r;
  r := t.try_as(t.id('admin'), format('SELECT public.admin_set_user_role(%L, ''site_manager'')', t.id('c1')));
  ASSERT r LIKE '22023 %', 'role: ' || r;
  r := t.try_as(t.id('admin'), format('SELECT public.admin_set_user_sites(%L, ARRAY[%L]::uuid[])', t.id('c1'), t.site(2)));
  ASSERT r LIKE '22023 %', 'sites: ' || r;
  BEGIN
    UPDATE public.profiles SET full_name = 'Back again' WHERE id = t.id('c1');
    ASSERT false, 'owner update allowed';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  BEGIN
    INSERT INTO public.user_sites (user_id, site_id) VALUES (t.id('c1'), t.site(2));
    ASSERT false, 'owner link allowed';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  ASSERT (SELECT full_name FROM public.profiles WHERE id = t.id('c1')) = 'Deleted user';
  ASSERT (SELECT count(*) FROM public.user_events WHERE user_id = t.id('c1')) = 1;
  PERFORM t.pass('an anonymised account cannot be anonymised again, reactivated, given a role or groups, or edited even by the owner');
END $$;

-- 5: locations stay protected outside anonymisation
DO $$
BEGIN
  BEGIN
    UPDATE public.collection_logs SET device_latitude = NULL, device_longitude = NULL, device_accuracy_m = NULL
    WHERE id = t.id('d_other');
    ASSERT false, 'location cleared without anonymisation';
  EXCEPTION WHEN raise_exception THEN NULL;
  END;
  PERFORM set_config('takalex.anonymise_collector', t.id('c2')::text, true);
  BEGIN
    UPDATE public.collection_logs SET device_latitude = NULL, device_longitude = NULL, device_accuracy_m = NULL,
      reported_weight_kg = 99 WHERE id = t.id('d_other');
    ASSERT false, 'other column changed with the location';
  EXCEPTION WHEN raise_exception THEN NULL;
  END;
  PERFORM set_config('takalex.anonymise_collector', '', true);
  ASSERT (SELECT device_latitude FROM public.collection_logs WHERE id = t.id('d_other')) = -1.2921;
  ASSERT (SELECT reported_weight_kg FROM public.collection_logs WHERE id = t.id('d_other')) = 5;
  PERFORM t.pass('delivery locations cannot be cleared except by anonymisation, and nothing else changes with them');
END $$;

-- 6: the photo paths to remove: active admins only, anonymised accounts only
DO $$
DECLARE r TEXT; v_paths TEXT[]; n INTEGER;
BEGIN
  PERFORM t.as_user(t.id('admin'));
  SELECT array_agg(p) INTO v_paths FROM public.admin_anonymised_photo_paths(t.id('c1')) AS p;
  PERFORM t.become('postgres');
  ASSERT array_length(v_paths, 1) = 2, 'paths ' || COALESCE(v_paths::text, '<none>');
  ASSERT (SELECT bool_and(split_part(p, '/', 1) = t.id('c1')::text) FROM unnest(v_paths) AS p);

  FOREACH r IN ARRAY ARRAY['admin_off', 'c2', 'm1'] LOOP
    ASSERT t.try_as(t.id(r), format('SELECT public.admin_anonymised_photo_paths(%L)', t.id('c1'))) LIKE '42501 %', r;
    ASSERT t.try_as(t.id(r), format('SELECT public.admin_forget_removed_photos(%L)', t.id('c1'))) LIKE '42501 %', r;
  END LOOP;
  r := t.try_as(t.id('admin'), format('SELECT public.admin_anonymised_photo_paths(%L)', t.id('c2')));
  ASSERT r LIKE '22023 %', 'not deleted: ' || r;
  r := t.try_as(t.id('admin'), format('SELECT public.admin_forget_removed_photos(%L)', t.id('c2')));
  ASSERT r LIKE '22023 %', 'not deleted: ' || r;
  r := t.try_as(t.id('admin'), format('SELECT public.admin_forget_removed_photos(%L)', gen_random_uuid()));
  ASSERT r LIKE 'P0002 %', 'unknown: ' || r;

  -- Files still there: nothing is forgotten.
  PERFORM t.as_user(t.id('admin'));
  n := public.admin_forget_removed_photos(t.id('c1'));
  PERFORM t.become('postgres');
  ASSERT n = 0, 'forgot ' || n;
  PERFORM t.pass('admin_anonymised_photo_paths lists an anonymised account''s photos; both photo functions are for active admins and deleted accounts only; rows stay while files exist');
END $$;

-- 7: photo files: only an active admin, and only in an anonymised account's folder; then the rows go
DO $$
DECLARE n BIGINT; u TEXT;
BEGIN
  FOREACH u IN ARRAY ARRAY['c1', 'c2', 'm1', 'admin_off'] LOOP
    PERFORM t.as_user(t.id(u));
    DELETE FROM storage.objects WHERE bucket_id = 'collection-evidence';
    GET DIAGNOSTICS n = ROW_COUNT;
    PERFORM t.become('postgres');
    ASSERT n = 0, u || ' deleted ' || n;
  END LOOP;

  PERFORM t.as_user(t.id('admin'));
  DELETE FROM storage.objects WHERE bucket_id = 'collection-evidence';
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM t.become('postgres');
  ASSERT n = 2, 'admin deleted ' || n;
  ASSERT NOT EXISTS (SELECT 1 FROM storage.objects WHERE split_part(name, '/', 1) = t.id('c1')::text);
  ASSERT (SELECT count(*) FROM storage.objects WHERE split_part(name, '/', 1) = t.id('c2')::text) = 1, 'c2 photo kept';

  PERFORM t.as_user(t.id('admin'));
  n := public.admin_forget_removed_photos(t.id('c1'));
  PERFORM t.become('postgres');
  ASSERT n = 2, 'forgot ' || n;
  ASSERT NOT EXISTS (SELECT 1 FROM public.collection_evidence ev JOIN public.collection_logs c ON c.id = ev.collection_id
                     WHERE c.collector_id = t.id('c1')), 'photo rows removed';
  ASSERT EXISTS (SELECT 1 FROM public.collection_evidence WHERE collection_id = t.id('d_other')), 'c2 row kept';
  PERFORM t.pass('an active admin can delete photo files only in an anonymised account''s folder; nobody else can delete any; then the photo rows are forgotten');
END $$;
