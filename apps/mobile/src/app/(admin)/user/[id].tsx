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
  sitesWarning,
  roleChangeProblem,
  sameSites,
  statusBadge,
  type AdminUser,
} from "@/lib/admin/userModel";
import { anonymiseUser, getUser, removeUserPhotos, setUserActive, setUserRole, setUserSites } from "@/lib/admin/users";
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
// the rules of migrations 014 and 015) their role, sites and access, and
// deleting their account (020: anonymised, deliveries kept).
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

  // Keyed by the saved sites, so the checkboxes start from them again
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
  const [busy, setBusy] = useState<"role" | "access" | "sites" | "remove" | "photos" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>(user.siteIds);

  const run = (kind: "role" | "access" | "sites" | "remove" | "photos", action: () => Promise<string | null>, done: string) => {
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
          ? `${name} will confirm and approve deliveries from every site.`
          : role === "collector"
            ? `${name} will record deliveries at their site.`
            : `${name} will see available materials per site.`,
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
        : `${name} will be able to use Takalex again with their current role and sites.`,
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

  const saveSites = () => run("sites", () => setUserSites(user.id, selected), "Sites saved.");

  // Anonymise, then remove the photo files (020). If the files fail, the
  // account is still deleted and "Remove photos" below tries again.
  const deleteAccount = () => {
    void confirmAction({
      title: `Delete ${name}'s account?`,
      message:
        `This cannot be undone. ${name} will no longer be able to sign in. Their name, phone number, email, sites, ` +
        "invitations, access requests, delivery photos and delivery locations are removed. Their deliveries are " +
        'kept for Chemolex\'s records and shown as "Deleted user".',
      confirmLabel: "Delete account",
      destructive: true,
    }).then((ok) => {
      if (!ok) return;
      run(
        "remove",
        async () => (await anonymiseUser(user.id)) ?? removeUserPhotos(user.id),
        `${name}'s account was deleted. Their deliveries are kept as "Deleted user".`,
      );
    });
  };

  const retryPhotos = () => run("photos", () => removeUserPhotos(user.id), "Photos removed.");

  const warning = sitesWarning(user.role, selected);
  const unchanged = sameSites(selected, user.siteIds);

  return (
    <Screen align="top" brand={false}>
      <Card>
        <CardHeader title={name} detail={user.email ? [user.email] : undefined} badge={statusBadge(user)} />
        <Row label="Role" value={roleLabels[user.role]} />
        {user.phone ? <Row label="Phone" value={user.phone} /> : null}
        {user.anonymisedAt ? <Row label="Deleted" value={formatDateTime(user.anonymisedAt)} /> : null}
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
        {user.anonymisedAt ? (
          <Text style={ui.meta}>This account was deleted and cannot be changed.</Text>
        ) : can.role ? (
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
          Sites
        </Text>
        {user.anonymisedAt ? (
          <Text style={ui.meta}>This account was deleted and cannot be changed.</Text>
        ) : user.role === "admin" ? (
          <Text style={ui.meta}>Administrators see every site.</Text>
        ) : (
          <>
            {user.role === "site_manager" ? (
              <Text style={ui.meta}>
                Site managers confirm deliveries from every site. Sites here only matter if their role changes later.
              </Text>
            ) : (
              <Text style={ui.meta}>
                {user.role === "collector"
                  ? "The one site this person records deliveries at."
                  : "The sites this person is linked to."}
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
              label="Save sites"
              disabled={unchanged || warning !== null || busy !== null}
              loading={busy === "sites"}
              onPress={saveSites}
            />
          </>
        )}
      </Card>

      <Card>
        <Text accessibilityRole="header" style={ui.sectionHeading}>
          Access
        </Text>
        {user.anonymisedAt ? (
          <Text style={ui.meta}>This account was deleted. It cannot be used or reactivated.</Text>
        ) : can.access ? (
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

      {can.remove ? (
        <Card>
          <Text accessibilityRole="header" style={ui.sectionHeading}>
            Delete account
          </Text>
          <Text style={ui.meta}>
            For a request to delete this person&apos;s account (see the Delete your account page). Removes their sign-in
            and personal details for good; their deliveries are kept without their name. Cannot be undone.
          </Text>
          <SecondaryButton
            label="Delete account"
            tone="danger"
            loading={busy === "remove"}
            disabled={busy !== null}
            onPress={deleteAccount}
          />
        </Card>
      ) : null}

      {user.anonymisedAt ? (
        <Card>
          <Text accessibilityRole="header" style={ui.sectionHeading}>
            Photos
          </Text>
          <Text style={ui.meta}>
            The photos of this person&apos;s deliveries are removed when the account is deleted. If that did not finish,
            remove them here. It is safe to repeat.
          </Text>
          <SecondaryButton
            label="Remove photos"
            loading={busy === "photos"}
            disabled={busy !== null}
            onPress={retryPhotos}
          />
        </Card>
      ) : null}
    </Screen>
  );
}

// A checkbox, or a radio button when only one may be chosen (a collector's site).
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

