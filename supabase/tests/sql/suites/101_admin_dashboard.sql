-- ADMIN DASHBOARD (migration 017): admin_dashboard_summary(),
-- admin_delivery_trend(), admin_site_totals(), admin_material_totals(),
-- admin_recent_activity() and admin_list_deliveries(), for active
-- administrators only, and collection_events in the Realtime publication.
SET client_min_messages = notice;

DO $$ BEGIN
  PERFORM t.mkuser('admin', 'admin@example.test', true);
  PERFORM public.bootstrap_first_admin('admin@example.test');
  PERFORM t.mkuser('admin_off', 'adminoff@example.test', true);
  PERFORM t.set_profile(t.id('admin_off'), 'admin', false);
  PERFORM t.mkuser('c1', 'c1@example.test', true);
  PERFORM t.set_profile(t.id('c1'), 'collector', true);
  PERFORM t.assign(t.id('c1'), t.site(1));
  PERFORM t.mkuser('c2', 'c2@example.test', true);
  PERFORM t.set_profile(t.id('c2'), 'collector', true);
  PERFORM t.assign(t.id('c2'), t.site(2));
  PERFORM t.mkuser('c3', 'c3@example.test', true);
  PERFORM t.set_profile(t.id('c3'), 'collector', true);
  PERFORM t.assign(t.id('c3'), t.site(3));
  PERFORM t.mkuser('m1', 'm1@example.test', true);     -- reviews every site (013)
  PERFORM t.set_profile(t.id('m1'), 'site_manager', true);
  PERFORM t.mkuser('r1', 'r1@example.test', true);
  PERFORM t.set_profile(t.id('r1'), 'recycler', true);
END $$;

DO $$ BEGIN
  UPDATE public.profiles SET full_name = 'Collector One' WHERE id = t.id('c1');
  UPDATE public.profiles SET full_name = 'Collector Two' WHERE id = t.id('c2');
  UPDATE public.profiles SET full_name = 'Collector Three' WHERE id = t.id('c3');
  UPDATE public.profiles SET full_name = 'Manager Evans' WHERE id = t.id('m1');
END $$;

-- A delivery by p_user at p_site, reported as p_material / p_kg, with
-- submitted_at forced to p_at (test only: the update trigger forbids it).
CREATE FUNCTION t.submit_at(p_key TEXT, p_user UUID, p_site UUID, p_material TEXT, p_kg NUMERIC, p_at TIMESTAMPTZ)
RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE v_rec UUID := gen_random_uuid(); v_id UUID;
BEGIN
  PERFORM t.as_user(p_user);
  INSERT INTO public.collection_logs (client_record_id, site_id, material_code, reported_weight_kg)
  VALUES (v_rec, p_site, p_material, p_kg);
  PERFORM t.become('postgres');
  SELECT id INTO STRICT v_id FROM public.collection_logs
  WHERE collector_id = p_user AND client_record_id = v_rec;
  ALTER TABLE public.collection_logs DISABLE TRIGGER collection_logs_protect_update;
  UPDATE public.collection_logs SET submitted_at = p_at, created_at = p_at WHERE id = v_id;
  ALTER TABLE public.collection_logs ENABLE TRIGGER collection_logs_protect_update;
  UPDATE public.collection_events SET created_at = p_at
  WHERE collection_id = v_id AND action = 'submitted';
  RETURN t.put(p_key, v_id);
END $$;

CREATE FUNCTION t.add_evidence(p_id UUID) RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  INSERT INTO public.collection_evidence (collection_id, storage_path, content_type)
  VALUES (p_id, 'test/' || p_id || '/' || gen_random_uuid() || '.jpg', 'image/jpeg')
$$;

-- Review p_id as m1 (approve with p_items, or reject), at p_at.
CREATE FUNCTION t.review_at(p_id UUID, p_ok BOOLEAN, p_items JSONB, p_at TIMESTAMPTZ)
RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok THEN PERFORM t.add_evidence(p_id); END IF;
  PERFORM t.as_user(t.id('m1'));
  PERFORM public.review_collection(p_id, p_ok, p_items, CASE WHEN p_ok THEN NULL ELSE 'Wet and dirty' END);
  PERFORM t.become('postgres');
  ALTER TABLE public.collection_logs DISABLE TRIGGER collection_logs_protect_update;
  UPDATE public.collection_logs SET verified_at = p_at WHERE id = p_id;
  ALTER TABLE public.collection_logs ENABLE TRIGGER collection_logs_protect_update;
  UPDATE public.collection_events SET created_at = p_at
  WHERE collection_id = p_id AND action <> 'submitted';
