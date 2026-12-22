-- GROUP DELIVERY HISTORY (migration 018): my_group_material_months(),
-- my_group_month_counts() and my_group_deliveries() for an active collector
-- with one site, covering every collector of that site and no other site.
SET client_min_messages = notice;

DO $$ BEGIN
  PERFORM t.mkuser('admin', 'admin@example.test', true);
  PERFORM public.bootstrap_first_admin('admin@example.test');
  PERFORM t.mkuser('c1', 'c1@example.test', true);
  PERFORM t.set_profile(t.id('c1'), 'collector', true);
  PERFORM t.assign(t.id('c1'), t.site(1));
  PERFORM t.mkuser('c1b', 'c1b@example.test', true);        -- same group as c1
  PERFORM t.set_profile(t.id('c1b'), 'collector', true);
  PERFORM t.assign(t.id('c1b'), t.site(1));
  PERFORM t.mkuser('c2', 'c2@example.test', true);          -- another group
  PERFORM t.set_profile(t.id('c2'), 'collector', true);
  PERFORM t.assign(t.id('c2'), t.site(2));
  PERFORM t.mkuser('c_off', 'coff@example.test', true);     -- inactive collector of group 1
  PERFORM t.set_profile(t.id('c_off'), 'collector', false);
  PERFORM t.assign(t.id('c_off'), t.site(1));
  PERFORM t.mkuser('c_none', 'cnone@example.test', true);   -- collector without a site
  PERFORM t.set_profile(t.id('c_none'), 'collector', true);
  PERFORM t.mkuser('m1', 'm1@example.test', true);
  PERFORM t.set_profile(t.id('m1'), 'site_manager', true);
  PERFORM t.mkuser('r1', 'r1@example.test', true);
  PERFORM t.set_profile(t.id('r1'), 'recycler', true);
END $$;

DO $$ BEGIN
  UPDATE public.profiles SET full_name = 'Collector One' WHERE id = t.id('c1');
  UPDATE public.profiles SET full_name = 'Collector One B' WHERE id = t.id('c1b');
  UPDATE public.profiles SET full_name = 'Manager Evans' WHERE id = t.id('m1');
END $$;

CREATE FUNCTION t.g_submit(p_key TEXT, p_user UUID, p_site UUID, p_material TEXT, p_kg NUMERIC, p_at TIMESTAMPTZ)
RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE v_rec UUID := gen_random_uuid(); v_id UUID;
BEGIN
  PERFORM t.as_user(p_user);
  INSERT INTO public.collection_logs (client_record_id, site_id, material_code, reported_weight_kg)
  VALUES (v_rec, p_site, p_material, p_kg);
  PERFORM t.become('postgres');
  SELECT id INTO STRICT v_id FROM public.collection_logs WHERE collector_id = p_user AND client_record_id = v_rec;
  ALTER TABLE public.collection_logs DISABLE TRIGGER collection_logs_protect_update;
  UPDATE public.collection_logs SET submitted_at = p_at, created_at = p_at WHERE id = v_id;
  ALTER TABLE public.collection_logs ENABLE TRIGGER collection_logs_protect_update;
  RETURN t.put(p_key, v_id);
END $$;

CREATE FUNCTION t.g_evidence(p_id UUID) RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  INSERT INTO public.collection_evidence (collection_id, storage_path, content_type)
  VALUES (p_id, 'test/' || p_id || '/' || gen_random_uuid() || '.jpg', 'image/jpeg')
$$;

CREATE FUNCTION t.g_review(p_id UUID, p_ok BOOLEAN, p_items JSONB, p_at TIMESTAMPTZ)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok THEN PERFORM t.g_evidence(p_id); END IF;
  PERFORM t.as_user(t.id('m1'));
  PERFORM public.review_collection(p_id, p_ok, p_items, CASE WHEN p_ok THEN NULL ELSE 'Wet and dirty' END);
  PERFORM t.become('postgres');
  ALTER TABLE public.collection_logs DISABLE TRIGGER collection_logs_protect_update;
  UPDATE public.collection_logs SET verified_at = p_at WHERE id = p_id;
  ALTER TABLE public.collection_logs ENABLE TRIGGER collection_logs_protect_update;
END $$;

