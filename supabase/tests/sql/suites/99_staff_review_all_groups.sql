-- STAFF REVIEW ALL GROUPS (migration 013): an active site manager (Chemolex
-- staff) reads and reviews deliveries from every site without user_sites
-- links, and reads every site's name; collectors keep their own scope; and
-- my_delivery_reviewers() tells a collector who reviewed their own deliveries.
SET client_min_messages = notice;

DO $$ BEGIN
  PERFORM t.mkuser('admin', 'admin@example.test', true);
  PERFORM public.bootstrap_first_admin('admin@example.test');

  PERFORM t.mkuser('c1', 'c1@example.test', true);      -- collector, site 1
  PERFORM t.set_profile(t.id('c1'), 'collector', true);
  PERFORM t.assign(t.id('c1'), t.site(1));
  PERFORM t.mkuser('c2', 'c2@example.test', true);      -- collector, site 2
  PERFORM t.set_profile(t.id('c2'), 'collector', true);
  PERFORM t.assign(t.id('c2'), t.site(2));
  PERFORM t.mkuser('staff', 'staff@example.test', true); -- manager with NO site links
  PERFORM t.set_profile(t.id('staff'), 'site_manager', true);
  PERFORM t.mkuser('m_off', 'moff@example.test', true); -- inactive manager, no links
  PERFORM t.set_profile(t.id('m_off'), 'site_manager', false);
  PERFORM t.mkuser('r1', 'r1@example.test', true);      -- recycler, site 1
  PERFORM t.set_profile(t.id('r1'), 'recycler', true);
  PERFORM t.assign(t.id('r1'), t.site(1));

  PERFORM t.as_owner(format(
    $q$UPDATE public.profiles SET full_name = 'Evans Staff' WHERE id = %L$q$, t.id('staff')));
  PERFORM t.as_owner(format(
    $q$UPDATE public.profiles SET full_name = 'Ada Admin' WHERE id = %L$q$, t.id('admin')));
END $$;

CREATE FUNCTION t.submit(p_user UUID, p_key TEXT, p_site UUID) RETURNS UUID
LANGUAGE plpgsql AS $$
DECLARE v_rec UUID := gen_random_uuid(); v_id UUID;
BEGIN
  PERFORM t.as_user(p_user);
  INSERT INTO public.collection_logs (client_record_id, site_id, material_code, reported_weight_kg)
  VALUES (v_rec, p_site, 'PET', 10);
  PERFORM t.become('postgres');
  SELECT id INTO STRICT v_id FROM public.collection_logs
  WHERE collector_id = p_user AND client_record_id = v_rec;
  RETURN t.put(p_key, v_id);
END $$;

CREATE FUNCTION t.add_evidence(p_id UUID) RETURNS VOID
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  INSERT INTO public.collection_evidence (collection_id, storage_path, content_type)
  VALUES (p_id, 'test/' || p_id || '/' || gen_random_uuid() || '.jpg', 'image/jpeg')
$$;

-- 'ok' or the error message of the review.
CREATE FUNCTION t.try_review(p_user UUID, p_id UUID, p_ok BOOLEAN) RETURNS TEXT
LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    PERFORM t.as_user(p_user);
    IF p_ok THEN
      PERFORM public.review_collection(p_id, true, '[{"material_code": "PET", "weight_kg": 9}]', NULL);
    ELSE
      PERFORM public.review_collection(p_id, false, NULL, 'weight does not match');
    END IF;
    PERFORM t.become('postgres');
    RETURN 'ok';
  EXCEPTION WHEN OTHERS THEN
    PERFORM t.become('postgres');
    RETURN SQLERRM;
  END;
END $$;

-- "id:name|..." that p_user gets from my_delivery_reviewers for the keys.
CREATE FUNCTION t.reviewers_as(p_user UUID, p_keys TEXT[]) RETURNS TEXT
LANGUAGE plpgsql AS $$
DECLARE v TEXT;
BEGIN
  PERFORM t.as_user(p_user);
  SELECT COALESCE(string_agg(
           (SELECT k FROM unnest(p_keys) AS k WHERE t.id(k) = r.collection_id) || ':' || r.reviewer_name,
           '|' ORDER BY r.reviewer_name, r.collection_id), '')
    INTO v
  FROM public.my_delivery_reviewers(ARRAY(SELECT t.id(k) FROM unnest(p_keys) AS k)) AS r;
  PERFORM t.become('postgres');
  RETURN v;
END $$;

DO $$ BEGIN
  PERFORM t.submit(t.id('c1'), 'd1', t.site(1));
  PERFORM t.submit(t.id('c2'), 'd2', t.site(2));
  PERFORM t.submit(t.id('c1'), 'd3', t.site(1));
  PERFORM t.add_evidence(t.id('d1'));
  PERFORM t.add_evidence(t.id('d2'));
  PERFORM t.add_evidence(t.id('d3'));
END $$;

-- 1: a manager with no site links reads every site's deliveries and names
DO $$
DECLARE n BIGINT;
BEGIN
  PERFORM t.as_user(t.id('staff'));
  SELECT count(*) INTO n FROM public.collection_logs;
  ASSERT n = 3, 'staff sees ' || n || ' deliveries';
  SELECT count(*) INTO n FROM public.sites;
  PERFORM t.become('postgres');
  ASSERT n = (SELECT count(*) FROM public.sites), 'staff reads ' || n || ' sites';
  PERFORM t.pass('an active site manager with no site links reads every delivery and every site');
