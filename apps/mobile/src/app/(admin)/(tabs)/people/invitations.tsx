import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";

import { FilterChips } from "@/components/FilterChips";
import { InvitationCodeCard, type IssuedInvitation } from "@/components/InvitationCodeCard";
import { CardHeader } from "@/components/AdminList";
import { PeopleSwitch } from "@/components/PeopleSwitch";
import { Card, Row } from "@/components/ReviewUi";
import { INVITATION_TONES } from "@/components/StatusBadge";
import { InlineLink, Message, PrimaryButton, Screen, SecondaryButton } from "@/components/Ui";
import { listInvitations, reissueInvitation, revokeInvitation, type InvitationRow } from "@/lib/admin/invitations";
import {
  INVITATION_FILTERS,
  INVITATION_STATUS_LABELS,
  MAX_FAILED_ATTEMPTS,
  invitationActions,
  invitationDisplayStatus,
  type InvitationFilter,
} from "@/lib/admin/model";
import { confirmAction } from "@/lib/dialogs";
import { formatDateTime } from "@/lib/outbox/presentation";
import { roleLabels } from "@/types/auth";

type ListState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; rows: InvitationRow[]; loadedAt: Date };

export default function InvitationsScreen() {
  const [filter, setFilter] = useState<InvitationFilter>("pending");
  const [list, setList] = useState<ListState>({ status: "loading" });
  const [version, setVersion] = useState(0);
  const [issued, setIssued] = useState<IssuedInvitation | null>(null);

  const reload = useCallback(() => setVersion((v) => v + 1), []);
  // Reload on focus; leaving the tab drops a reissued code from memory.
  useFocusEffect(
    useCallback(() => {
      reload();
      return () => setIssued(null);
    }, [reload]),
  );

  useEffect(() => {
    let active = true;
    listInvitations()
      .then((rows) => {
        if (active) setList({ status: "ready", rows, loadedAt: new Date() });
      })
      .catch((error: unknown) => {
        if (active) setList({ status: "error", message: error instanceof Error ? error.message : "Could not load invitations." });
      });
    return () => {
      active = false;
    };
  }, [version]);

  if (issued) {
    return (
      <InvitationCodeCard
        issued={issued}
        title="Invitation reissued"
        onDone={() => {
          setIssued(null);
          reload();
        }}
      />
    );
  }

  const rows =
    list.status === "ready"
      ? list.rows
          .map((row) => ({ row, display: invitationDisplayStatus(row.status, row.expiresAt, list.loadedAt) }))
          .filter(({ display }) => filter === "all" || display === filter)
      : [];

  return (
    <Screen
      align="top"
      title="People"
      subtitle="Invitations. Codes are shown once, when created or reissued, and never again here."
      refreshing={false}
      onRefresh={reload}
    >
      <PeopleSwitch current="invitations" />
      {/* "as any": the generated route types only learn new routes when Expo next starts. */}
      <PrimaryButton label="Invite a team member" onPress={() => router.push("/(admin)/invite" as any)} />
      <FilterChips options={INVITATION_FILTERS} value={filter} onChange={setFilter} />
      {list.status === "loading" ? <Message>Loading invitations…</Message> : null}
      {list.status === "error" ? (
        <>
          <Message tone="error">{list.message}</Message>
          <InlineLink label="Try again" onPress={reload} />
        </>
      ) : null}
      {list.status === "ready" && rows.length === 0 ? <Message>No invitations here.</Message> : null}

      {rows.map(({ row, display }) => (
        <InvitationCard key={row.id} row={row} display={display} onChanged={reload} onIssued={setIssued} />
      ))}
    </Screen>
  );
}

function InvitationCard({
  row,
  display,
  onChanged,
  onIssued,
}: {
  row: InvitationRow;
  display: ReturnType<typeof invitationDisplayStatus>;
  onChanged: () => void;
  onIssued: (issued: IssuedInvitation) => void;
}) {
  const [busy, setBusy] = useState<"revoke" | "reissue" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const actions = invitationActions(display);
  const name = row.fullName ?? row.email;

  const revoke = () => {
    void confirmAction({
      title: "Revoke this invitation?",
      message: `The code sent to ${row.email} will stop working. You can reissue it later.`,
      confirmLabel: "Revoke",
      destructive: true,
    }).then((ok) => {
      if (!ok) return;
      setBusy("revoke");
      setError(null);
      void revokeInvitation(row.id).then((failure) => {
        setBusy(null);
        if (failure) setError(failure);
        else onChanged();
      });
    });
  };

  const reissue = () => {
    void confirmAction({
      title: "Reissue this invitation?",
      message: `A new code will be created for ${row.email}, valid for 7 days, and shown once. The old code stays invalid.`,
      confirmLabel: "Reissue",
    }).then((ok) => {
      if (!ok) return;
      setBusy("reissue");
      setError(null);
      void reissueInvitation(row.id).then((result) => {
        setBusy(null);
        if (!result.ok) setError(result.message);
        else onIssued({ code: result.issued.code, email: row.email, role: row.role, expiresAt: result.issued.expiresAt });
      });
    });
  };

  return (
    <Card>
      <CardHeader
        title={name}
        detail={row.fullName ? [row.email] : undefined}
        badge={{ label: INVITATION_STATUS_LABELS[display], tone: INVITATION_TONES[display] }}
      />
      <Row label="Role" value={roleLabels[row.role]} />
      <Row label="Created" value={formatDateTime(row.createdAt)} />
      {display === "pending" || display === "expired" ? (
        <Row label={display === "expired" ? "Expired" : "Expires"} value={formatDateTime(row.expiresAt)} />
      ) : null}
      {row.acceptedAt ? <Row label="Accepted" value={formatDateTime(row.acceptedAt)} /> : null}
      {row.revokedAt ? <Row label="Revoked" value={formatDateTime(row.revokedAt)} /> : null}
      {display === "pending" && row.failedAttempts >= MAX_FAILED_ATTEMPTS ? (
        <Message tone="error">Locked after {MAX_FAILED_ATTEMPTS} wrong codes. Revoke it, then reissue.</Message>
      ) : null}
      {error ? <Message tone="error">{error}</Message> : null}
      {actions.revoke || actions.reissue ? (
        <View style={styles.actions}>
          {actions.revoke ? (
            <SecondaryButton label="Revoke" tone="danger" loading={busy === "revoke"} disabled={busy !== null} onPress={revoke} />
          ) : null}
          {actions.reissue ? (
            <SecondaryButton label="Reissue" loading={busy === "reissue"} disabled={busy !== null} onPress={reissue} />
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  actions: { flexDirection: "row", gap: 12, marginTop: 8 },
});