END $$;

-- Fixtures (Nairobi = UTC+3; 1 Dec 2026 is a Tuesday, its week starts 30 Nov):
--   a    c1 site 1  reported PET 10    submitted 1 Dec 08:00 EAT, approved PET 3.25 + HDPE 2.00 at 10:00 (2 h)
--   b    c2 site 2  reported MIXED 5   submitted 2 Dec 22:30 EAT, approved PP 4.00 at 3 Dec 02:30 (4 h)
--   r    c1 site 1  reported PET 7     submitted 8 Dec 09:00 EAT, rejected at 15:00 (6 h)
--   p    c3 site 3  reported LDPE 9    submitted 9 Dec 11:00 EAT, pending
--   old  c2 site 2  reported PET 1     submitted 20 Nov 08:00 EAT, approved PET 1.00 at 10:00
DO $$ BEGIN
  PERFORM t.submit_at('old', t.id('c2'), t.site(2), 'PET', 1, '2026-11-20 05:00:00+00');
  PERFORM t.review_at(t.id('old'), true, '[{"material_code":"PET","weight_kg":1}]', '2026-11-20 07:00:00+00');
  PERFORM t.submit_at('a', t.id('c1'), t.site(1), 'PET', 10, '2026-12-01 05:00:00+00');
  PERFORM t.review_at(t.id('a'), true,
    '[{"material_code":"PET","weight_kg":3.25},{"material_code":"HDPE","weight_kg":2}]', '2026-12-01 07:00:00+00');
  PERFORM t.submit_at('b', t.id('c2'), t.site(2), 'MIXED', 5, '2026-12-02 19:30:00+00');
  PERFORM t.review_at(t.id('b'), true, '[{"material_code":"PP","weight_kg":4}]', '2026-12-02 23:30:00+00');
  PERFORM t.submit_at('r', t.id('c1'), t.site(1), 'PET', 7, '2026-12-08 06:00:00+00');
  PERFORM t.review_at(t.id('r'), false, NULL, '2026-12-08 12:00:00+00');
  PERFORM t.submit_at('p', t.id('c3'), t.site(3), 'LDPE', 9, '2026-12-09 08:00:00+00');
END $$;

-- "kg/approved/rejected/submitted/pending/collectors/median" as p_user
CREATE FUNCTION t.summary_as(p_user UUID, p_from DATE, p_to DATE, p_site UUID DEFAULT NULL, p_material TEXT DEFAULT NULL)
RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE v TEXT;
BEGIN
  PERFORM t.as_user(p_user);
  SELECT concat_ws('/', r.verified_weight_kg, r.approved_count, r.rejected_count, r.submitted_count,
                   r.pending_count, r.active_collectors, COALESCE(r.median_review_hours::text, '-'))
  INTO STRICT v FROM public.admin_dashboard_summary(p_from, p_to, p_site, p_material) AS r;
  PERFORM t.become('postgres');
  RETURN v;
END $$;

CREATE FUNCTION t.trend_as(p_user UUID, p_from DATE, p_to DATE, p_bucket TEXT, p_site UUID DEFAULT NULL, p_material TEXT DEFAULT NULL)
RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE v TEXT;
BEGIN
  PERFORM t.as_user(p_user);
  SELECT string_agg(r.bucket_start::text || ':' || r.verified_weight_kg || '/' || r.approved_count
                    || '/' || r.rejected_count || '/' || r.submitted_count, ',' ORDER BY r.bucket_start)
  INTO v FROM public.admin_delivery_trend(p_from, p_to, p_bucket, p_site, p_material) AS r;
  PERFORM t.become('postgres');
  RETURN COALESCE(v, '');
END $$;

