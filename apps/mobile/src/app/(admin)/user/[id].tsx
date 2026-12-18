import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text } from "react-native";

import { CardHeader } from "@/components/AdminList";
import Feather from "@/components/Feather";
import { Card, Row } from "@/components/ReviewUi";
import { Segmented } from "@/components/Segmented";
import { InlineLink, Message, PrimaryButton, Screen, SecondaryButton, useUiStyles } from "@/components/Ui";
import { listAllSites } from "@/lib/admin/sites";
import type { AdminSite } from "@/lib/admin/siteModel";
import {
  ASSIGNABLE_ROLES,
  allowedChanges,
  chooseSite,
  displayName,
  groupsWarning,
  roleChangeProblem,
  sameSites,
  statusBadge,
  type AdminUser,
} from "@/lib/admin/userModel";
import { getUser, setUserActive, setUserRole, setUserSites } from "@/lib/admin/users";
import { confirmAction } from "@/lib/dialogs";
import { formatDateTime } from "@/lib/outbox/presentation";
import { useAuthStore } from "@/stores/authStore";
import { touch, type Palette } from "@/theme/tokens";
import { useColors, useThemedStyles } from "@/theme/useTheme";
import { roleLabels, type UserRole } from "@/types/auth";

type Load =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; user: AdminUser | null; sites: AdminSite[] };

type AssignableRole = Exclude<UserRole, "admin">;

// A person's page, opened from People → Users: their details, and (within
// the rules of migration 014) their role, groups and access.
export default function UserScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const myId = useAuthStore((state) => state.profile?.id ?? null);
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [version, setVersion] = useState(0);
  // Shown above the sections after a save; kept here so it survives the
  // reload that follows.
  const [notice, setNotice] = useState<string | null>(null);
  const reload = useCallback(() => setVersion((v) => v + 1), []);

  useEffect(() => {
    let active = true;
    Promise.all([getUser(id), listAllSites()])
      .then(([user, sites]) => {
        if (active) setLoad({ status: "ready", user, sites });
      })
      .catch((error: unknown) => {
        if (active) setLoad({ status: "error", message: error instanceof Error ? error.message : "Could not load this person." });
      });
    return () => {
      active = false;
    };
  }, [id, version]);

  const back = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/(admin)/(tabs)/people" as any);
  };

  if (load.status === "loading") {
    return (
      <Screen align="top" brand={false}>
        <Message>Loading…</Message>
      </Screen>
    );
  }
  if (load.status === "error" || !load.user) {
    return (
      <Screen align="top" brand={false}>
        <Message tone="error">{load.status === "error" ? load.message : "This person was not found."}</Message>
        <InlineLink label="Back to people" onPress={back} />
      </Screen>
    );
  }

  // Keyed by the saved groups, so the checkboxes start from them again
  // whenever a save changes them.
  return (
    <UserDetail
      key={load.user.siteIds.join(",")}
      user={load.user}
      sites={load.sites}
      myId={myId}
      notice={notice}
      onStart={() => setNotice(null)}
      onChanged={(message) => {
        setNotice(message);
        reload();
      }}
    />
  );
}

