// The admin Users list and a person's page: filters, wording and error
// messages. Pure TypeScript (tested by userModel.test.ts).

import { isNetworkError } from "../outbox/errors.ts";
import type { RemoteError } from "../outbox/types.ts";
import type { UserRole } from "../../types/auth.ts";

export type AdminUser = {
  id: string;
  fullName: string | null;
  email: string | null;
  phone: string | null;
  role: UserRole;
  isActive: boolean;
  createdAt: string;
  lastSignInAt: string | null;
  siteIds: string[];
  siteNames: string[];
  deliveriesRecorded: number;
  deliveriesReviewed: number;
  // When the account was deleted (anonymised, migration 020), or null.
  anonymisedAt: string | null;
};

export type UserFilter = "all" | "collector" | "site_manager" | "recycler" | "admin" | "inactive";

export const USER_FILTERS: { value: UserFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "collector", label: "Collectors" },
  { value: "site_manager", label: "Site managers" },
  { value: "recycler", label: "Recyclers" },
  { value: "admin", label: "Admins" },
  { value: "inactive", label: "Inactive" },
];

// The roles an admin can give here; admins are made by hand only (014).
export const ASSIGNABLE_ROLES: { value: Exclude<UserRole, "admin">; label: string }[] = [
  { value: "collector", label: "Collector" },
  { value: "site_manager", label: "Site manager" },
  { value: "recycler", label: "Recycler" },
];

// Role filters show active people only; "Inactive" shows everyone inactive.
// The search matches the name, email or phone, ignoring case.
export function filterUsers(users: AdminUser[], filter: UserFilter, query: string): AdminUser[] {
  const q = query.trim().toLowerCase();
  return users.filter((user) => {
    if (filter === "inactive" && user.isActive) return false;
    if (filter !== "all" && filter !== "inactive" && (user.role !== filter || !user.isActive)) return false;
    if (!q) return true;
    return [user.fullName, user.email, user.phone].some((value) => value?.toLowerCase().includes(q));
  });
}

export function displayName(user: AdminUser): string {
  return user.fullName?.trim() || user.email || "Name not set";
}

// "3 sites" / "Youthprinua" / "No sites"
export function sitesLabel(user: AdminUser): string {
  if (user.role === "admin") return "All sites (admin)";
  if (user.role === "site_manager") return "All sites";
  if (user.siteNames.length === 0) return "No sites";
  if (user.siteNames.length <= 2) return user.siteNames.join(", ");
  return `${user.siteNames.length} sites`;
}

export function statusBadge(user: AdminUser): { label: string; tone: "green" | "grey" } {
  if (user.anonymisedAt) return { label: "Deleted", tone: "grey" };
  return user.isActive ? { label: "Active", tone: "green" } : { label: "Inactive", tone: "grey" };
}

// What an admin may change on this person's page. A deleted (anonymised)
// account can never change again (migration 020); admins and your own
// account cannot be deleted here.
export function allowedChanges(
  user: AdminUser,
  myId: string | null,
): { role: boolean; access: boolean; sites: boolean; remove: boolean } {
  if (user.anonymisedAt) return { role: false, access: false, sites: false, remove: false };
  const self = myId !== null && user.id === myId;
  const admin = user.role === "admin";
  return { role: !self && !admin, access: !self, sites: !admin, remove: !self && !admin };
}


export function sameSites(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((id) => set.has(id));
}

export function toggleSite(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id];
}

// A collector records at exactly one site (migration 015), so choosing a
// site replaces their current one; other roles may have several.
export function chooseSite(role: UserRole, ids: string[], id: string): string[] {
  return role === "collector" ? [id] : toggleSite(ids, id);
}

export const COLLECTOR_ONE_SITE = "A collector needs exactly one site.";

export function sitesWarning(role: UserRole, siteIds: string[]): string | null {
  return role === "collector" && siteIds.length !== 1 ? COLLECTOR_ONE_SITE : null;
}

// Why a role cannot be given yet, or null. Becoming a collector needs
// exactly one site already (migration 015).
export function roleChangeProblem(user: AdminUser, role: UserRole): string | null {
  if (role === "collector" && user.siteIds.length !== 1) {
    return "A collector needs exactly one site. Set their site below first, then change the role.";
  }
  return null;
}

export function userWriteErrorMessage(error: RemoteError): string {
  if (isNetworkError(error)) return "Could not reach Takalex. Check your connection and try again.";
  switch (error.code) {
    case "42501":
      return "Only an active administrator can manage users.";
    case "P0002":
      return error.message === "Group not found"
        ? "One of the sites no longer exists. Reload and try again."
        : "This person was not found. Reload and try again.";
    case "22023":
      // The database (014, 015) says "group"; the app says "site".
      return error.message === "Nothing to change"
        ? "Nothing to change."
        : error.message.replace(/\bgroup(s?)\b/g, "site$1");
    default:
      return "Could not save the change. Try again.";
  }
}