-- 1: summary totals, with each filter
DO $$ BEGIN
  ASSERT t.summary_as(t.id('admin'), '2026-12-01', '2026-12-09') = '9.25/2/1/4/1/3/4.0',
    t.summary_as(t.id('admin'), '2026-12-01', '2026-12-09');
  -- PET: a (reported and verified PET) and r (reported PET); only a's PET line counts
  ASSERT t.summary_as(t.id('admin'), '2026-12-01', '2026-12-09', NULL, 'PET') = '3.25/1/1/2/0/1/4.0',
    t.summary_as(t.id('admin'), '2026-12-01', '2026-12-09', NULL, 'PET');
  -- HDPE: only a, through its verified line
  ASSERT t.summary_as(t.id('admin'), '2026-12-01', '2026-12-09', NULL, 'HDPE') = '2.00/1/0/1/0/1/2.0',
    t.summary_as(t.id('admin'), '2026-12-01', '2026-12-09', NULL, 'HDPE');
  ASSERT t.summary_as(t.id('admin'), '2026-12-01', '2026-12-09', t.site(2)) = '4.00/1/0/1/0/1/4.0',
    t.summary_as(t.id('admin'), '2026-12-01', '2026-12-09', t.site(2));
  -- pending is "waiting now", whatever the dates; nothing else in an empty range
  ASSERT t.summary_as(t.id('admin'), '2026-10-01', '2026-10-31') = '0.00/0/0/0/1/0/-',
    t.summary_as(t.id('admin'), '2026-10-01', '2026-10-31');
  -- the Nairobi day boundary: b was submitted on 2 Dec EAT and reviewed on 3 Dec EAT
  ASSERT t.summary_as(t.id('admin'), '2026-12-02', '2026-12-02') = '0.00/0/0/1/1/1/-',
    t.summary_as(t.id('admin'), '2026-12-02', '2026-12-02');
  ASSERT t.summary_as(t.id('admin'), '2026-12-03', '2026-12-03') = '4.00/1/0/0/1/0/4.0',
    t.summary_as(t.id('admin'), '2026-12-03', '2026-12-03');
  PERFORM t.pass('summary: verified kg, approvals, rejections, submissions, pending now, active collectors and median review hours, by Nairobi day, with site and material filters');
END $$;

-- 2: trend by day, week and month, empty buckets included, totals match the summary
DO $$ BEGIN
  ASSERT t.trend_as(t.id('admin'), '2026-12-01', '2026-12-03', 'day')
    = '2026-12-01:5.25/1/0/1,2026-12-02:0.00/0/0/1,2026-12-03:4.00/1/0/0',
    t.trend_as(t.id('admin'), '2026-12-01', '2026-12-03', 'day');
  ASSERT t.trend_as(t.id('admin'), '2026-12-01', '2026-12-09', 'week')
    = '2026-11-30:9.25/2/0/2,2026-12-07:0.00/0/1/2',
    t.trend_as(t.id('admin'), '2026-12-01', '2026-12-09', 'week');
  ASSERT t.trend_as(t.id('admin'), '2026-11-01', '2026-12-31', 'month')
    = '2026-11-01:1.00/1/0/1,2026-12-01:9.25/2/1/4',
    t.trend_as(t.id('admin'), '2026-11-01', '2026-12-31', 'month');
  -- the old delivery (20 Nov) is in the week of 16 Nov but outside 1-9 Dec, so it is not counted
  ASSERT t.trend_as(t.id('admin'), '2026-11-18', '2026-11-19', 'week') = '2026-11-16:0.00/0/0/0',
    t.trend_as(t.id('admin'), '2026-11-18', '2026-11-19', 'week');
  ASSERT t.trend_as(t.id('admin'), '2026-12-01', '2026-12-09', 'week', NULL, 'PET')
    = '2026-11-30:3.25/1/0/1,2026-12-07:0.00/0/1/1',
    t.trend_as(t.id('admin'), '2026-12-01', '2026-12-09', 'week', NULL, 'PET');
  ASSERT t.trend_as(t.id('admin'), '2026-12-01', '2026-12-09', 'week', t.site(3))
    = '2026-11-30:0.00/0/0/0,2026-12-07:0.00/0/0/1',
    t.trend_as(t.id('admin'), '2026-12-01', '2026-12-09', 'week', t.site(3));
  PERFORM t.pass('trend: day, week (Monday) and month buckets in Nairobi time, empty buckets kept, only activity inside the range counted, filters applied');
END $$;

