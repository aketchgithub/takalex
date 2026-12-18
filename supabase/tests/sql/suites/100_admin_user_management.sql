-- ADMIN USER MANAGEMENT (migrations 014 and 015): admin_list_users(),
-- admin_set_user_role(), admin_set_user_active(), admin_set_user_sites().
-- Active admins only; admins are never made or unmade; nobody changes their
-- own role or access; every change and nothing else lands in user_events.
SET client_min_messages = notice;

DO $$ BEGIN
  PERFORM t.mkuser('admin', 'admin@example.test', true);
  PERFORM public.bootstrap_first_admin('admin@example.test');
  PERFORM t.mkuser('admin2', 'admin2@example.test', true);      -- second active admin
  PERFORM t.set_profile(t.id('admin2'), 'admin', true);
  PERFORM t.mkuser('admin_off', 'adminoff@example.test', true); -- inactive admin
  PERFORM t.set_profile(t.id('admin_off'), 'admin', false);
  PERFORM t.mkuser('c1', 'c1@example.test', true);              -- collector, site 1
  PERFORM t.set_profile(t.id('c1'), 'collector', true);
  PERFORM t.assign(t.id('c1'), t.site(1));
  PERFORM t.mkuser('m1', 'm1@example.test', true);              -- manager
  PERFORM t.set_profile(t.id('m1'), 'site_manager', true);
  PERFORM t.mkuser('r1', 'r1@example.test', true);              -- recycler
  PERFORM t.set_profile(t.id('r1'), 'recycler', true);
  PERFORM t.as_owner(format(
    $q$UPDATE public.profiles SET full_name = 'Collector One', phone = '+254700000001' WHERE id = %L$q$, t.id('c1')));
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

CREATE FUNCTION t.event_count() RETURNS BIGINT
LANGUAGE sql AS $$ SELECT count(*) FROM public.user_events $$;

CREATE FUNCTION t.role_of(p_user UUID) RETURNS TEXT
LANGUAGE sql AS $$ SELECT role::TEXT FROM public.profiles WHERE id = p_user $$;

CREATE FUNCTION t.active_of(p_user UUID) RETURNS BOOLEAN
LANGUAGE sql AS $$ SELECT is_active FROM public.profiles WHERE id = p_user $$;

-- 1: an active admin lists everyone, with email, phone, role, groups and counts
DO $$
DECLARE n BIGINT; v RECORD;
BEGIN
  PERFORM t.as_user(t.id('admin'));
  SELECT count(*) INTO n FROM public.admin_list_users();
  PERFORM t.become('postgres');
  ASSERT n = (SELECT count(*) FROM public.profiles), 'listed ' || n;

  PERFORM t.as_user(t.id('admin'));
  SELECT * INTO STRICT v FROM public.admin_list_users(t.id('c1'));
  PERFORM t.become('postgres');
  ASSERT v.full_name = 'Collector One' AND v.email = 'c1@example.test' AND v.phone = '+254700000001';
  ASSERT v.role = 'collector' AND v.is_active AND v.created_at IS NOT NULL;
  ASSERT v.site_ids = ARRAY[t.site(1)], 'sites ' || v.site_ids::TEXT;
  ASSERT array_length(v.site_names, 1) = 1;
  ASSERT v.deliveries_recorded = 0 AND v.deliveries_reviewed = 0;

  PERFORM t.as_user(t.id('admin'));
  SELECT count(*) INTO n FROM public.admin_list_users(gen_random_uuid());
  PERFORM t.become('postgres');
  ASSERT n = 0;
  PERFORM t.pass('admin_list_users: everyone, or one person, with email, phone, role, groups and delivery counts');
END $$;