function UserDetail({
  user,
  sites,
  myId,
  notice,
  onStart,
  onChanged,
}: {
  user: AdminUser;
  sites: AdminSite[];
  myId: string | null;
  notice: string | null;
  onStart: () => void;
  onChanged: (message: string) => void;
}) {
  const ui = useUiStyles();
  const can = allowedChanges(user, myId);
  const name = displayName(user);
  const [busy, setBusy] = useState<"role" | "access" | "groups" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>(user.siteIds);

  const run = (kind: "role" | "access" | "groups", action: () => Promise<string | null>, done: string) => {
    setBusy(kind);
    setError(null);
    onStart();
    void action().then((failure) => {
      setBusy(null);
      if (failure) setError(failure);
      else onChanged(done);
    });
  };

  const changeRole = (role: AssignableRole) => {
    if (role === user.role) return;
    const problem = roleChangeProblem(user, role);
    if (problem) {
      onStart();
      setError(problem);
      return;
    }
    const label = roleLabels[role].toLowerCase();
    void confirmAction({
      title: `Make ${name} a ${label}?`,
      message:
        role === "site_manager"
          ? `${name} will confirm and approve deliveries from every group.`
          : role === "collector"
            ? `${name} will record deliveries for the groups they are linked to.`
            : `${name} will see available materials per group.`,
      confirmLabel: "Change role",
    }).then((ok) => {
      if (ok) run("role", () => setUserRole(user.id, role), `${name} is now a ${label}. They need to sign out and back in to see it.`);
    });
  };

  const changeAccess = () => {
    const deactivate = user.isActive;
    void confirmAction({
      title: deactivate ? `Deactivate ${name}?` : `Reactivate ${name}?`,
      message: deactivate
        ? `${name} will lose access to Takalex straight away. Their deliveries and reviews are kept. You can reactivate them later.`
        : `${name} will be able to use Takalex again with their current role and groups.`,
      confirmLabel: deactivate ? "Deactivate" : "Reactivate",
      destructive: deactivate,
    }).then((ok) => {
      if (ok) {
        run(
          "access",
          () => setUserActive(user.id, !deactivate),
          deactivate ? `${name} has been deactivated.` : `${name} has been reactivated.`,
        );
      }
    });
  };

  const saveGroups = () => run("groups", () => setUserSites(user.id, selected), "Groups saved.");

  const warning = groupsWarning(user.role, selected);
  const unchanged = sameSites(selected, user.siteIds);

  return (
    <Screen align="top" brand={false}>
      <Card>
        <CardHeader title={name} detail={user.email ? [user.email] : undefined} badge={statusBadge(user)} />
        <Row label="Role" value={roleLabels[user.role]} />
        {user.phone ? <Row label="Phone" value={user.phone} /> : null}
        <Row label="Joined" value={formatDateTime(user.createdAt)} />
        <Row label="Last signed in" value={user.lastSignInAt ? formatDateTime(user.lastSignInAt) : "Not yet"} />
        <Row label="Deliveries recorded" value={String(user.deliveriesRecorded)} />
        <Row label="Deliveries reviewed" value={String(user.deliveriesReviewed)} />
      </Card>

      {error ? <Message tone="error">{error}</Message> : null}
      {notice ? <Message tone="success">{notice}</Message> : null}

      <Card>
        <Text accessibilityRole="header" style={ui.sectionHeading}>
          Role
        </Text>
        {can.role ? (
          <Segmented<AssignableRole>
            name="Role"
            options={ASSIGNABLE_ROLES}
            value={user.role as AssignableRole}
            onChange={busy ? () => undefined : changeRole}
          />
        ) : (
          <Text style={ui.meta}>
            {user.role === "admin"
              ? "Administrators are set up by hand and cannot be changed here."
              : "You cannot change your own role."}
          </Text>
        )}
      </Card>

      <Card>
        <Text accessibilityRole="header" style={ui.sectionHeading}>
          Groups
        </Text>
        {user.role === "admin" ? (
          <Text style={ui.meta}>Administrators see every group.</Text>
        ) : (
          <>
            {user.role === "site_manager" ? (
              <Text style={ui.meta}>
                Site managers confirm deliveries from every group. Groups here only matter if they change role later.
              </Text>
            ) : (
              <Text style={ui.meta}>
                {user.role === "collector"
                  ? "The one group this person records deliveries for."
                  : "The groups this person is linked to."}
              </Text>
            )}
            {sites.map((site) => (
              <SiteCheck
                key={site.id}
                single={user.role === "collector"}
                label={site.active ? site.name : `${site.name} (inactive)`}
                checked={selected.includes(site.id)}
                onPress={() => setSelected((ids) => chooseSite(user.role, ids, site.id))}
              />
            ))}
            {warning ? <Text style={ui.meta}>{warning}</Text> : null}
            <PrimaryButton
              label="Save groups"
              disabled={unchanged || warning !== null || busy !== null}
              loading={busy === "groups"}
              onPress={saveGroups}
            />
          </>
        )}
      </Card>

      <Card>
        <Text accessibilityRole="header" style={ui.sectionHeading}>
          Access
        </Text>
        {can.access ? (
          <>
            <Text style={ui.meta}>
              {user.isActive
                ? "Active: this person can use Takalex."
                : "Inactive: this person cannot use Takalex. Their deliveries and reviews are kept."}
            </Text>
            <SecondaryButton
              label={user.isActive ? "Deactivate" : "Reactivate"}
              tone={user.isActive ? "danger" : undefined}
              loading={busy === "access"}
              disabled={busy !== null}
              onPress={changeAccess}
            />
          </>
        ) : (
          <Text style={ui.meta}>You cannot deactivate your own account.</Text>
        )}
      </Card>
    </Screen>
  );
}

// A checkbox, or a radio button when only one may be chosen (a collector's group).
function SiteCheck({
  label,
  checked,
  single,
  onPress,
}: {
  label: string;
  checked: boolean;
  single: boolean;
  onPress: () => void;
}) {
  const c = useColors();
  const styles = useThemedStyles(makeStyles);
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole={single ? "radio" : "checkbox"}
      accessibilityState={{ checked }}
      onPress={onPress}
      style={styles.check}
    >
      <Feather
        name={single ? (checked ? "check-circle" : "circle") : checked ? "check-square" : "square"}
        size={22}
        color={checked ? c.primary : c.muted}
      />
      <Text style={styles.checkText}>{label}</Text>
    </Pressable>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    check: { alignItems: "center", flexDirection: "row", gap: 12, minHeight: touch.min },
    checkText: { color: c.text, flex: 1 },
  });