-- 3: per site and per material
DO $$
DECLARE v TEXT;
BEGIN
  PERFORM t.as_user(t.id('admin'));
  SELECT string_agg(r.site_name || ':' || r.verified_weight_kg || '/' || r.approved_count || '/' || r.pending_count, ',')
  INTO v FROM public.admin_site_totals('2026-12-01', '2026-12-09') AS r
  WHERE r.site_name IN ('FIXTURE Site 1', 'FIXTURE Site 2', 'FIXTURE Site 3');
  ASSERT v = 'FIXTURE Site 1:5.25/1/0,FIXTURE Site 2:4.00/1/0,FIXTURE Site 3:0.00/0/1', v;

  SELECT string_agg(r.site_name || ':' || r.verified_weight_kg || '/' || r.approved_count || '/' || r.pending_count, ',')
  INTO v FROM public.admin_site_totals('2026-12-01', '2026-12-09', 'PET') AS r
  WHERE r.site_name IN ('FIXTURE Site 1', 'FIXTURE Site 2', 'FIXTURE Site 3');
  ASSERT v = 'FIXTURE Site 1:3.25/1/0,FIXTURE Site 2:0.00/0/0,FIXTURE Site 3:0.00/0/0', v;

  SELECT string_agg(r.material_code || ':' || r.verified_weight_kg, ',')
  INTO v FROM public.admin_material_totals('2026-12-01', '2026-12-09') AS r;
  ASSERT v = 'PP:4.00,PET:3.25,HDPE:2.00', v;
  SELECT string_agg(r.material_code || ':' || r.verified_weight_kg, ',')
  INTO v FROM public.admin_material_totals('2026-12-01', '2026-12-09', t.site(1)) AS r;
  ASSERT v = 'PET:3.25,HDPE:2.00', v;
  PERFORM t.become('postgres');

  -- an inactive site stays listed while it has deliveries waiting
  UPDATE public.sites SET active = false WHERE id = t.site(3);
  PERFORM t.as_user(t.id('admin'));
  SELECT r.site_active::text || '/' || r.pending_count INTO STRICT v
  FROM public.admin_site_totals('2026-12-01', '2026-12-09') AS r WHERE r.site_id = t.site(3);
  ASSERT v = 'false/1', v;
  PERFORM t.become('postgres');
  UPDATE public.sites SET active = true WHERE id = t.site(3);
  PERFORM t.pass('per site (largest first, pending now, inactive site kept while it has activity) and per material (largest first), with filters');
END $$;

-- 4: recent activity, newest first, with names and which weight is shown
DO $$
DECLARE v TEXT;
BEGIN
  PERFORM t.as_user(t.id('admin'));
  SELECT string_agg(concat_ws(':', r.action, r.site_name, r.actor_name, r.collector_name, r.material_name,
                              COALESCE(r.weight_kg::text, '-'), r.weight_is_verified), ',' ORDER BY r.occurred_at DESC)
  INTO v FROM public.admin_recent_activity(4) AS r;
  ASSERT v = 'submitted:FIXTURE Site 3:Collector Three:Collector Three:LDPE:9.00:f,'
          || 'rejected:FIXTURE Site 1:Manager Evans:Collector One:PET:-:f,'
          || 'submitted:FIXTURE Site 1:Collector One:Collector One:PET:7.00:f,'
          || 'approved:FIXTURE Site 2:Manager Evans:Collector Two:Mixed:4.00:t', v;
  SELECT string_agg(r.action || ':' || r.weight_kg, ',' ORDER BY r.occurred_at DESC)
  INTO v FROM public.admin_recent_activity(10, t.site(2)) AS r;
  ASSERT v = 'approved:4.00,submitted:5.00,approved:1.00,submitted:1.00', v;
  PERFORM t.become('postgres');
  PERFORM t.pass('recent activity: newest first, limit and site filter, actor and collector names, reported weight for submissions and verified weight for approvals');
END $$;