-- 2: nobody else may list users
DO $$
DECLARE u TEXT; r TEXT;
BEGIN
  FOREACH u IN ARRAY ARRAY['admin_off', 'c1', 'm1', 'r1'] LOOP
    r := t.try_as(t.id(u), 'SELECT * FROM public.admin_list_users()');
    ASSERT r LIKE '42501 %', u || ': ' || r;
  END LOOP;
  r := t.try_as(NULL, 'SELECT * FROM public.admin_list_users()');
  ASSERT r LIKE '42501 %', 'anon: ' || r;
  PERFORM t.pass('admin_list_users: inactive admins, collectors, managers, recyclers and anon are refused');
END $$;

-- 3: an admin changes roles between collector, site manager and recycler
DO $$
DECLARE e public.user_events;
BEGIN
  ASSERT t.try_as(t.id('admin'), format('SELECT public.admin_set_user_role(%L, %L)', t.id('c1'), 'site_manager')) = 'ok';
  ASSERT t.role_of(t.id('c1')) = 'site_manager';
  SELECT * INTO STRICT e FROM public.user_events WHERE user_id = t.id('c1');
  ASSERT e.actor_id = t.id('admin') AND e.action = 'role' AND e.old_value = 'collector' AND e.new_value = 'site_manager';
  ASSERT t.try_as(t.id('admin'), format('SELECT public.admin_set_user_role(%L, %L)', t.id('c1'), 'recycler')) = 'ok';
  ASSERT t.try_as(t.id('admin'), format('SELECT public.admin_set_user_role(%L, %L)', t.id('c1'), 'collector')) = 'ok';
  ASSERT t.role_of(t.id('c1')) = 'collector';
  ASSERT t.event_count() = 3;
  PERFORM t.pass('admin_set_user_role: changes collector, site manager and recycler, one event each');
END $$;

-- 4: role refusals record nothing and change nothing
DO $$
DECLARE r TEXT; n0 BIGINT := t.event_count();
BEGIN
  r := t.try_as(t.id('admin'), format('SELECT public.admin_set_user_role(%L, %L)', t.id('c1'), 'admin'));
  ASSERT r LIKE '22023 %', 'make admin: ' || r;
  r := t.try_as(t.id('admin'), format('SELECT public.admin_set_user_role(%L, NULL)', t.id('c1')));
  ASSERT r LIKE '22023 %', 'null: ' || r;
  r := t.try_as(t.id('admin'), format('SELECT public.admin_set_user_role(%L, %L)', t.id('admin'), 'collector'));
  ASSERT r LIKE '22023 %', 'self: ' || r;
  r := t.try_as(t.id('admin'), format('SELECT public.admin_set_user_role(%L, %L)', t.id('admin2'), 'collector'));
  ASSERT r LIKE '22023 %', 'other admin: ' || r;
  r := t.try_as(t.id('admin'), format('SELECT public.admin_set_user_role(%L, %L)', t.id('c1'), 'collector'));
  ASSERT r LIKE '22023 %', 'no change: ' || r;
  r := t.try_as(t.id('admin'), format('SELECT public.admin_set_user_role(%L, %L)', gen_random_uuid(), 'collector'));
  ASSERT r LIKE 'P0002 %', 'unknown: ' || r;
  r := t.try_as(t.id('m1'), format('SELECT public.admin_set_user_role(%L, %L)', t.id('c1'), 'recycler'));
  ASSERT r LIKE '42501 %', 'manager: ' || r;
  r := t.try_as(t.id('admin_off'), format('SELECT public.admin_set_user_role(%L, %L)', t.id('c1'), 'recycler'));
  ASSERT r LIKE '42501 %', 'inactive admin: ' || r;
  r := t.try_as(NULL, format('SELECT public.admin_set_user_role(%L, %L)', t.id('c1'), 'recycler'));
  ASSERT r LIKE '42501 %', 'anon: ' || r;
  ASSERT t.role_of(t.id('c1')) = 'collector' AND t.role_of(t.id('admin2')) = 'admin';
  ASSERT t.event_count() = n0;
  PERFORM t.pass('admin_set_user_role: admin role, NULL, own account, another admin, no change (22023), unknown user (P0002) and non-admins (42501) are refused and record nothing');
END $$;

