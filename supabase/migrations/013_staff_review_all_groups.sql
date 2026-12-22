-- CHEMOLEX STAFF REVIEW DELIVERIES FROM EVERY GROUP (pilot feedback, Dec 2026)
--
-- The pilot showed how Chemolex actually works: groups bring their waste to a
-- Chemolex aggregation centre, and Chemolex staff (the site_manager role)
-- confirm the weights for deliveries from any group. They do not manage the
-- groups' sites. Until now a site manager could only review deliveries at
-- sites they were linked to in user_sites, so every new group meant linking
-- every manager by hand, and a missed link hid that group's deliveries.
--
-- 1. can_review_site(): an active site manager may review a delivery at any
--    existing site; an active admin still may too. Every reviewer check goes
--    through this function (collection_logs read policy, review_collection,
--    verified items, evidence storage, reviewable_collector_names), so the
--    change applies everywhere at once. user_sites links for managers are
--    no longer needed but are left in place; they do no harm.
--    Collectors are unchanged: they still submit only to sites they are
--    linked to and read only their own deliveries. Recyclers, inactive
--    users and anon still get nothing.
--
-- 2. sites_read_assigned: site managers may read every site, so each
--    delivery card can show the group's name. Collectors still read only
--    their own sites.
--
-- 3. my_delivery_reviewers(): a collector learns who reviewed (approved or
--    rejected) their own deliveries. profiles_read_self_or_admin (001) lets
--    a collector read only their own profile, so rather than widen it, this
--    returns only the reviewer's full_name, and only for reviewed deliveries
--    the caller submitted while their account is active. Ids that do not
--    qualify are silently omitted.

CREATE OR REPLACE FUNCTION public.can_review_site(p_site_id UUID)
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.sites AS s WHERE s.id = p_site_id)
    AND (
      public.is_active_admin()
      OR EXISTS (
        SELECT 1
        FROM public.profiles AS p
        WHERE p.id = (SELECT auth.uid())
          AND p.role = 'site_manager'::public.user_role
          AND p.is_active = true
      )
    );
$$;

REVOKE ALL ON FUNCTION public.can_review_site(UUID)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_review_site(UUID)
  TO authenticated;

DROP POLICY sites_read_assigned ON public.sites;
CREATE POLICY sites_read_assigned
  ON public.sites FOR SELECT TO authenticated
  USING (
    public.can_review_site(id)
    OR public.is_active_site_member(id)
  );

CREATE OR REPLACE FUNCTION public.my_delivery_reviewers(p_collection_ids UUID[])
RETURNS TABLE (collection_id UUID, reviewer_name TEXT)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT c.id, p.full_name
  FROM public.collection_logs AS c
  JOIN public.profiles AS p ON p.id = c.verified_by
  WHERE c.id = ANY (p_collection_ids)
    AND c.collector_id = (SELECT auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.profiles AS me
      WHERE me.id = (SELECT auth.uid())
        AND me.is_active = true
    );
$$;

REVOKE ALL ON FUNCTION public.my_delivery_reviewers(UUID[])
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.my_delivery_reviewers(UUID[])
  TO authenticated;
