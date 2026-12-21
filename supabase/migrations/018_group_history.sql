-- GROUP DELIVERY HISTORY (change 7)
--
-- A collector sees what their whole group (their one site, 015) delivered in
-- a period: verified kg per month and material, deliveries per month, and
-- the list of deliveries, for the History "Summary" and its Excel download.
--
--   my_group_material_months(from, to, only_mine)   verified kg per month and material
--   my_group_month_counts(from, to, only_mine)      submitted / approved / rejected per month
--   my_group_deliveries(from, to, only_mine, limit)  one row per delivery
--
-- only_mine (default false) narrows each one to the deliveries recorded on
-- the caller's own account, for a collector's personal statement.
--
-- Rules:
--   * Only an active collector with exactly one site; the group is that
--     site. Anyone else gets 42501 (admins and staff use the dashboard, 017).
--   * Other members are never named: a delivery only says whether it was
--     recorded on the caller's own account (recorded_by_me). The reviewer's
--     name is shown, as on the collector's own deliveries (013).
--   * Dates are Nairobi calendar days, both inclusive (the app passes the
--     first and last day of the chosen months); at most three years
--     (assert_dashboard_range, 017). Verified kg counts in the month the
--     delivery was approved; submissions in the month they were sent.

-- ---------------------------------------------------------------- group
-- Internal: the caller's group (site), or 42501.
CREATE OR REPLACE FUNCTION public.my_group_site()
RETURNS UUID
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_sites UUID[];
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.profiles AS p
    WHERE p.id = auth.uid() AND p.is_active AND p.role = 'collector'::public.user_role
  ) THEN
    RAISE EXCEPTION 'Only active collectors can view their group''s history' USING ERRCODE = '42501';
  END IF;
  SELECT array_agg(us.site_id) INTO v_sites FROM public.user_sites AS us WHERE us.user_id = auth.uid();
  IF COALESCE(array_length(v_sites, 1), 0) <> 1 THEN
    RAISE EXCEPTION 'Your account needs exactly one site' USING ERRCODE = '42501';
  END IF;
  RETURN v_sites[1];
END;
$$;

REVOKE ALL ON FUNCTION public.my_group_site() FROM PUBLIC, anon, authenticated, service_role;