-- Fixtures (Nairobi = UTC+3):
--   a  c1   group 1  PET 10    sent 5 Oct, approved PET 3.25 + HDPE 2.00 on 6 Oct
--   b  c1b  group 1  MIXED 5   sent 30 Oct 22:30 EAT, approved PP 4.00 on 1 Nov 01:00 EAT
--   r  c1   group 1  PET 7     sent 10 Nov, rejected 11 Nov
--   p  c1b  group 1  LDPE 9    sent 2 Dec, pending
--   x  c2   group 2  PET 50    sent 5 Oct, approved PET 50 on 6 Oct
DO $$ BEGIN
  PERFORM t.g_submit('a', t.id('c1'), t.site(1), 'PET', 10, '2026-10-05 06:00:00+00');
  PERFORM t.g_review(t.id('a'), true,
    '[{"material_code":"PET","weight_kg":3.25},{"material_code":"HDPE","weight_kg":2}]', '2026-10-06 06:00:00+00');
  PERFORM t.g_submit('b', t.id('c1b'), t.site(1), 'MIXED', 5, '2026-10-30 19:30:00+00');
  PERFORM t.g_review(t.id('b'), true, '[{"material_code":"PP","weight_kg":4}]', '2026-10-31 22:00:00+00');
  PERFORM t.g_submit('r', t.id('c1'), t.site(1), 'PET', 7, '2026-11-10 06:00:00+00');
  PERFORM t.g_review(t.id('r'), false, NULL, '2026-11-11 06:00:00+00');
  PERFORM t.g_submit('p', t.id('c1b'), t.site(1), 'LDPE', 9, '2026-12-02 06:00:00+00');
  PERFORM t.g_submit('x', t.id('c2'), t.site(2), 'PET', 50, '2026-10-05 06:00:00+00');
  PERFORM t.g_review(t.id('x'), true, '[{"material_code":"PET","weight_kg":50}]', '2026-10-06 06:00:00+00');
END $$;

CREATE FUNCTION t.g_materials_as(p_user UUID, p_from DATE, p_to DATE, p_mine BOOLEAN DEFAULT false) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE v TEXT;
BEGIN
  PERFORM t.as_user(p_user);
  SELECT string_agg(r.month_start || ':' || r.material_code || ':' || r.verified_weight_kg, ','
                    ORDER BY r.month_start, r.material_code)
  INTO v FROM public.my_group_material_months(p_from, p_to, p_mine) AS r;
  PERFORM t.become('postgres');
  RETURN COALESCE(v, '');
END $$;

CREATE FUNCTION t.g_months_as(p_user UUID, p_from DATE, p_to DATE, p_mine BOOLEAN DEFAULT false) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE v TEXT;
BEGIN
  PERFORM t.as_user(p_user);
  SELECT string_agg(r.month_start || ':' || r.submitted_count || '/' || r.approved_count || '/'
                    || r.rejected_count || '/' || r.verified_weight_kg, ',' ORDER BY r.month_start)
  INTO v FROM public.my_group_month_counts(p_from, p_to, p_mine) AS r;
  PERFORM t.become('postgres');
  RETURN COALESCE(v, '');
END $$;

-- 1: verified kg per month and material, for the whole group only
DO $$ BEGIN
  ASSERT t.g_materials_as(t.id('c1'), '2026-10-01', '2026-12-31')
    = '2026-10-01:HDPE:2.00,2026-10-01:PET:3.25,2026-11-01:PP:4.00',
    t.g_materials_as(t.id('c1'), '2026-10-01', '2026-12-31');
  -- another member of the same group sees the same totals
  ASSERT t.g_materials_as(t.id('c1b'), '2026-10-01', '2026-12-31')
    = t.g_materials_as(t.id('c1'), '2026-10-01', '2026-12-31');
  -- the other group sees only its own
  ASSERT t.g_materials_as(t.id('c2'), '2026-10-01', '2026-12-31') = '2026-10-01:PET:50.00',
    t.g_materials_as(t.id('c2'), '2026-10-01', '2026-12-31');
  -- b was approved on 1 Nov in Nairobi (31 Oct UTC): November
  ASSERT t.g_materials_as(t.id('c1'), '2026-10-01', '2026-10-31') = '2026-10-01:HDPE:2.00,2026-10-01:PET:3.25',
    t.g_materials_as(t.id('c1'), '2026-10-01', '2026-10-31');
  PERFORM t.pass('material months: verified kg by approval month (Nairobi) and material, every collector of the group, no other group');