END $$;

-- 2: and approves one group's delivery and rejects another's
DO $$ BEGIN
  ASSERT t.try_review(t.id('staff'), t.id('d1'), true) = 'ok', 'approve at site 1';
  ASSERT t.try_review(t.id('staff'), t.id('d2'), false) = 'ok', 'reject at site 2';
  ASSERT (SELECT status = 'approved' AND verified_by = t.id('staff')
          FROM public.collection_logs WHERE id = t.id('d1'));
  ASSERT (SELECT status = 'rejected' AND verified_by = t.id('staff')
          FROM public.collection_logs WHERE id = t.id('d2'));
  PERFORM t.pass('an active site manager with no site links approves and rejects deliveries at any site');
END $$;

-- 3: inactive managers, collectors and recyclers still cannot review or read others
DO $$
DECLARE n BIGINT; u TEXT;
BEGIN
  FOREACH u IN ARRAY ARRAY['m_off', 'c1', 'c2', 'r1'] LOOP
    ASSERT t.try_review(t.id(u), t.id('d3'), true) = 'You are not authorised to review this collection',
      u || ' could review';
  END LOOP;
  ASSERT (SELECT status FROM public.collection_logs WHERE id = t.id('d3')) = 'pending';

  PERFORM t.as_user(t.id('m_off'));
  SELECT count(*) INTO n FROM public.collection_logs;
  ASSERT n = 0, 'inactive manager sees ' || n;
  PERFORM t.as_user(t.id('r1'));
  SELECT count(*) INTO n FROM public.collection_logs;
  ASSERT n = 0, 'recycler sees ' || n;
  PERFORM t.as_user(t.id('c2'));
  ASSERT NOT EXISTS (SELECT 1 FROM public.collection_logs WHERE collector_id <> t.id('c2')), 'c2 sees others';
  SELECT count(*) INTO n FROM public.sites;
  ASSERT n = 1, 'collector c2 reads ' || n || ' sites';
  PERFORM t.become('postgres');
  PERFORM t.pass('inactive managers, collectors and recyclers cannot review; collectors still read only their own deliveries and sites');
END $$;

-- 4: a collector learns who reviewed their own deliveries, and nothing else
DO $$
DECLARE v TEXT;
BEGIN
  PERFORM t.try_review(t.id('admin'), t.id('d3'), true);
  v := t.reviewers_as(t.id('c1'), ARRAY['d1', 'd2', 'd3']);
  ASSERT v = 'd3:Ada Admin|d1:Evans Staff', 'c1 got: ' || v;
  v := t.reviewers_as(t.id('c2'), ARRAY['d1', 'd2', 'd3']);
  ASSERT v = 'd2:Evans Staff', 'c2 got: ' || v;
  PERFORM t.pass('my_delivery_reviewers: a collector gets reviewer names for their own reviewed deliveries only');
END $$;

-- 5: pending, unknown, NULL and empty ids give nothing; others get nothing; anon cannot execute
DO $$
DECLARE v TEXT; n BIGINT;
BEGIN
  PERFORM t.submit(t.id('c1'), 'd4', t.site(1));
  v := t.reviewers_as(t.id('c1'), ARRAY['d4']);
  ASSERT v = '', 'pending gave: ' || v;
  PERFORM t.as_user(t.id('c1'));
  SELECT count(*) INTO n FROM public.my_delivery_reviewers(ARRAY[gen_random_uuid()]);
  ASSERT n = 0;
  SELECT count(*) INTO n FROM public.my_delivery_reviewers(NULL);
  ASSERT n = 0;
  SELECT count(*) INTO n FROM public.my_delivery_reviewers('{}');
  ASSERT n = 0;
  PERFORM t.become('postgres');
  ASSERT t.reviewers_as(t.id('staff'), ARRAY['d1', 'd2', 'd3']) = '', 'staff got names';
  ASSERT t.reviewers_as(t.id('r1'), ARRAY['d1', 'd2', 'd3']) = '', 'recycler got names';
  BEGIN
    PERFORM t.become('anon');
    PERFORM public.my_delivery_reviewers(ARRAY[t.id('d1')]);
    RAISE EXCEPTION 'anon could execute my_delivery_reviewers';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
  PERFORM t.become('postgres');
  PERFORM t.pass('my_delivery_reviewers: pending, unknown, NULL and empty ids and other users give nothing; anon cannot execute');
END $$;

-- 6: a deactivated collector gets nothing; exactly two columns
DO $$
DECLARE v_cols TEXT;
BEGIN
  PERFORM t.set_profile(t.id('c1'), 'collector', false);
  ASSERT t.reviewers_as(t.id('c1'), ARRAY['d1', 'd3']) = '', 'inactive collector got names';
  PERFORM t.set_profile(t.id('c1'), 'collector', true);
  SELECT string_agg(a.parameter_name, ',' ORDER BY a.ordinal_position) INTO v_cols
  FROM information_schema.parameters AS a
  JOIN information_schema.routines AS r ON r.specific_name = a.specific_name
  WHERE r.routine_schema = 'public' AND r.routine_name = 'my_delivery_reviewers'
    AND a.parameter_mode = 'OUT';
  ASSERT v_cols = 'collection_id,reviewer_name', 'columns: ' || v_cols;
  PERFORM t.pass('my_delivery_reviewers: nothing for a deactivated collector; returns only collection_id and reviewer_name');
END $$;
