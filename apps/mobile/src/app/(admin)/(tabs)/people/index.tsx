import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";

import { DeliveryRow, ListCard } from "@/components/DeliveryList";
import { FilterChips } from "@/components/FilterChips";
import { PeopleSwitch } from "@/components/PeopleSwitch";
import { Field, InlineLink, Message, Screen } from "@/components/Ui";
import { USER_FILTERS, displayName, filterUsers, groupsLabel, statusBadge, type AdminUser, type UserFilter } from "@/lib/admin/userModel";
import { listUsers } from "@/lib/admin/users";
import { roleLabels } from "@/types/auth";

type ListState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; users: AdminUser[] };

// People → Users: everyone who uses the app (admin_list_users, migration
// 014). Tap a person to change their role, groups or access.
export default function UsersScreen() {
  const [filter, setFilter] = useState<UserFilter>("all");
  const [query, setQuery] = useState("");
  const [list, setList] = useState<ListState>({ status: "loading" });
  const [version, setVersion] = useState(0);

  // Reload whenever the section is shown (e.g. after changing someone).
  const reload = useCallback(() => setVersion((v) => v + 1), []);
  useFocusEffect(reload);

  useEffect(() => {
    let active = true;
    listUsers()
      .then((users) => {
        if (active) setList({ status: "ready", users });
      })
      .catch((error: unknown) => {
        if (active) setList({ status: "error", message: error instanceof Error ? error.message : "Could not load people." });
      });
    return () => {
      active = false;
    };
  }, [version]);

  const users = list.status === "ready" ? filterUsers(list.users, filter, query) : [];

  return (
    <Screen
      align="top"
      title="People"
      subtitle="Everyone who uses Takalex. Tap a person to change their role, groups or access."
      refreshing={false}
      onRefresh={reload}
    >
      <PeopleSwitch current="users" />
      <Field
        label="Search"
        placeholder="Name, email or phone"
        value={query}
        onChangeText={setQuery}
        autoCorrect={false}
        returnKeyType="search"
      />
      <FilterChips options={USER_FILTERS} value={filter} onChange={setFilter} scrollable />

      {list.status === "loading" ? <Message>Loading people…</Message> : null}
      {list.status === "error" ? (
        <>
          <Message tone="error">{list.message}</Message>
          <InlineLink label="Try again" onPress={reload} />
        </>
      ) : null}
      {list.status === "ready" && users.length === 0 ? <Message>No one here.</Message> : null}

      {users.length > 0 ? (
        <ListCard>
          {users.map((user) => (
            <DeliveryRow
              key={user.id}
              accessibilityHint="Opens this person's role, groups and access"
              badge={statusBadge(user)}
              detail={[user.email ?? user.phone ?? "No email", `${roleLabels[user.role]} · ${groupsLabel(user)}`]}
              onPress={() => router.push({ pathname: "/(admin)/user/[id]", params: { id: user.id } } as any)}
              title={displayName(user)}
            />
          ))}
        </ListCard>
      ) : null}
    </Screen>
  );
}