-- 5: deactivating removes access at once; reactivating restores it
DO $$
DECLARE n BIGINT; e public.user_events;
BEGIN
  ASSERT t.try_as(t.id('admin'), format('SELECT public.admin_set_user_active(%L, false)', t.id('c1'))) = 'ok';
  ASSERT NOT t.active_of(t.id('c1'));
  SELECT * INTO STRICT e FROM public.user_events WHERE user_id = t.id('c1') AND action = 'active';
  ASSERT e.old_value = 'true' AND e.new_value = 'false' AND e.actor_id = t.id('admin');
  PERFORM t.as_user(t.id('c1'));
  SELECT count(*) INTO n FROM public.sites;
  PERFORM t.become('postgres');
  ASSERT n = 0, 'deactivated collector reads ' || n || ' sites';

  ASSERT t.try_as(t.id('admin'), format('SELECT public.admin_set_user_active(%L, true)', t.id('c1'))) = 'ok';
  PERFORM t.as_user(t.id('c1'));
  SELECT count(*) INTO n FROM public.sites;
  PERFORM t.become('postgres');
  ASSERT n = 1, 'reactivated collector reads ' || n || ' sites';

  -- another admin may be deactivated (the caller stays active)
  ASSERT t.try_as(t.id('admin'), format('SELECT public.admin_set_user_active(%L, false)', t.id('admin2'))) = 'ok';
  ASSERT t.try_as(t.id('admin'), format('SELECT public.admin_set_user_active(%L, true)', t.id('admin2'))) = 'ok';
  PERFORM t.pass('admin_set_user_active: deactivating removes access at once, reactivating restores it, each recorded');
END $$;

-- 6: access refusals record nothing; there is always an active admin
DO $$
DECLARE r TEXT; n0 BIGINT := t.event_count();
BEGIN
  r := t.try_as(t.id('admin'), format('SELECT public.admin_set_user_active(%L, false)', t.id('admin')));
  ASSERT r LIKE '22023 %', 'self: ' || r;
  r := t.try_as(t.id('admin'), format('SELECT public.admin_set_user_active(%L, NULL)', t.id('c1')));
  ASSERT r LIKE '22023 %', 'null: ' || r;
  r := t.try_as(t.id('admin'), format('SELECT public.admin_set_user_active(%L, true)', t.id('c1')));
  ASSERT r LIKE '22023 %', 'no change: ' || r;
  r := t.try_as(t.id('admin'), format('SELECT public.admin_set_user_active(%L, false)', gen_random_uuid()));
  ASSERT r LIKE 'P0002 %', 'unknown: ' || r;
  r := t.try_as(t.id('admin_off'), format('SELECT public.admin_set_user_active(%L, true)', t.id('admin_off')));
  ASSERT r LIKE '42501 %', 'inactive admin reactivating self: ' || r;
  r := t.try_as(t.id('m1'), format('SELECT public.admin_set_user_active(%L, false)', t.id('c1')));
  ASSERT r LIKE '42501 %', 'manager: ' || r;
  ASSERT t.active_of(t.id('admin')) AND t.active_of(t.id('c1')) AND NOT t.active_of(t.id('admin_off'));
  ASSERT t.event_count() = n0;
  PERFORM t.pass('admin_set_user_active: own account, NULL, no change (22023), unknown user (P0002) and non-admins (42501) are refused and record nothing');
END $$;

