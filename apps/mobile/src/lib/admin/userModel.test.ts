// node --experimental-strip-types --test (npm run test:unit)
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  allowedChanges,
  displayName,
  filterUsers,
  sitesLabel,
  chooseSite,
  sitesWarning,
  roleChangeProblem,
  sameSites,
  statusBadge,
  toggleSite,
  userWriteErrorMessage,
  type AdminUser,
} from "./userModel.ts";

const user = (over: Partial<AdminUser> = {}): AdminUser => ({
  id: "u1",
  fullName: "Mary Njeri",
  email: "mary@example.com",
  phone: "+254700000001",
  role: "collector",
  isActive: true,
  createdAt: "2026-12-01T08:00:00Z",
  lastSignInAt: null,
  siteIds: ["s1"],
  siteNames: ["Youthprinua"],
  deliveriesRecorded: 2,
  deliveriesReviewed: 0,
  anonymisedAt: null,
  ...over,
});

describe("filterUsers", () => {
  const list = [
    user({ id: "a" }),
    user({ id: "b", fullName: "Evans Otieno", email: "evans@example.com", role: "site_manager" }),
    user({ id: "c", fullName: "Old Collector", isActive: false }),
    user({ id: "d", fullName: "Martina", role: "admin" }),
  ];
  const ids = (users: AdminUser[]) => users.map((u) => u.id);

  it("filters by role, active people only", () => {
    assert.deepEqual(ids(filterUsers(list, "all", "")), ["a", "b", "c", "d"]);
    assert.deepEqual(ids(filterUsers(list, "collector", "")), ["a"]);
    assert.deepEqual(ids(filterUsers(list, "site_manager", "")), ["b"]);
    assert.deepEqual(ids(filterUsers(list, "admin", "")), ["d"]);
    assert.deepEqual(ids(filterUsers(list, "inactive", "")), ["c"]);
  });
  it("searches name, email and phone, ignoring case and spaces", () => {
    assert.deepEqual(ids(filterUsers(list, "all", "  EVANS ")), ["b"]);
    assert.deepEqual(ids(filterUsers(list, "all", "evans@")), ["b"]);
    assert.equal(filterUsers(list, "all", "700000001").length, 4);
    assert.deepEqual(ids(filterUsers(list, "collector", "evans")), []);
  });
});

describe("wording", () => {
  it("names the person, falling back to the email", () => {
    assert.equal(displayName(user()), "Mary Njeri");
    assert.equal(displayName(user({ fullName: "  " })), "mary@example.com");
    assert.equal(displayName(user({ fullName: null, email: null })), "Name not set");
  });
  it("describes the sites by role", () => {
    assert.equal(sitesLabel(user()), "Youthprinua");
    assert.equal(sitesLabel(user({ siteNames: ["A", "B"] })), "A, B");
    assert.equal(sitesLabel(user({ siteNames: ["A", "B", "C"] })), "3 sites");
    assert.equal(sitesLabel(user({ siteNames: [] })), "No sites");
    assert.equal(sitesLabel(user({ role: "site_manager", siteNames: [] })), "All sites");
    assert.equal(sitesLabel(user({ role: "admin", siteNames: [] })), "All sites (admin)");
  });
  it("shows active or inactive", () => {
    assert.deepEqual(statusBadge(user()), { label: "Active", tone: "green" });
    assert.deepEqual(statusBadge(user({ isActive: false })), { label: "Inactive", tone: "grey" });
    assert.deepEqual(statusBadge(user({ isActive: false, anonymisedAt: "2026-12-23T10:00:00Z" })), { label: "Deleted", tone: "grey" });
  });
  it("warns unless a collector has exactly one site", () => {
    assert.equal(sitesWarning("collector", []), "A collector needs exactly one site.");
    assert.equal(sitesWarning("collector", ["s1", "s2"]), "A collector needs exactly one site.");
    assert.equal(sitesWarning("collector", ["s1"]), null);
    assert.equal(sitesWarning("site_manager", []), null);
  });
  it("only lets someone with exactly one site become a collector", () => {
    assert.match(roleChangeProblem(user({ role: "site_manager", siteIds: [] }), "collector") ?? "", /exactly one site/);
    assert.match(roleChangeProblem(user({ role: "site_manager", siteIds: ["a", "b"] }), "collector") ?? "", /exactly one/);
    assert.equal(roleChangeProblem(user({ role: "site_manager", siteIds: ["a"] }), "collector"), null);
    assert.equal(roleChangeProblem(user({ siteIds: [] }), "recycler"), null);
  });
});

describe("allowedChanges", () => {
  it("lets an admin change other people's role, access and sites", () => {
    assert.deepEqual(allowedChanges(user(), "me"), { role: true, access: true, sites: true, remove: true });
  });
  it("never changes an admin's role or sites, nor your own role or access", () => {
    assert.deepEqual(allowedChanges(user({ role: "admin" }), "me"), { role: false, access: true, sites: false, remove: false });
    assert.deepEqual(allowedChanges(user({ id: "me", role: "admin" }), "me"), { role: false, access: false, sites: false, remove: false });
  });
  it("changes nothing on a deleted account", () => {
    assert.deepEqual(allowedChanges(user({ anonymisedAt: "2026-12-23T10:00:00Z", isActive: false }), "me"), {
      role: false,
      access: false,
      sites: false,
      remove: false,
    });
  });
});

describe("sites selection", () => {
  it("compares and toggles", () => {
    assert.equal(sameSites(["a", "b"], ["b", "a"]), true);
    assert.equal(sameSites(["a"], ["a", "b"]), false);
    assert.deepEqual(toggleSite(["a"], "b"), ["a", "b"]);
    assert.deepEqual(toggleSite(["a", "b"], "a"), ["b"]);
  });
  it("gives a collector one site, others several", () => {
    assert.deepEqual(chooseSite("collector", ["a"], "b"), ["b"]);
    assert.deepEqual(chooseSite("collector", ["a"], "a"), ["a"]);
    assert.deepEqual(chooseSite("site_manager", ["a"], "b"), ["a", "b"]);
  });
});

describe("userWriteErrorMessage", () => {
  it("maps the database answers", () => {
    assert.equal(userWriteErrorMessage({ message: "x", code: "42501" }), "Only an active administrator can manage users.");
    assert.equal(userWriteErrorMessage({ message: "User not found", code: "P0002" }), "This person was not found. Reload and try again.");
    assert.equal(
      userWriteErrorMessage({ message: "Group not found", code: "P0002" }),
      "One of the sites no longer exists. Reload and try again.",
    );
    // The database says "group"; the app says "site".
    assert.equal(
      userWriteErrorMessage({ message: "A collector needs exactly one group", code: "22023" }),
      "A collector needs exactly one site",
    );
    assert.equal(
      userWriteErrorMessage({ message: "Administrators are not linked to groups", code: "22023" }),
      "Administrators are not linked to sites",
    );
    assert.equal(userWriteErrorMessage({ message: "Nothing to change", code: "22023" }), "Nothing to change.");
    assert.equal(
      userWriteErrorMessage({ message: "You cannot change your own role", code: "22023" }),
      "You cannot change your own role",
    );
    assert.equal(userWriteErrorMessage({ message: "boom", code: "XX000" }), "Could not save the change. Try again.");
    assert.equal(
      userWriteErrorMessage({ message: "Network request failed", status: 0 }),
      "Could not reach Takalex. Check your connection and try again.",
    );
  });
});

