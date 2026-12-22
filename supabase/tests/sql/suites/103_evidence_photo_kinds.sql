-- DELIVERY PHOTO KINDS (migration 019): collection_evidence.kind is load,
-- scale or closeup; one of each per delivery; scale and close-up only after
-- the load photo; approval still needs a photo (so always the load photo).
SET client_min_messages = notice;

DO $$ BEGIN
  PERFORM t.mkuser('c1', 'c1@example.test', true);
  PERFORM t.set_profile(t.id('c1'), 'collector', true);
  PERFORM t.assign(t.id('c1'), t.site(1));
  PERFORM t.mkuser('m1', 'm1@example.test', true);
  PERFORM t.set_profile(t.id('m1'), 'site_manager', true);
END $$;

CREATE FUNCTION t.k_submit(p_key TEXT) RETURNS UUID LANGUAGE plpgsql AS $$
DECLARE v_rec UUID := gen_random_uuid(); v_id UUID;
BEGIN
  PERFORM t.as_user(t.id('c1'));
  INSERT INTO public.collection_logs (client_record_id, site_id, material_code, reported_weight_kg)
  VALUES (v_rec, t.site(1), 'PET', 5);
  PERFORM t.become('postgres');
  SELECT id INTO STRICT v_id FROM public.collection_logs WHERE collector_id = t.id('c1') AND client_record_id = v_rec;
  PERFORM t.put(p_key || '_rec', v_rec);
  RETURN t.put(p_key, v_id);
END $$;

-- Uploads an object for c1's delivery and adds its evidence row as c1.
CREATE FUNCTION t.k_photo(p_key TEXT, p_kind TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE v_path TEXT;
BEGIN
  v_path := t.put_object(t.evidence_path(t.id('c1'), t.id(p_key || '_rec')));
  PERFORM t.as_user(t.id('c1'));
  IF p_kind IS NULL THEN
    INSERT INTO public.collection_evidence (collection_id, storage_path, content_type)
    VALUES (t.id(p_key), v_path, 'image/jpeg');
  ELSE
    INSERT INTO public.collection_evidence (collection_id, storage_path, content_type, kind)
    VALUES (t.id(p_key), v_path, 'image/jpeg', p_kind);
  END IF;
  PERFORM t.become('postgres');
END $$;

DO $$ BEGIN
  PERFORM t.k_submit('d1');
  PERFORM t.k_submit('d2');
END $$;

-- 1: the three kinds, load first, one of each
DO $$
DECLARE v_kinds TEXT;
BEGIN
  PERFORM t.k_photo('d1', NULL);          -- no kind given: the load photo
  PERFORM t.k_photo('d1', 'scale');
  PERFORM t.k_photo('d1', 'closeup');
  SELECT string_agg(kind, ',' ORDER BY kind) INTO v_kinds FROM public.collection_evidence WHERE collection_id = t.id('d1');
  ASSERT v_kinds = 'closeup,load,scale', v_kinds;
  PERFORM t.pass('a delivery takes a load photo (the default kind), then a scale and a close-up photo');
END $$;

-- 2: scale or close-up before the load photo is refused
DO $$
DECLARE k TEXT; v_msg TEXT;
BEGIN
  FOREACH k IN ARRAY ARRAY['scale', 'closeup'] LOOP
    BEGIN
      PERFORM t.k_photo('d2', k);
      RAISE EXCEPTION '% accepted before the load photo', k;
    EXCEPTION WHEN check_violation THEN
      GET STACKED DIAGNOSTICS v_msg = MESSAGE_TEXT;
      PERFORM t.become('postgres');
      ASSERT v_msg = 'Add the photo of the whole load before the other photos', v_msg;
    END;
  END LOOP;
  ASSERT NOT EXISTS (SELECT 1 FROM public.collection_evidence WHERE collection_id = t.id('d2'));
  -- after the load photo they are accepted
  PERFORM t.k_photo('d2', 'load');
  PERFORM t.k_photo('d2', 'scale');
  ASSERT (SELECT count(*) FROM public.collection_evidence WHERE collection_id = t.id('d2')) = 2;
  PERFORM t.pass('scale and close-up photos are refused (23514) until the delivery has its load photo');
END $$;

-- 3: one photo of each kind; unknown kinds refused
DO $$
DECLARE k TEXT;
BEGIN
  FOREACH k IN ARRAY ARRAY['load', 'scale'] LOOP
    BEGIN
      PERFORM t.k_photo('d1', k);
      RAISE EXCEPTION 'second % photo accepted', k;
    EXCEPTION WHEN unique_violation THEN
      PERFORM t.become('postgres');
    END;
  END LOOP;
  BEGIN
    PERFORM t.k_photo('d2', 'receipt');
    RAISE EXCEPTION 'unknown kind accepted';
  EXCEPTION WHEN check_violation THEN
    PERFORM t.become('postgres');
  END;
  ASSERT (SELECT count(*) FROM public.collection_evidence WHERE collection_id = t.id('d1')) = 3;
  PERFORM t.pass('at most one photo of each kind per delivery (23505); only load, scale and closeup (23514)');
END $$;

-- 4: approval works with the photos; kind cannot be changed afterwards
DO $$ BEGIN
  PERFORM t.as_user(t.id('m1'));
  PERFORM public.review_collection(t.id('d1'), true, '[{"material_code":"PET","weight_kg":4.5}]', NULL);
  PERFORM t.become('postgres');
  ASSERT (SELECT status FROM public.collection_logs WHERE id = t.id('d1')) = 'approved';
  ASSERT NOT has_column_privilege('authenticated', 'public.collection_evidence', 'kind', 'UPDATE');
  ASSERT has_column_privilege('authenticated', 'public.collection_evidence', 'kind', 'INSERT');
  ASSERT NOT has_column_privilege('anon', 'public.collection_evidence', 'kind', 'INSERT');
  PERFORM t.pass('a delivery with all three photos is approved; kind is insert-only for authenticated, nothing for anon');
END $$;