-- 7: an admin sets a person's groups exactly
DO $$
DECLARE e public.user_events;
BEGIN
  -- a site manager may have several groups (duplicates ignored) or none
  ASSERT t.try_as(t.id('admin'), format('SELECT public.admin_set_user_sites(%L, %L::uuid[])',
    t.id('m1'), ARRAY[t.site(2), t.site(3), t.site(2)])) = 'ok';
  ASSERT t.sites_of(t.id('m1')) = t.sorted(ARRAY[t.site(2), t.site(3)]), 'sites ' || t.sites_of(t.id('m1'))::TEXT;
  ASSERT (SELECT bool_and(assigned_by = t.id('admin')) FROM public.user_sites WHERE user_id = t.id('m1'));
  SELECT * INTO STRICT e FROM public.user_events WHERE user_id = t.id('m1') AND action = 'sites';
  ASSERT e.old_value = '', 'old ' || e.old_value;
  ASSERT e.new_value = array_to_string(t.sorted(ARRAY[t.site(2), t.site(3)]), ','), 'new ' || e.new_value;
  ASSERT t.try_as(t.id('admin'), format('SELECT public.admin_set_user_sites(%L, %L::uuid[])', t.id('m1'), '{}')) = 'ok';
  ASSERT t.sites_of(t.id('m1')) = '{}'::uuid[];

  -- a collector moves from one group to another
  ASSERT t.try_as(t.id('admin'), format('SELECT public.admin_set_user_sites(%L, %L::uuid[])', t.id('c1'), ARRAY[t.site(2)])) = 'ok';
  ASSERT t.sites_of(t.id('c1')) = ARRAY[t.site(2)];
  SELECT * INTO STRICT e FROM public.user_events WHERE user_id = t.id('c1') AND action = 'sites';
  ASSERT e.old_value = t.site(1)::TEXT AND e.new_value = t.site(2)::TEXT;
  PERFORM t.pass('admin_set_user_sites: replaces the links exactly (duplicates ignored, empty allowed except for collectors), records old and new');
END $$;

-- 8: group refusals record nothing and change nothing
DO $$
DECLARE r TEXT; n0 BIGINT := t.event_count(); v_before UUID[] := t.sites_of(t.id('c1'));
BEGIN
  r := t.try_as(t.id('admin'), format('SELECT public.admin_set_user_sites(%L, NULL)', t.id('c1')));
  ASSERT r LIKE '22023 %', 'null array: ' || r;
  r := t.try_as(t.id('admin'), format('SELECT public.admin_set_user_sites(%L, ARRAY[NULL]::uuid[])', t.id('c1')));
  ASSERT r LIKE '22023 %', 'null element: ' || r;
  r := t.try_as(t.id('admin'), format('SELECT public.admin_set_user_sites(%L, %L::uuid[])', t.id('c1'), v_before));
  ASSERT r LIKE '22023 %', 'no change: ' || r;
  r := t.try_as(t.id('admin'), format('SELECT public.admin_set_user_sites(%L, %L::uuid[])', t.id('admin2'), ARRAY[t.site(1)]));
  ASSERT r LIKE '22023 %', 'admin target: ' || r;
  r := t.try_as(t.id('admin'), format('SELECT public.admin_set_user_sites(%L, %L::uuid[])', t.id('c1'), ARRAY[gen_random_uuid()]));
  ASSERT r LIKE 'P0002 %', 'unknown site: ' || r;
  r := t.try_as(t.id('admin'), format('SELECT public.admin_set_user_sites(%L, %L::uuid[])', gen_random_uuid(), ARRAY[t.site(1)]));
  ASSERT r LIKE 'P0002 %', 'unknown user: ' || r;
  r := t.try_as(t.id('c1'), format('SELECT public.admin_set_user_sites(%L, %L::uuid[])', t.id('c1'), ARRAY[t.site(1)]));
  ASSERT r LIKE '42501 %', 'collector: ' || r;
  r := t.try_as(NULL, format('SELECT public.admin_set_user_sites(%L, %L::uuid[])', t.id('c1'), ARRAY[t.site(1)]));
  ASSERT r LIKE '42501 %', 'anon: ' || r;
  ASSERT t.sites_of(t.id('c1')) = v_before;
  ASSERT t.event_count() = n0;
  PERFORM t.pass('admin_set_user_sites: NULLs, no change, admin accounts (22023), unknown site or user (P0002) and non-admins (42501) are refused and record nothing');
END $$;

