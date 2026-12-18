// People for the admin Users list and a person's page. Reads and writes go
// through admin_list_users(), admin_set_user_role(), admin_set_user_active()
// and admin_set_user_sites() (migration 014) only; clients still cannot
// write profiles or user_sites directly.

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
});

function toUser(row: z.infer<typeof rowSchema>): AdminUser {
  return {
    id: row.user_id,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone,
    role: row.role,
    isActive: row.is_active,
    createdAt: row.created_at,
    lastSignInAt: row.last_sign_in_at,
    siteIds: row.site_ids ?? [],
    siteNames: row.site_names ?? [],
    deliveriesRecorded: row.deliveries_recorded,
    deliveriesReviewed: row.deliveries_reviewed,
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
