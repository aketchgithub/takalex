-- ADMIN DASHBOARD (change 6)
--
-- Read-only functions for the admin dashboard and deliveries list, plus
-- Realtime for collection_events so the dashboard refreshes itself when a
-- delivery is submitted or reviewed.
--
--   admin_dashboard_summary(from, to, site, material)    headline numbers
--   admin_delivery_trend(from, to, bucket, site, material) per day, week or month
--   admin_site_totals(from, to, material)                 per site
--   admin_material_totals(from, to, site)                 per verified material
--   admin_recent_activity(limit, site)                    latest submissions and reviews
--   admin_list_deliveries(from, to, site, material, status, limit, offset)
--                                                         one row per delivery
--
-- Conventions (as in 011):
--   * Dates are Nairobi calendar days, both inclusive and required:
--     [p_from 00:00 EAT, p_to + 1 day 00:00 EAT). The app passes them, so
--     results never depend on the database clock.
--   * Verified kg comes only from the manager-verified lines
--     (collection_verified_items) of approved deliveries, counted on the day
--     they were reviewed (verified_at). Collector-reported weight is shown
--     in the deliveries list and the activity feed, labelled as reported,
--     and never added to verified totals.
--   * Submissions are counted on the day they reached the server
--     (submitted_at).
--   * Filters: p_site_id NULL = every site. p_material_code NULL = every
--     material; otherwise a delivery matches when the collector reported
--     that material or a verified line has it, and verified kg counts only
--     the lines of that material.
--   * Access: only an active administrator (assert_active_admin_for_analytics,
--     011). Anyone else gets 42501; bad arguments get 22023; anon cannot
--     execute them at all.

-- ---------------------------------------------------------------- arguments
-- Internal: shared argument checks. owner_only, like the admin check.
CREATE OR REPLACE FUNCTION public.assert_dashboard_range(p_from DATE, p_to DATE)
RETURNS VOID
LANGUAGE plpgsql
IMMUTABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF p_from IS NULL OR p_to IS NULL THEN
    RAISE EXCEPTION 'Both dates are required' USING ERRCODE = '22023';
  END IF;
  IF p_from > p_to THEN
    RAISE EXCEPTION 'The start date must not be after the end date' USING ERRCODE = '22023';
  END IF;
  IF p_to - p_from > 1100 THEN
    RAISE EXCEPTION 'The date range must be at most three years' USING ERRCODE = '22023';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.assert_dashboard_range(DATE, DATE)
  FROM PUBLIC, anon, authenticated, service_role;