END $$;

-- 2: per month, empty months included
DO $$ BEGIN
  ASSERT t.g_months_as(t.id('c1'), '2026-10-01', '2026-12-31')
    = '2026-10-01:2/1/0/5.25,2026-11-01:1/1/1/4.00,2026-12-01:1/0/0/0.00',
    t.g_months_as(t.id('c1'), '2026-10-01', '2026-12-31');
  ASSERT t.g_months_as(t.id('c1'), '2026-09-01', '2026-09-30') = '2026-09-01:0/0/0/0.00',
    t.g_months_as(t.id('c1'), '2026-09-01', '2026-09-30');
  ASSERT t.g_months_as(t.id('c2'), '2026-10-01', '2026-11-30') = '2026-10-01:1/1/0/50.00,2026-11-01:0/0/0/0.00',
    t.g_months_as(t.id('c2'), '2026-10-01', '2026-11-30');
  PERFORM t.pass('month counts: sent, approved, rejected and verified kg per month, empty months kept, own group only');
END $$;

-- 3: the deliveries list, without other members' names
DO $$
DECLARE v TEXT;
BEGIN
  PERFORM t.as_user(t.id('c1'));
  SELECT string_agg(r.status || ':' || r.recorded_by_me || ':' || r.reported_material, ',' ORDER BY r.submitted_at DESC)
  INTO v FROM public.my_group_deliveries('2026-10-01', '2026-12-31') AS r;
  ASSERT v = 'pending:false:LDPE,rejected:true:PET,approved:false:Mixed,approved:true:PET', v;

  SELECT concat_ws('|', r.site_name, r.verified_weight_kg, r.verified_items, r.reviewer_name, COALESCE(r.rejection_reason, '-'))
  INTO STRICT v FROM public.my_group_deliveries('2026-10-01', '2026-12-31') AS r WHERE r.collection_id = t.id('a');
  ASSERT v = 'FIXTURE Site 1|5.25|HDPE 2.00 kg, PET 3.25 kg|Manager Evans|-', v;

  SELECT r.rejection_reason INTO STRICT v FROM public.my_group_deliveries('2026-10-01', '2026-12-31') AS r
  WHERE r.collection_id = t.id('r');
  ASSERT v = 'Wet and dirty', v;

  SELECT count(*)::text INTO v FROM public.my_group_deliveries('2026-10-01', '2026-12-31', false, 2) AS r;
  ASSERT v = '2', v;
  PERFORM t.become('postgres');

  -- the result has no column naming the member who recorded a delivery
  ASSERT NOT EXISTS (
    SELECT 1 FROM pg_proc AS p, unnest(p.proargnames) AS a(n)
    WHERE p.proname = 'my_group_deliveries' AND a.n IN ('collector_id', 'collector_name')
  );
  PERFORM t.pass('deliveries: newest first, recorded_by_me instead of names, verified lines, reviewer, reason, limit');
END $$;