-- ---------------------------------------------------------------- by material
-- Verified kg per month (Nairobi, first day) and material for the group's
-- deliveries approved in the range. Only months and materials with weight;
-- oldest month first, then the admin-defined material order.
CREATE OR REPLACE FUNCTION public.my_group_material_months(p_from DATE, p_to DATE, p_only_mine BOOLEAN DEFAULT false)
RETURNS TABLE (
  month_start DATE,
  material_code TEXT,
  material_name TEXT,
  verified_weight_kg NUMERIC
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_site UUID;
BEGIN
  v_site := public.my_group_site();
  PERFORM public.assert_dashboard_range(p_from, p_to);

  RETURN QUERY
  SELECT date_trunc('month', c.verified_at AT TIME ZONE 'Africa/Nairobi')::DATE,
         m.code,
         m.display_name,
         sum(vi.weight_kg)::NUMERIC(14, 2)
  FROM public.collection_logs AS c
  JOIN public.collection_verified_items AS vi ON vi.collection_id = c.id
  JOIN public.materials AS m ON m.code = vi.material_code
  WHERE c.site_id = v_site
    AND (NOT COALESCE(p_only_mine, false) OR c.collector_id = auth.uid())
    AND c.status = 'approved'::public.collection_status
    AND c.verified_at >= (p_from::TIMESTAMP AT TIME ZONE 'Africa/Nairobi')
    AND c.verified_at < ((p_to + 1)::TIMESTAMP AT TIME ZONE 'Africa/Nairobi')
  GROUP BY 1, m.code, m.display_name, m.sort_order
  HAVING sum(vi.weight_kg) > 0
  ORDER BY 1, m.sort_order, m.display_name;
END;
$$;

REVOKE ALL ON FUNCTION public.my_group_material_months(DATE, DATE, BOOLEAN) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.my_group_material_months(DATE, DATE, BOOLEAN) TO authenticated;

-- ---------------------------------------------------------------- per month
-- One row per month from the month of p_from to the month of p_to (empty
-- months included): deliveries sent, approved and rejected, and verified kg.
CREATE OR REPLACE FUNCTION public.my_group_month_counts(p_from DATE, p_to DATE, p_only_mine BOOLEAN DEFAULT false)
RETURNS TABLE (
  month_start DATE,
  submitted_count BIGINT,
  approved_count BIGINT,
  rejected_count BIGINT,
  verified_weight_kg NUMERIC
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_site UUID;
  v_start TIMESTAMPTZ;
  v_end TIMESTAMPTZ;
BEGIN
  v_site := public.my_group_site();
  PERFORM public.assert_dashboard_range(p_from, p_to);
  v_start := p_from::TIMESTAMP AT TIME ZONE 'Africa/Nairobi';
  v_end := (p_to + 1)::TIMESTAMP AT TIME ZONE 'Africa/Nairobi';

  RETURN QUERY
  WITH months AS (
    SELECT gs::DATE AS m
    FROM generate_series(date_trunc('month', p_from::TIMESTAMP), date_trunc('month', p_to::TIMESTAMP), INTERVAL '1 month') AS gs
  ),
  group_rows AS (
    SELECT c.id, c.status, c.submitted_at, c.verified_at
    FROM public.collection_logs AS c
    WHERE c.site_id = v_site
      AND (NOT COALESCE(p_only_mine, false) OR c.collector_id = auth.uid())
  ),
  sent AS (
    SELECT date_trunc('month', g.submitted_at AT TIME ZONE 'Africa/Nairobi')::DATE AS m, count(*) AS n
    FROM group_rows AS g
    WHERE g.submitted_at >= v_start AND g.submitted_at < v_end
    GROUP BY 1
  ),
  reviewed AS (
    SELECT date_trunc('month', g.verified_at AT TIME ZONE 'Africa/Nairobi')::DATE AS m,
           count(*) FILTER (WHERE g.status = 'approved'::public.collection_status) AS approved,
           count(*) FILTER (WHERE g.status = 'rejected'::public.collection_status) AS rejected
    FROM group_rows AS g
    WHERE g.status <> 'pending'::public.collection_status
      AND g.verified_at >= v_start AND g.verified_at < v_end
    GROUP BY 1
  ),
  kg AS (
    SELECT date_trunc('month', g.verified_at AT TIME ZONE 'Africa/Nairobi')::DATE AS m, sum(vi.weight_kg) AS kg
    FROM group_rows AS g
    JOIN public.collection_verified_items AS vi ON vi.collection_id = g.id
    WHERE g.status = 'approved'::public.collection_status
      AND g.verified_at >= v_start AND g.verified_at < v_end
    GROUP BY 1
  )
  SELECT months.m,
         COALESCE(sent.n, 0)::BIGINT,
         COALESCE(reviewed.approved, 0)::BIGINT,
         COALESCE(reviewed.rejected, 0)::BIGINT,
         COALESCE(kg.kg, 0)::NUMERIC(14, 2)
  FROM months
  LEFT JOIN sent ON sent.m = months.m
  LEFT JOIN reviewed ON reviewed.m = months.m
  LEFT JOIN kg ON kg.m = months.m
  ORDER BY months.m;
END;
$$;

REVOKE ALL ON FUNCTION public.my_group_month_counts(DATE, DATE, BOOLEAN) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.my_group_month_counts(DATE, DATE, BOOLEAN) TO authenticated;

-- ---------------------------------------------------------------- deliveries
-- The group's deliveries submitted in the range, newest first (p_limit
-- 1-5000). recorded_by_me instead of a member's name.
CREATE OR REPLACE FUNCTION public.my_group_deliveries(
  p_from DATE,
  p_to DATE,
  p_only_mine BOOLEAN DEFAULT false,
  p_limit INTEGER DEFAULT 2000
)
RETURNS TABLE (
  collection_id UUID,
  submitted_at TIMESTAMPTZ,
  site_name TEXT,
  recorded_by_me BOOLEAN,
  reported_material TEXT,
  reported_weight_kg NUMERIC,
  status public.collection_status,
  verified_weight_kg NUMERIC,
  verified_items TEXT,
  reviewer_name TEXT,
  verified_at TIMESTAMPTZ,
  rejection_reason TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
#variable_conflict use_column
DECLARE
  v_site UUID;
BEGIN
  v_site := public.my_group_site();
  PERFORM public.assert_dashboard_range(p_from, p_to);
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 5000 THEN
    RAISE EXCEPTION 'The limit must be between 1 and 5000' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT c.id,
         c.submitted_at,
         s.name,
         c.collector_id = auth.uid(),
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
         c.rejection_reason
  FROM public.collection_logs AS c
  JOIN public.sites AS s ON s.id = c.site_id
  JOIN public.materials AS m ON m.code = c.material_code
  LEFT JOIN public.profiles AS reviewer ON reviewer.id = c.verified_by
  WHERE c.site_id = v_site
    AND (NOT COALESCE(p_only_mine, false) OR c.collector_id = auth.uid())
    AND c.submitted_at >= (p_from::TIMESTAMP AT TIME ZONE 'Africa/Nairobi')
    AND c.submitted_at < ((p_to + 1)::TIMESTAMP AT TIME ZONE 'Africa/Nairobi')
  ORDER BY c.submitted_at DESC, c.id
  LIMIT p_limit;
END;
$$;

REVOKE ALL ON FUNCTION public.my_group_deliveries(DATE, DATE, BOOLEAN, INTEGER) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.my_group_deliveries(DATE, DATE, BOOLEAN, INTEGER) TO authenticated;