-- ---------------------------------------------------------------- summary
-- One row of headline numbers for the range and filters:
--   verified_weight_kg  verified kg of deliveries approved in the range
--   approved_count      deliveries approved in the range
--   rejected_count      deliveries rejected in the range
--   submitted_count     deliveries submitted in the range
--   pending_count       deliveries waiting for review now (any date)
--   active_collectors   collectors who submitted in the range
--   median_review_hours median hours from submission to review, for the
--                       deliveries reviewed in the range (NULL if none)
CREATE OR REPLACE FUNCTION public.admin_dashboard_summary(
  p_from DATE,
  p_to DATE,
  p_site_id UUID DEFAULT NULL,
  p_material_code TEXT DEFAULT NULL
)
RETURNS TABLE (
  verified_weight_kg NUMERIC,
  approved_count BIGINT,
  rejected_count BIGINT,
  submitted_count BIGINT,
  pending_count BIGINT,
  active_collectors BIGINT,
  median_review_hours NUMERIC
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_start TIMESTAMPTZ;
  v_end TIMESTAMPTZ;
BEGIN
  PERFORM public.assert_active_admin_for_analytics();
  PERFORM public.assert_dashboard_range(p_from, p_to);
  v_start := p_from::TIMESTAMP AT TIME ZONE 'Africa/Nairobi';
  v_end := (p_to + 1)::TIMESTAMP AT TIME ZONE 'Africa/Nairobi';

  RETURN QUERY
  WITH matching AS (
    SELECT c.*
    FROM public.collection_logs AS c
    WHERE (p_site_id IS NULL OR c.site_id = p_site_id)
      AND (p_material_code IS NULL
           OR c.material_code = p_material_code
           OR EXISTS (SELECT 1 FROM public.collection_verified_items AS vi
                      WHERE vi.collection_id = c.id AND vi.material_code = p_material_code))
  ),
  reviewed AS (
    SELECT m.* FROM matching AS m
    WHERE m.status <> 'pending'::public.collection_status
      AND m.verified_at >= v_start AND m.verified_at < v_end
  ),
  submitted AS (
    SELECT m.* FROM matching AS m
    WHERE m.submitted_at >= v_start AND m.submitted_at < v_end
  )
  SELECT
    COALESCE((SELECT sum(vi.weight_kg)
              FROM reviewed AS r
              JOIN public.collection_verified_items AS vi ON vi.collection_id = r.id
              WHERE r.status = 'approved'::public.collection_status
                AND (p_material_code IS NULL OR vi.material_code = p_material_code)), 0)::NUMERIC(14, 2),
    (SELECT count(*) FROM reviewed AS r WHERE r.status = 'approved'::public.collection_status)::BIGINT,
    (SELECT count(*) FROM reviewed AS r WHERE r.status = 'rejected'::public.collection_status)::BIGINT,
    (SELECT count(*) FROM submitted)::BIGINT,
    (SELECT count(*) FROM matching AS m WHERE m.status = 'pending'::public.collection_status)::BIGINT,
    (SELECT count(DISTINCT s.collector_id) FROM submitted AS s)::BIGINT,
    (SELECT round((percentile_cont(0.5) WITHIN GROUP (
               ORDER BY extract(EPOCH FROM (r.verified_at - r.submitted_at)) / 3600.0))::NUMERIC, 1)
     FROM reviewed AS r);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_dashboard_summary(DATE, DATE, UUID, TEXT)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_dashboard_summary(DATE, DATE, UUID, TEXT) TO authenticated;

-- ---------------------------------------------------------------- trend
-- One row per day, week (Monday start) or month (Nairobi time) from the
-- bucket containing p_from to the bucket containing p_to, oldest first,
-- including empty buckets. Only activity inside p_from..p_to is counted,
-- so the totals match admin_dashboard_summary for the same arguments.
-- At most 92 days, 104 weeks or 36 months.
CREATE OR REPLACE FUNCTION public.admin_delivery_trend(
  p_from DATE,
  p_to DATE,
  p_bucket TEXT,
  p_site_id UUID DEFAULT NULL,
  p_material_code TEXT DEFAULT NULL
)
RETURNS TABLE (
  bucket_start DATE,
  verified_weight_kg NUMERIC,
  approved_count BIGINT,
  rejected_count BIGINT,
  submitted_count BIGINT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_start TIMESTAMPTZ;
  v_end TIMESTAMPTZ;
  v_first DATE;
  v_last DATE;
  v_step INTERVAL;
  v_buckets INTEGER;
BEGIN
  PERFORM public.assert_active_admin_for_analytics();
  PERFORM public.assert_dashboard_range(p_from, p_to);
  IF p_bucket IS NULL OR p_bucket NOT IN ('day', 'week', 'month') THEN
    RAISE EXCEPTION 'The period must be day, week or month' USING ERRCODE = '22023';
  END IF;

  v_first := date_trunc(p_bucket, p_from::TIMESTAMP)::DATE;
  v_last := date_trunc(p_bucket, p_to::TIMESTAMP)::DATE;
  v_step := ('1 ' || p_bucket)::INTERVAL;
  v_buckets := CASE p_bucket
    WHEN 'day' THEN v_last - v_first + 1
    WHEN 'week' THEN (v_last - v_first) / 7 + 1
    ELSE (extract(YEAR FROM v_last)::INTEGER * 12 + extract(MONTH FROM v_last)::INTEGER)
       - (extract(YEAR FROM v_first)::INTEGER * 12 + extract(MONTH FROM v_first)::INTEGER) + 1
  END;
  IF (p_bucket = 'day' AND v_buckets > 92)
     OR (p_bucket = 'week' AND v_buckets > 104)
     OR (p_bucket = 'month' AND v_buckets > 36) THEN
    RAISE EXCEPTION 'Too many periods: choose a shorter range or a longer period' USING ERRCODE = '22023';
  END IF;

  v_start := p_from::TIMESTAMP AT TIME ZONE 'Africa/Nairobi';
  v_end := (p_to + 1)::TIMESTAMP AT TIME ZONE 'Africa/Nairobi';

  RETURN QUERY
  WITH buckets AS (
    SELECT gs::DATE AS b
    FROM generate_series(v_first::TIMESTAMP, v_last::TIMESTAMP, v_step) AS gs
  ),
  matching AS (
    SELECT c.id, c.status, c.submitted_at, c.verified_at
    FROM public.collection_logs AS c
    WHERE (p_site_id IS NULL OR c.site_id = p_site_id)
      AND (p_material_code IS NULL
           OR c.material_code = p_material_code
           OR EXISTS (SELECT 1 FROM public.collection_verified_items AS vi
                      WHERE vi.collection_id = c.id AND vi.material_code = p_material_code))
  ),
  reviewed AS (
    SELECT m.id, m.status,
           date_trunc(p_bucket, m.verified_at AT TIME ZONE 'Africa/Nairobi')::DATE AS b
    FROM matching AS m
    WHERE m.status <> 'pending'::public.collection_status
      AND m.verified_at >= v_start AND m.verified_at < v_end
  ),
  weights AS (
    SELECT r.b, sum(vi.weight_kg) AS kg
    FROM reviewed AS r
    JOIN public.collection_verified_items AS vi ON vi.collection_id = r.id
    WHERE r.status = 'approved'::public.collection_status
      AND (p_material_code IS NULL OR vi.material_code = p_material_code)
    GROUP BY r.b
  ),
  review_counts AS (
    SELECT r.b,
           count(*) FILTER (WHERE r.status = 'approved'::public.collection_status) AS approved,
           count(*) FILTER (WHERE r.status = 'rejected'::public.collection_status) AS rejected
    FROM reviewed AS r
    GROUP BY r.b
  ),
  submissions AS (
    SELECT date_trunc(p_bucket, m.submitted_at AT TIME ZONE 'Africa/Nairobi')::DATE AS b,
           count(*) AS n
    FROM matching AS m
    WHERE m.submitted_at >= v_start AND m.submitted_at < v_end
    GROUP BY 1
  )
  SELECT buckets.b,
         COALESCE(w.kg, 0)::NUMERIC(14, 2),
         COALESCE(k.approved, 0)::BIGINT,
         COALESCE(k.rejected, 0)::BIGINT,
         COALESCE(s.n, 0)::BIGINT
  FROM buckets
  LEFT JOIN weights AS w ON w.b = buckets.b
  LEFT JOIN review_counts AS k ON k.b = buckets.b
  LEFT JOIN submissions AS s ON s.b = buckets.b
  ORDER BY buckets.b;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_delivery_trend(DATE, DATE, TEXT, UUID, TEXT)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_delivery_trend(DATE, DATE, TEXT, UUID, TEXT) TO authenticated;

-- ---------------------------------------------------------------- per site
-- Per site: verified kg and approved deliveries reviewed in the range, and
-- deliveries waiting for review now. Every active site is listed (0 when
-- empty); an inactive site only when it has activity. Largest first.
CREATE OR REPLACE FUNCTION public.admin_site_totals(
  p_from DATE,
  p_to DATE,
  p_material_code TEXT DEFAULT NULL
)
RETURNS TABLE (
  site_id UUID,
  site_name TEXT,
  site_active BOOLEAN,
  verified_weight_kg NUMERIC,
  approved_count BIGINT,
  pending_count BIGINT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_start TIMESTAMPTZ;
  v_end TIMESTAMPTZ;
BEGIN
  PERFORM public.assert_active_admin_for_analytics();
  PERFORM public.assert_dashboard_range(p_from, p_to);
  v_start := p_from::TIMESTAMP AT TIME ZONE 'Africa/Nairobi';
  v_end := (p_to + 1)::TIMESTAMP AT TIME ZONE 'Africa/Nairobi';

  RETURN QUERY
  WITH matching AS (
    SELECT c.id, c.site_id, c.status, c.verified_at
    FROM public.collection_logs AS c
    WHERE p_material_code IS NULL
       OR c.material_code = p_material_code
       OR EXISTS (SELECT 1 FROM public.collection_verified_items AS vi
                  WHERE vi.collection_id = c.id AND vi.material_code = p_material_code)
  ),
  approved AS (
    SELECT m.id, m.site_id FROM matching AS m
    WHERE m.status = 'approved'::public.collection_status
      AND m.verified_at >= v_start AND m.verified_at < v_end
  ),
  kg AS (
    SELECT a.site_id, sum(vi.weight_kg) AS kg
    FROM approved AS a
    JOIN public.collection_verified_items AS vi ON vi.collection_id = a.id
    WHERE p_material_code IS NULL OR vi.material_code = p_material_code
    GROUP BY a.site_id
  ),
  approved_n AS (
    SELECT a.site_id, count(*) AS n FROM approved AS a GROUP BY a.site_id
  ),
  pending_n AS (
    SELECT m.site_id, count(*) AS n FROM matching AS m
    WHERE m.status = 'pending'::public.collection_status
    GROUP BY m.site_id
  )
  SELECT s.id,
         s.name,
         s.active,
         COALESCE(kg.kg, 0)::NUMERIC(14, 2),
         COALESCE(an.n, 0)::BIGINT,
         COALESCE(pn.n, 0)::BIGINT
  FROM public.sites AS s
  LEFT JOIN kg ON kg.site_id = s.id
  LEFT JOIN approved_n AS an ON an.site_id = s.id
  LEFT JOIN pending_n AS pn ON pn.site_id = s.id
  WHERE s.active OR an.site_id IS NOT NULL OR pn.site_id IS NOT NULL
  ORDER BY COALESCE(kg.kg, 0) DESC, s.name;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_site_totals(DATE, DATE, TEXT)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_site_totals(DATE, DATE, TEXT) TO authenticated;

-- ---------------------------------------------------------------- per material
-- Verified kg per material of deliveries approved in the range, optionally
-- for one site. Only materials with weight; largest first.
CREATE OR REPLACE FUNCTION public.admin_material_totals(
  p_from DATE,
  p_to DATE,
  p_site_id UUID DEFAULT NULL
)
RETURNS TABLE (
  material_code TEXT,
  display_name TEXT,
  verified_weight_kg NUMERIC
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.assert_active_admin_for_analytics();
  PERFORM public.assert_dashboard_range(p_from, p_to);

  RETURN QUERY
  SELECT m.code,
         m.display_name,
         sum(vi.weight_kg)::NUMERIC(14, 2)
  FROM public.collection_verified_items AS vi
  JOIN public.collection_logs AS c ON c.id = vi.collection_id
  JOIN public.materials AS m ON m.code = vi.material_code
  WHERE c.status = 'approved'::public.collection_status
    AND (p_site_id IS NULL OR c.site_id = p_site_id)
    AND c.verified_at >= (p_from::TIMESTAMP AT TIME ZONE 'Africa/Nairobi')
    AND c.verified_at < ((p_to + 1)::TIMESTAMP AT TIME ZONE 'Africa/Nairobi')
  GROUP BY m.code, m.display_name, m.sort_order
  HAVING sum(vi.weight_kg) > 0
  ORDER BY sum(vi.weight_kg) DESC, m.sort_order, m.display_name;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_material_totals(DATE, DATE, UUID)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_material_totals(DATE, DATE, UUID) TO authenticated;

-- ---------------------------------------------------------------- activity
-- The latest submissions and reviews, newest first (p_limit 1-100),
-- optionally for one site. weight_kg is the collector-reported weight for a
-- submission and the verified total for an approval (NULL for a
-- rejection); weight_is_verified says which.
CREATE OR REPLACE FUNCTION public.admin_recent_activity(
  p_limit INTEGER DEFAULT 20,
  p_site_id UUID DEFAULT NULL
)
RETURNS TABLE (
  event_id UUID,
  occurred_at TIMESTAMPTZ,
  action TEXT,
  collection_id UUID,
  site_name TEXT,
  actor_name TEXT,
  collector_name TEXT,
  material_name TEXT,
  weight_kg NUMERIC,
  weight_is_verified BOOLEAN
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.assert_active_admin_for_analytics();
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION 'The limit must be between 1 and 100' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT e.id,
         e.created_at,
         e.action,
         c.id,
         s.name,
         actor.full_name,
         collector.full_name,
         m.display_name,
         CASE e.action
           WHEN 'submitted' THEN c.reported_weight_kg
           WHEN 'approved' THEN c.verified_weight_kg
         END::NUMERIC(14, 2),
         e.action = 'approved'
  FROM public.collection_events AS e
  JOIN public.collection_logs AS c ON c.id = e.collection_id
  JOIN public.sites AS s ON s.id = c.site_id
  JOIN public.materials AS m ON m.code = c.material_code
  LEFT JOIN public.profiles AS actor ON actor.id = e.actor_id
  LEFT JOIN public.profiles AS collector ON collector.id = c.collector_id
  WHERE p_site_id IS NULL OR c.site_id = p_site_id
  ORDER BY e.created_at DESC, e.id
  LIMIT p_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_recent_activity(INTEGER, UUID)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_recent_activity(INTEGER, UUID) TO authenticated;

-- ---------------------------------------------------------------- deliveries
-- One row per delivery submitted in the range, newest first, with who
-- reviewed it. p_status NULL = any status. p_limit 1-5000 (the app pages
-- the list and downloads up to 5000 rows as CSV); total_count is the number
-- of matching deliveries before limit and offset.
-- verified_items is a readable summary of the verified lines, for example
-- "HDPE 4.00 kg, PET 1.00 kg" (alphabetical by material name).
CREATE OR REPLACE FUNCTION public.admin_list_deliveries(
  p_from DATE,
  p_to DATE,
  p_site_id UUID DEFAULT NULL,
  p_material_code TEXT DEFAULT NULL,
  p_status public.collection_status DEFAULT NULL,
  p_limit INTEGER DEFAULT 50,
  p_offset INTEGER DEFAULT 0
)
RETURNS TABLE (
  collection_id UUID,
  submitted_at TIMESTAMPTZ,
  site_name TEXT,
  collector_name TEXT,
  reported_material TEXT,
  reported_weight_kg NUMERIC,
  status public.collection_status,
  verified_weight_kg NUMERIC,
  verified_items TEXT,
  reviewer_name TEXT,
  verified_at TIMESTAMPTZ,
  rejection_reason TEXT,
  total_count BIGINT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
BEGIN
  PERFORM public.assert_active_admin_for_analytics();
  PERFORM public.assert_dashboard_range(p_from, p_to);
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 5000 THEN
    RAISE EXCEPTION 'The limit must be between 1 and 5000' USING ERRCODE = '22023';
  END IF;
  IF p_offset IS NULL OR p_offset < 0 THEN
    RAISE EXCEPTION 'The offset must not be negative' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH matching AS (
    SELECT c.*
    FROM public.collection_logs AS c
    WHERE c.submitted_at >= (p_from::TIMESTAMP AT TIME ZONE 'Africa/Nairobi')
      AND c.submitted_at < ((p_to + 1)::TIMESTAMP AT TIME ZONE 'Africa/Nairobi')
      AND (p_site_id IS NULL OR c.site_id = p_site_id)
      AND (p_status IS NULL OR c.status = p_status)
      AND (p_material_code IS NULL
           OR c.material_code = p_material_code
           OR EXISTS (SELECT 1 FROM public.collection_verified_items AS vi
                      WHERE vi.collection_id = c.id AND vi.material_code = p_material_code))
  )
  SELECT c.id,
         c.submitted_at,
         s.name,
         collector.full_name,
         m.display_name,
         c.reported_weight_kg::NUMERIC(14, 2),
         c.status,
         c.verified_weight_kg::NUMERIC(14, 2),
         (SELECT string_agg(vm.display_name || ' ' || to_char(vi.weight_kg, 'FM999999990.00') || ' kg',
                            ', ' ORDER BY vm.display_name)
          FROM public.collection_verified_items AS vi
          JOIN public.materials AS vm ON vm.code = vi.material_code
          WHERE vi.collection_id = c.id),
         reviewer.full_name,
         c.verified_at,
         c.rejection_reason,
         count(*) OVER ()
  FROM matching AS c
  JOIN public.sites AS s ON s.id = c.site_id
  JOIN public.materials AS m ON m.code = c.material_code
  LEFT JOIN public.profiles AS collector ON collector.id = c.collector_id
  LEFT JOIN public.profiles AS reviewer ON reviewer.id = c.verified_by
  ORDER BY c.submitted_at DESC, c.id
  LIMIT p_limit OFFSET p_offset;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_deliveries(DATE, DATE, UUID, TEXT, public.collection_status, INTEGER, INTEGER)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_list_deliveries(DATE, DATE, UUID, TEXT, public.collection_status, INTEGER, INTEGER)
  TO authenticated;

-- ---------------------------------------------------------------- realtime
-- Publish collection_events (one row per submission, approval or
-- rejection) to Supabase Realtime. Realtime applies each subscriber's RLS
-- (events_read_permitted, 001), so nobody receives an event they could not
-- already read with a SELECT; the dashboard uses an event only as a signal
-- to reload the aggregates above. Skipped where the publication does not
-- exist (the plain-PostgreSQL test cluster creates its own stand-in).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_catalog.pg_publication_tables
       WHERE pubname = 'supabase_realtime'
         AND schemaname = 'public'
         AND tablename = 'collection_events'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.collection_events;
  END IF;
END $$;
