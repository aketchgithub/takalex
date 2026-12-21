-- DELIVERY PHOTO KINDS (change 5)
--
-- A delivery has one required photo of the whole load and up to two
-- optional ones: the scale reading and a close-up of the material.
--
--   collection_evidence.kind  'load' (default), 'scale' or 'closeup'
--   one photo of each kind per delivery (unique index)
--   collectors may supply kind (column grant)
--   a scale or close-up photo is refused until the delivery has its load
--   photo (enforce_collection_evidence_insert), so "at least one photo",
--   which review_collection requires for approval (001), always includes
--   the whole load.
--
-- Existing rows become 'load': until now every delivery had exactly one
-- photo, of the whole load. Storage paths and policies are unchanged
-- ({collector}/{client_record_id}/{photo_uuid}.jpg, 006).

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.collection_evidence
    GROUP BY collection_id HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'A delivery already has more than one photo; check collection_evidence before applying 019';
  END IF;
END $$;

ALTER TABLE public.collection_evidence
  ADD COLUMN kind TEXT NOT NULL DEFAULT 'load'
  CONSTRAINT collection_evidence_kind_check CHECK (kind IN ('load', 'scale', 'closeup'));

CREATE UNIQUE INDEX collection_evidence_one_per_kind
  ON public.collection_evidence (collection_id, kind);

GRANT INSERT (kind) ON public.collection_evidence TO authenticated;

-- Same trigger function as 001 (upload time always the server's), plus the
-- load-photo-first rule. Runs as the inserting user: a collector can read
-- their own evidence rows (collection_evidence SELECT policy, 001).
CREATE OR REPLACE FUNCTION public.enforce_collection_evidence_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.uploaded_at := NOW();
  IF NEW.kind <> 'load' AND NOT EXISTS (
    SELECT 1 FROM public.collection_evidence AS ev
    WHERE ev.collection_id = NEW.collection_id AND ev.kind = 'load'
  ) THEN
    RAISE EXCEPTION 'Add the photo of the whole load before the other photos'
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.enforce_collection_evidence_insert()
  FROM PUBLIC, anon, authenticated, service_role;