-- 5: deliveries list with reviewer, verified lines, paging and filters
DO $$
DECLARE v TEXT;
BEGIN
  PERFORM t.as_user(t.id('admin'));
  SELECT string_agg(r.collector_name || ':' || r.status || ':' || r.total_count, ',' ORDER BY r.submitted_at DESC)
  INTO v FROM public.admin_list_deliveries('2026-12-01', '2026-12-09') AS r;
  ASSERT v = 'Collector Three:pending:4,Collector One:rejected:4,Collector Two:approved:4,Collector One:approved:4', v;

  SELECT concat_ws('|', r.site_name, r.reported_material, r.reported_weight_kg, r.status, r.verified_weight_kg,
                   r.verified_items, r.reviewer_name, r.verified_at = '2026-12-01 07:00:00+00', COALESCE(r.rejection_reason, '-'))
  INTO STRICT v FROM public.admin_list_deliveries('2026-12-01', '2026-12-09') AS r WHERE r.collection_id = t.id('a');
  ASSERT v = 'FIXTURE Site 1|PET|10.00|approved|5.25|HDPE 2.00 kg, PET 3.25 kg|Manager Evans|t|-', v;

  SELECT concat_ws('|', r.status, COALESCE(r.verified_items, '-'), r.reviewer_name, r.rejection_reason)
  INTO STRICT v FROM public.admin_list_deliveries('2026-12-01', '2026-12-09') AS r WHERE r.collection_id = t.id('r');
  ASSERT v = 'rejected|-|Manager Evans|Wet and dirty', v;

  SELECT string_agg(r.collector_name || ':' || r.total_count, ',' ORDER BY r.submitted_at DESC)
  INTO v FROM public.admin_list_deliveries('2026-12-01', '2026-12-09', NULL, NULL, NULL, 2, 1) AS r;
  ASSERT v = 'Collector One:4,Collector Two:4', v;

  SELECT string_agg(r.collection_id::text, ',') INTO v
  FROM public.admin_list_deliveries('2026-12-01', '2026-12-09', NULL, NULL, 'pending') AS r;
  ASSERT v = t.id('p')::text, v;
  SELECT string_agg(r.collection_id::text, ',') INTO v
  FROM public.admin_list_deliveries('2026-12-01', '2026-12-09', NULL, 'HDPE') AS r;
  ASSERT v = t.id('a')::text, v;
  SELECT string_agg(r.collection_id::text, ',') INTO v
  FROM public.admin_list_deliveries('2026-12-01', '2026-12-09', t.site(2)) AS r;
  ASSERT v = t.id('b')::text, v;
  SELECT count(*)::text INTO v FROM public.admin_list_deliveries('2026-11-01', '2026-11-30') AS r;
  ASSERT v = '1', v;
  PERFORM t.become('postgres');
  PERFORM t.pass('deliveries list: newest first, reviewer name, verified lines, rejection reason, total count with paging, status, material and site filters, by submission day');
END $$;

-- 6: bad arguments are refused with 22023
DO $$
DECLARE c TEXT; v_msg TEXT;
BEGIN
  FOREACH c IN ARRAY ARRAY[
    $q$SELECT * FROM public.admin_dashboard_summary(NULL, '2026-12-01')$q$,
    $q$SELECT * FROM public.admin_dashboard_summary('2026-12-02', '2026-12-01')$q$,
    $q$SELECT * FROM public.admin_dashboard_summary('2020-01-01', '2026-12-01')$q$,
    $q$SELECT * FROM public.admin_delivery_trend('2026-12-01', '2026-12-09', 'year')$q$,
    $q$SELECT * FROM public.admin_delivery_trend('2026-12-01', '2026-12-09', NULL)$q$,
    $q$SELECT * FROM public.admin_delivery_trend('2026-01-01', '2026-12-31', 'day')$q$,
    $q$SELECT * FROM public.admin_delivery_trend('2024-01-01', '2026-12-31', 'week')$q$,
    $q$SELECT * FROM public.admin_site_totals('2026-12-02', '2026-12-01')$q$,
    $q$SELECT * FROM public.admin_material_totals(NULL, NULL)$q$,
    $q$SELECT * FROM public.admin_recent_activity(0)$q$,
    $q$SELECT * FROM public.admin_recent_activity(101)$q$,
    $q$SELECT * FROM public.admin_list_deliveries('2026-12-01', '2026-12-09', NULL, NULL, NULL, 0)$q$,
    $q$SELECT * FROM public.admin_list_deliveries('2026-12-01', '2026-12-09', NULL, NULL, NULL, 5001)$q$,
    $q$SELECT * FROM public.admin_list_deliveries('2026-12-01', '2026-12-09', NULL, NULL, NULL, 10, -1)$q$
  ] LOOP
    BEGIN
      PERFORM t.as_user(t.id('admin'));
      EXECUTE c;
      RAISE EXCEPTION 'accepted: %', c;
    EXCEPTION WHEN invalid_parameter_value THEN
      GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
      PERFORM t.become('postgres');
    END;
  END LOOP;
  -- 92 days, 104 weeks and 36 months are the largest accepted
  PERFORM t.as_user(t.id('admin'));
  ASSERT (SELECT count(*) FROM public.admin_delivery_trend('2026-01-01', '2026-04-02', 'day')) = 92;
  ASSERT (SELECT count(*) FROM public.admin_delivery_trend('2024-12-30', '2026-12-27', 'week')) = 104;
  ASSERT (SELECT count(*) FROM public.admin_delivery_trend('2024-01-01', '2026-12-31', 'month')) = 36;
  PERFORM t.become('postgres');
  PERFORM t.pass('missing, reversed or over-long ranges, an unknown period, too many periods and out-of-range limit or offset are refused with 22023');
