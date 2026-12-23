# SQL tests (temporary PostgreSQL stand-in)

These tests check the database rules in `supabase/migrations` against a
**throwaway plain PostgreSQL cluster**. They are a stopgap until pgTAP tests
can run against the real Supabase stack (`supabase start` + `supabase test db`).
At that point these suites should be ported to pgTAP and this harness removed.

## Run

```bash
supabase/tests/sql/run.sh 55432        # any free port, see below
VERBOSE=1 supabase/tests/sql/run.sh 55432   # also print every PASS line
```

Requirements: PostgreSQL server binaries (`initdb`, `pg_ctl`, `psql`) and the
`dblink` extension (`postgresql-contrib`). Set `PG_BIN` if the binaries are not
found via `pg_config --bindir`. Tested with PostgreSQL 14.

`run.sh`:

1. Refuses port 5432, the Supabase local range 54320–54329, any port in
   `supabase/config.toml`, and any port something is already listening on.
2. Creates a temporary cluster (`mktemp -d`, honours `TMPDIR`) listening only
   on `127.0.0.1:<port>` with no Unix socket, then verifies that it is talking
   to that cluster (`cluster_name` + `data_directory`) before doing anything.
3. Builds a template database: `lib/00_supabase_stubs.sql`, every migration
   in file-name order (001 through the PostGIS shim below), `seed.sql`,
   `lib/90_test_helpers.sql` (which also creates the test-only
   `FIXTURE Site 1`–`9` rows that the suites use via `t.site(n)`).
4. Runs every `suites/*.sql` in its own fresh copy of the template and prints
   passed/failed counts per suite.
5. Stops the cluster and deletes the temporary directory on exit, failure,
   Ctrl-C or `kill`.

It never connects to the system PostgreSQL or to Supabase, never uses Docker,
and never touches a remote project.

## Suites

| Suite | Covers |
|---|---|
| `10_access_requests` | anon submission, column grants, validation, site rules (`site_id`), `public_site_options()`, admin review rights, reviewer trigger |
| `20_collections` | insert integrity, offline idempotency, `review_collection()`, payout eligibility, finality, audit events, RLS reads, evidence rows (exact path, stored object, active collector) |
| `30_bootstrap_and_seed` | the 8 real sites (005) and their idempotency, empty seed, `bootstrap_first_admin()` eligibility, concurrency, permissions |
| `40_invitations` | register, verify, failed attempts, lockout, expiry, consume (Auth checks), reissue, revoke (audit), constraints, permissions; sites per role (016): a collector needs a site, a site manager or recycler may have none |
| `50_invitations_concurrency` | concurrent register / reissue / verify / consume / revoke |
| `60_privileges` | exact grant and EXECUTE matrix for every table and function in `public`, ACLs, ownership, RLS, default privileges |
| `70_evidence_storage` | the `collection-evidence` bucket row and the RLS policies on `storage.objects` (against the storage stub) |
| `80_reviewable_collector_names` | `reviewable_collector_names()` (007): names only for collectors with deliveries at the caller's reviewable sites; nothing for collectors, recyclers, inactive or unassigned managers, anon |
| `90_recycler_material_totals` | `recycler_material_totals()` (008): approved lines only, active recycler-visible materials with 0.00 rows, site filter, Nairobi-day date filter and its midnight boundary, access (recycler/admin only), aggregate-only columns |
| `95_site_management` | `admin_create_site()` / `admin_update_site()` (009): active admins only, name normalising and rules, case-insensitive duplicates, rename, deactivate/reactivate (inactive = no new people: assigned collectors still submit, invitations refused), `site_events` audit rows, no direct writes, constraint and index guards |
| `96_material_management` | `admin_create_material()` / `admin_update_material()` / `admin_move_material()` / `admin_delete_material()` (010): active admins only, codes from names, name and role rules, Mixed never verified or deleted, what deactivating does (no reporting, no verifying, out of recycler totals), the last reportable / verifiable guards, moving, deleting only unused materials, `material_events` audit rows, no direct writes, constraint and index guards |
| `97_admin_analytics` | `admin_site_volume()` / `admin_material_breakdown()` / `admin_monthly_trend()` (011): approved verified lines only, Nairobi review days and months (23:30 / 00:00 EAT boundary), active sites listed with zeros and inactive sites only with deliveries, largest material first, empty months as zeros, input checks (22023), active admins only (42501 for every other role and for inactive admins), no EXECUTE for anon / PUBLIC / service_role, internal admin check not callable, aggregate columns only |
| `98_site_locations` | `admin_set_site_location()` (012): active admins only (42501 otherwise), set / move / clear with 6-decimal rounding, one `located` row in `site_events` with the coordinates before and after, refusals (one coordinate, out of range, NaN, 0,0, no change: 22023; unknown site: P0002) record nothing, no direct writes to `sites` or `site_events`, members read their site's coordinates, table constraints |
| `99_staff_review_all_groups` | Migration 013: an active site manager with no `user_sites` links reads every delivery and every site and approves or rejects at any site; inactive managers, collectors and recyclers cannot review; collectors still read only their own deliveries and sites; `my_delivery_reviewers()` gives a collector the reviewer's name for their own reviewed deliveries only (nothing for pending, unknown, NULL or empty ids, other users, a deactivated collector or anon), two columns only |
| `101_admin_dashboard` | Migration 017: `admin_dashboard_summary()`, `admin_delivery_trend()` (day, week from Monday, month), `admin_site_totals()`, `admin_material_totals()`, `admin_recent_activity()` and `admin_list_deliveries()` for active admins only (42501 for every other role, inactive admins and users without a profile; anon cannot execute); Nairobi day boundaries, verified kg only from verified lines of approved deliveries, site and material filters, pending counted now, median review hours, reviewer names, paging with a total count; bad ranges, periods and limits refused with 22023; only `collection_events` is in the Realtime publication |
| `103_evidence_photo_kinds` | Migration 019: `collection_evidence.kind` (load, scale, closeup; existing photos are load), one photo of each kind per delivery, scale and close-up refused until the load photo exists, approval with all three, `kind` insert-only for authenticated |
| `104_account_anonymisation` | Migration 020: `admin_anonymise_user()` for active admins only (never themselves or an admin), what it removes (sign-in, name, phone, groups, invitations, access requests, delivery locations) and keeps (deliveries, reviews, audit rows), `admin_anonymised_photo_paths()` and `admin_forget_removed_photos()` (photo rows go only once their files are gone), `admin_list_users().anonymised_at`, a deleted account can never change again, locations cannot be cleared otherwise, and photo files deletable only by an active admin in an anonymised account's folder |
| `102_group_history` | Migration 018: `my_group_material_months()`, `my_group_month_counts()` and `my_group_deliveries()` for an active collector with one site: every collector of the group, no other group, approval month in Nairobi time, empty months kept, `recorded_by_me` instead of members' names, and `only_mine` for the caller's own deliveries; admins, staff, recyclers, inactive collectors and collectors without a site refused with 42501; bad ranges and limits 22023 |
| `100_admin_user_management` | `admin_list_users()` / `admin_set_user_role()` / `admin_set_user_active()` / `admin_set_user_sites()` (014, 015): a collector's groups are exactly one, and only someone with exactly one group can become a collector (22023); active admins only (42501 for every other role, inactive admins and anon); list with email, phone, role, groups and delivery counts, or one person; role changes between collector, site manager and recycler only (the admin role, own account, another admin, NULL and no change: 22023; unknown user: P0002); deactivating removes access at once and reactivating restores it, own account refused; groups replaced exactly (duplicates ignored, empty removes all; NULLs, admins, no change: 22023; unknown site or user: P0002); one `user_events` row per change and none on a refusal; `user_events` read by active admins only, written by nobody directly; the internal admin check is not callable |

