# Account deletion requests

Google Play requires that people can ask for their Takalex account to be
deleted. The public page is `/delete-account` (in the app under Account →
About → Delete my account, and on the website); requests arrive by email at
takalex@chemolex.co.ke, or through a site manager.

## What an administrator does

1. **Check the request is real.** Find the person in People (search by name,
   phone or email). If the email did not come from the address on their
   account, confirm by calling or messaging the phone number on the account.
2. **If they have deliveries waiting to upload**, ask them to open the app
   with internet first so the deliveries are sent. Anything still on their
   phone is lost.
3. Open their page and tap **Delete account**, then confirm.
4. If the page says some photos could not be removed, tap **Remove photos**
   (safe to repeat) until it says "Photos removed".
5. **Reply to the person** within 30 days of confirming the request, saying
   it is done.

Administrator accounts and your own account cannot be deleted from the app;
ask the developer.

## What deleting does (migration 020, `admin_anonymise_user`)

Removed for good:

- the sign-in: email and phone replaced or cleared, password cleared, sign-in
  identities and sessions deleted, and the account banned, so it can never
  sign in again;
- the name (now "Deleted user") and phone on the profile, and their sites;
- their invitations, and access requests matching their email or phone;
- the photos of their deliveries: the admin website removes the files
  through Storage, then the database forgets the photo records (a record
  whose file is still there is kept, so **Remove photos** can finish it);
- the phone location recorded with each of their deliveries, also in the
  delivery history.

Kept, without their name: their deliveries (material, weights, dates, site
and the review), the reviews they made as a site manager, and the audit
history (`user_events` records who deleted the account and when).

A deleted account is shown as "Deleted" in People and can never be changed
again (role, sites or reactivation are refused by the database).