END $$;

-- 7: only an active admin; everyone else 42501
DO $$
DECLARE r RECORD; c TEXT; v_state TEXT; v_msg TEXT;
BEGIN
  FOR r IN SELECT * FROM (VALUES ('collector', t.id('c1')), ('site manager', t.id('m1')),
                                 ('recycler', t.id('r1')), ('inactive admin', t.id('admin_off')),
                                 ('no profile', gen_random_uuid())) AS x(label, uid) LOOP
    FOREACH c IN ARRAY ARRAY[
      $q$SELECT * FROM public.admin_dashboard_summary('2026-12-01', '2026-12-09')$q$,
      $q$SELECT * FROM public.admin_delivery_trend('2026-12-01', '2026-12-09', 'day')$q$,
      $q$SELECT * FROM public.admin_site_totals('2026-12-01', '2026-12-09')$q$,
      $q$SELECT * FROM public.admin_material_totals('2026-12-01', '2026-12-09')$q$,
      $q$SELECT * FROM public.admin_recent_activity()$q$,
      $q$SELECT * FROM public.admin_list_deliveries('2026-12-01', '2026-12-09')$q$
    ] LOOP
      BEGIN
        PERFORM t.as_user(r.uid);
        EXECUTE c;
        RAISE EXCEPTION '% was allowed: %', r.label, c;
      EXCEPTION WHEN insufficient_privilege THEN
        GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_msg = MESSAGE_TEXT;
        PERFORM t.become('postgres');
        ASSERT v_state = '42501' AND v_msg = 'Only active administrators can view analytics',
          r.label || ': ' || v_state || ' ' || v_msg;
      END;
    END LOOP;
  END LOOP;
  PERFORM t.pass('collector, site manager, recycler, inactive admin and a user without a profile are refused with 42501 by every dashboard function');
END $$;

-- 8: privileges and Realtime
DO $$
DECLARE f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.admin_dashboard_summary(date,date,uuid,text)',
    'public.admin_delivery_trend(date,date,text,uuid,text)',
    'public.admin_site_totals(date,date,text)',
    'public.admin_material_totals(date,date,uuid)',
    'public.admin_recent_activity(integer,uuid)',
    'public.admin_list_deliveries(date,date,uuid,text,public.collection_status,integer,integer)'
  ] LOOP
    ASSERT NOT has_function_privilege('anon', f, 'EXECUTE'), f;
    ASSERT NOT has_function_privilege('public', f, 'EXECUTE'), f;
    ASSERT NOT has_function_privilege('service_role', f, 'EXECUTE'), f;
    ASSERT has_function_privilege('authenticated', f, 'EXECUTE'), f;
  END LOOP;
  ASSERT NOT has_function_privilege('authenticated', 'public.assert_dashboard_range(date,date)', 'EXECUTE');
  ASSERT NOT has_function_privilege('anon', 'public.assert_dashboard_range(date,date)', 'EXECUTE');
  BEGIN
    PERFORM t.become('anon');
    PERFORM * FROM public.admin_recent_activity();
    RAISE EXCEPTION 'anon could execute admin_recent_activity';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM t.become('postgres');

  ASSERT EXISTS (SELECT 1 FROM pg_publication_tables
                 WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'collection_events');
  -- only the audit events are published: no delivery, evidence or profile rows
  ASSERT (SELECT count(*) FROM pg_publication_tables WHERE pubname = 'supabase_realtime') = 1;
  PERFORM t.pass('only authenticated may execute (then only active admins pass); anon denied; the range helper is internal; only collection_events is in the Realtime publication');
END $$;