Writing a test: one top-level `DO` block per test, ending in
`PERFORM t.pass('description');`. The runner counts `t.pass(` calls in the
file as the plan and `PASS` notices as passes, so a test that errors or never
runs is reported as failed.

Concurrency tests are deterministic: one session takes a real lock inside an
open transaction, and a second session (dblink) is either refused by
`lock_timeout` or observed blocked through `pg_blocking_pids()` before the
first session commits. No test result depends on sleep timing.

## Differences from Supabase (what this does NOT prove)

- **Stubs, not Supabase.** `auth.users` has only the columns the migrations
  use; `auth.uid()` reads `request.jwt.claim.sub`/`request.jwt.claims` like
  Supabase's. No GoTrue, PostgREST, Storage, Realtime or Edge Functions.
  Roles are simulated with `SET ROLE`, not real JWTs through PostgREST.
- **Storage stub.** `storage.buckets` and `storage.objects` are minimal
  tables, so the real RLS policies from 006 are evaluated by PostgreSQL, but
  the Storage API is not: MIME and size limits, signed URLs, upsert, move
  and delete behaviour are tested only in `../local-stack/functions.mjs`.
- **Privileges are worst case.** The stubs grant ALL on new tables and
  functions in `public` to `anon`, `authenticated` and `service_role` by
  default (classic Supabase automatic exposure), so only explicit REVOKEs
  protect anything. The real project has automatic table exposure disabled,
  so `service_role` table access there may be narrower than here.
- **PostGIS shim.** PostGIS is not installed, so `sites.location` is created
  as `TEXT` with a btree index instead of `geography(POINT, 4326)` with GIST.
  Geometry validation, SRID handling and spatial queries are not tested
  (the real sites have no coordinates yet).
- **PostgreSQL version.** Runs on whatever local server is installed (14
  here); the Supabase project may run a newer major version.