-- 4: only my deliveries
DO $$
DECLARE v TEXT;
BEGIN
  -- c1 recorded a (approved, Oct) and r (rejected, Nov); c1b recorded b and p
  ASSERT t.g_materials_as(t.id('c1'), '2026-10-01', '2026-12-31', true) = '2026-10-01:HDPE:2.00,2026-10-01:PET:3.25',
    t.g_materials_as(t.id('c1'), '2026-10-01', '2026-12-31', true);
  ASSERT t.g_materials_as(t.id('c1b'), '2026-10-01', '2026-12-31', true) = '2026-11-01:PP:4.00',
    t.g_materials_as(t.id('c1b'), '2026-10-01', '2026-12-31', true);
  ASSERT t.g_months_as(t.id('c1'), '2026-10-01', '2026-12-31', true)
    = '2026-10-01:1/1/0/5.25,2026-11-01:1/0/1/0.00,2026-12-01:0/0/0/0.00',
    t.g_months_as(t.id('c1'), '2026-10-01', '2026-12-31', true);
  ASSERT t.g_months_as(t.id('c1b'), '2026-10-01', '2026-12-31', true)
    = '2026-10-01:1/0/0/0.00,2026-11-01:0/1/0/4.00,2026-12-01:1/0/0/0.00',
    t.g_months_as(t.id('c1b'), '2026-10-01', '2026-12-31', true);

  PERFORM t.as_user(t.id('c1'));
  SELECT string_agg(r.collection_id::text, ',' ORDER BY r.submitted_at DESC) INTO v
  FROM public.my_group_deliveries('2026-10-01', '2026-12-31', true) AS r;
  ASSERT v = t.id('r') || ',' || t.id('a'), v;
  ASSERT (SELECT bool_and(r.recorded_by_me) FROM public.my_group_deliveries('2026-10-01', '2026-12-31', true) AS r);
  PERFORM t.become('postgres');

  -- NULL means the whole group, as the default does
  ASSERT t.g_materials_as(t.id('c1'), '2026-10-01', '2026-12-31', NULL)
    = t.g_materials_as(t.id('c1'), '2026-10-01', '2026-12-31');
  PERFORM t.pass('only mine: totals, months and deliveries narrowed to the caller''s own account; NULL or false is the whole group');
END $$;

-- 5: everyone else is refused
DO $$
DECLARE r RECORD; c TEXT; v_state TEXT;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('admin', t.id('admin')), ('site manager', t.id('m1')), ('recycler', t.id('r1')),
                                 ('inactive collector', t.id('c_off')), ('collector without a site', t.id('c_none')),
                                 ('no profile', gen_random_uuid())) AS x(label, uid) LOOP
    FOREACH c IN ARRAY ARRAY[
      $q$SELECT * FROM public.my_group_material_months('2026-10-01', '2026-12-31')$q$,
      $q$SELECT * FROM public.my_group_month_counts('2026-10-01', '2026-12-31')$q$,
      $q$SELECT * FROM public.my_group_deliveries('2026-10-01', '2026-12-31')$q$
    ] LOOP
      BEGIN
        PERFORM t.as_user(r.uid);
        EXECUTE c;
        RAISE EXCEPTION '% was allowed: %', r.label, c;
      EXCEPTION WHEN insufficient_privilege THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE;
        PERFORM t.become('postgres');
        ASSERT v_state = '42501', r.label;
      END;
    END LOOP;
  END LOOP;
  PERFORM t.pass('admin, site manager, recycler, inactive collector, collector without a site and no profile are refused with 42501');
END $$;

-- 6: bad arguments and privileges
DO $$
DECLARE c TEXT; f TEXT;
BEGIN
  FOREACH c IN ARRAY ARRAY[
    $q$SELECT * FROM public.my_group_month_counts(NULL, '2026-12-31')$q$,
    $q$SELECT * FROM public.my_group_month_counts('2026-12-31', '2026-10-01')$q$,
    $q$SELECT * FROM public.my_group_material_months('2020-01-01', '2026-12-31')$q$,
    $q$SELECT * FROM public.my_group_deliveries('2026-10-01', '2026-12-31', false, 0)$q$,
    $q$SELECT * FROM public.my_group_deliveries('2026-10-01', '2026-12-31', true, 5001)$q$
  ] LOOP
    BEGIN
      PERFORM t.as_user(t.id('c1'));
      EXECUTE c;
      RAISE EXCEPTION 'accepted: %', c;
    EXCEPTION WHEN invalid_parameter_value THEN
      PERFORM t.become('postgres');
    END;
  END LOOP;

  FOREACH f IN ARRAY ARRAY['public.my_group_material_months(date,date,boolean)', 'public.my_group_month_counts(date,date,boolean)',
                           'public.my_group_deliveries(date,date,boolean,integer)'] LOOP
    ASSERT NOT has_function_privilege('anon', f, 'EXECUTE'), f;
    ASSERT NOT has_function_privilege('service_role', f, 'EXECUTE'), f;
    ASSERT has_function_privilege('authenticated', f, 'EXECUTE'), f;
  END LOOP;
  ASSERT NOT has_function_privilege('authenticated', 'public.my_group_site()', 'EXECUTE');
  PERFORM t.pass('missing, reversed or over-long ranges and out-of-range limits refused with 22023; only authenticated may execute; my_group_site is internal');
END $$;