-- 9: user_events is read by active admins only and written by nobody directly
DO $$
DECLARE n BIGINT; r TEXT;
BEGIN
  PERFORM t.as_user(t.id('admin'));
  SELECT count(*) INTO n FROM public.user_events;
  PERFORM t.become('postgres');
  ASSERT n = t.event_count() AND n > 0;
  PERFORM t.as_user(t.id('c1'));
  SELECT count(*) INTO n FROM public.user_events;
  PERFORM t.become('postgres');
  ASSERT n = 0, 'collector reads ' || n;
  PERFORM t.as_user(t.id('admin_off'));
  SELECT count(*) INTO n FROM public.user_events;
  PERFORM t.become('postgres');
  ASSERT n = 0, 'inactive admin reads ' || n;

  r := t.try_as(t.id('admin'), format(
    'INSERT INTO public.user_events (user_id, actor_id, action, old_value, new_value) VALUES (%L, %L, %L, %L, %L)',
    t.id('c1'), t.id('admin'), 'role', 'a', 'b'));
  ASSERT r LIKE '42501 %', 'insert: ' || r;
  r := t.try_as(t.id('admin'), 'DELETE FROM public.user_events');
  ASSERT r LIKE '42501 %', 'delete: ' || r;
  r := t.try_as(t.id('admin'), format('UPDATE public.profiles SET role = %L WHERE id = %L', 'recycler', t.id('c1')));
  ASSERT r LIKE '42501 %', 'direct profile update: ' || r;
  r := t.try_as(t.id('admin'), format('DELETE FROM public.user_sites WHERE user_id = %L', t.id('c1')));
  ASSERT r LIKE '42501 %', 'direct user_sites delete: ' || r;
  r := t.try_as(t.id('admin'), 'SELECT public.assert_active_admin_for_users()');
  ASSERT r LIKE '42501 %', 'internal check: ' || r;
  PERFORM t.pass('user_events: active admins read, nobody writes directly; profiles and user_sites still only change through the functions; the internal check is not callable');
END $$;

-- 10: a collector always has exactly one group (migration 015)
DO $$
DECLARE r TEXT; n0 BIGINT := t.event_count();
BEGIN
  r := t.try_as(t.id('admin'), format('SELECT public.admin_set_user_sites(%L, %L::uuid[])', t.id('c1'), ARRAY[t.site(1), t.site(2)]));
  ASSERT r LIKE '22023 %exactly one group%', 'two groups: ' || r;
  r := t.try_as(t.id('admin'), format('SELECT public.admin_set_user_sites(%L, %L::uuid[])', t.id('c1'), '{}'));
  ASSERT r LIKE '22023 %exactly one group%', 'no group: ' || r;
  ASSERT t.event_count() = n0;

  -- m1 has no group (test 7): cannot become a collector until it has one
  r := t.try_as(t.id('admin'), format('SELECT public.admin_set_user_role(%L, %L)', t.id('m1'), 'collector'));
  ASSERT r LIKE '22023 %exactly one group%', 'no group: ' || r;
  ASSERT t.try_as(t.id('admin'), format('SELECT public.admin_set_user_sites(%L, %L::uuid[])', t.id('m1'), ARRAY[t.site(1), t.site(2)])) = 'ok';
  r := t.try_as(t.id('admin'), format('SELECT public.admin_set_user_role(%L, %L)', t.id('m1'), 'collector'));
  ASSERT r LIKE '22023 %exactly one group%', 'two groups: ' || r;
  ASSERT t.role_of(t.id('m1')) = 'site_manager';
  ASSERT t.try_as(t.id('admin'), format('SELECT public.admin_set_user_sites(%L, %L::uuid[])', t.id('m1'), ARRAY[t.site(1)])) = 'ok';
  ASSERT t.try_as(t.id('admin'), format('SELECT public.admin_set_user_role(%L, %L)', t.id('m1'), 'collector')) = 'ok';
  ASSERT t.role_of(t.id('m1')) = 'collector';
  PERFORM t.pass('collectors: groups must be exactly one, and only someone with exactly one group can become a collector');
END $$;
