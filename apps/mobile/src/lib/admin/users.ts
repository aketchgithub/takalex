// People for the admin Users list and a person's page. Reads and writes go
// through admin_list_users(), admin_set_user_role(), admin_set_user_active()
// and admin_set_user_sites() (migration 014), and admin_anonymise_user(),
// admin_anonymised_photo_paths() and admin_forget_removed_photos() (020) only; clients still cannot write profiles or user_sites directly.

import { z } from "zod";

import { userWriteErrorMessage, type AdminUser } from "@/lib/admin/userModel";
import { toRemoteError } from "@/lib/outbox/errors";
import { supabase } from "@/lib/supabase";
import { userRoleSchema, type UserRole } from "@/types/auth";

const count = z.union([z.number(), z.string()]).transform((value) => Number(value));

const rowSchema = z.object({
  user_id: z.string().uuid(),
  full_name: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  role: userRoleSchema,
  is_active: z.boolean(),
  created_at: z.string(),
  last_sign_in_at: z.string().nullable(),
  site_ids: z.array(z.string().uuid()).nullable(),
  site_names: z.array(z.string()).nullable(),
  deliveries_recorded: count,
  deliveries_reviewed: count,
  anonymised_at: z.string().nullable(),
});

function toUser(row: z.infer<typeof rowSchema>): AdminUser {
  return {
    id: row.user_id,
    fullName: row.full_name,
    // A deleted account's sign-in address is a placeholder: not shown.
    email: row.anonymised_at ? null : row.email,
    phone: row.phone,
    role: row.role,
    isActive: row.is_active,
    createdAt: row.created_at,
    lastSignInAt: row.last_sign_in_at,
    siteIds: row.site_ids ?? [],
    siteNames: row.site_names ?? [],
    deliveriesRecorded: row.deliveries_recorded,
    deliveriesReviewed: row.deliveries_reviewed,
    anonymisedAt: row.anonymised_at,
  };
}

async function fetchUsers(userId: string | null): Promise<AdminUser[]> {
  const { data, error, status } = await supabase.rpc("admin_list_users", userId ? { p_user_id: userId } : {});
  if (error) {
    console.warn(`[admin] admin_list_users failed: code=${error.code || "none"}`);
    throw new Error(
      status === 0 ? "Could not load people. Check your connection and try again." : "Could not load people. Try again.",
    );
  }
  const parsed = z.array(rowSchema).safeParse(data ?? []);
  if (!parsed.success) throw new Error("The list of people could not be read.");
  return parsed.data.map(toUser);
}

export function listUsers(): Promise<AdminUser[]> {
  return fetchUsers(null);
}

// One person, or null when they no longer exist.
export async function getUser(id: string): Promise<AdminUser | null> {
  return (await fetchUsers(id))[0] ?? null;
}

// Each returns null on success, otherwise a message for the admin.
async function write(name: string, args: Record<string, unknown>): Promise<string | null> {
  try {
    const { error, status } = await supabase.rpc(name, args);
    if (!error) return null;
    console.warn(`[admin] ${name} failed: code=${error.code || "none"}`);
    return userWriteErrorMessage({ ...toRemoteError(error), status });
  } catch (error: unknown) {
    return userWriteErrorMessage(toRemoteError(error));
  }
}

export function setUserRole(id: string, role: Exclude<UserRole, "admin">): Promise<string | null> {
  return write("admin_set_user_role", { p_user_id: id, p_role: role });
}

export function setUserActive(id: string, active: boolean): Promise<string | null> {
  return write("admin_set_user_active", { p_user_id: id, p_active: active });
}

export function setUserSites(id: string, siteIds: string[]): Promise<string | null> {
  return write("admin_set_user_sites", { p_user_id: id, p_site_ids: siteIds });
}

// Deletes (anonymises) the account: see migration 020 for what is removed
// and kept. Cannot be undone.
export function anonymiseUser(id: string): Promise<string | null> {
  return write("admin_anonymise_user", { p_user_id: id });
}

const EVIDENCE_BUCKET = "collection-evidence";
const REMOVE_BATCH = 100;

// Removes the photos of a deleted account (020): asks the database which
// files are left (no slow folder listing), removes them through the Storage
// API (only an anonymised account's folder may be deleted), then has the
// database forget the photo rows whose files are gone. Safe to repeat.
// null on success, else a message for the admin.
export async function removeUserPhotos(id: string): Promise<string | null> {
  const failed = "The account was deleted, but some of their photos could not be removed. Open this page again and tap Remove photos.";
  try {
    const listed = await supabase.rpc("admin_anonymised_photo_paths", { p_user_id: id });
    if (listed.error) {
      console.warn(`[admin] admin_anonymised_photo_paths failed: code=${listed.error.code || "none"}`);
      return failed;
    }
    const parsed = z.array(z.string()).safeParse(listed.data ?? []);
    if (!parsed.success) return failed;
    const paths = parsed.data;
    const bucket = supabase.storage.from(EVIDENCE_BUCKET);
    for (let i = 0; i < paths.length; i += REMOVE_BATCH) {
      const { error } = await bucket.remove(paths.slice(i, i + REMOVE_BATCH));
      if (error) return failed;
    }
    const forgot = await supabase.rpc("admin_forget_removed_photos", { p_user_id: id });
    if (forgot.error) {
      console.warn(`[admin] admin_forget_removed_photos failed: code=${forgot.error.code || "none"}`);
      return failed;
    }
    // Rows whose file is still in storage are kept: something was not removed.
    return Number(forgot.data) === paths.length ? null : failed;
  } catch {
    return failed;
  }
}
