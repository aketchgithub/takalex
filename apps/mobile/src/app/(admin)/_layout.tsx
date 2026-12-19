import { Stack } from "expo-router";

import { RoleGate } from "@/components/RoleGate";
import { headerOptions } from "@/theme/headerOptions";
import { useColors } from "@/theme/useTheme";

// Stack over the tabs: Approve and invite opens on top of People → Requests,
// Invite on top of People → Invitations, a person's page on top of People →
// Users, Materials and Deliveries on top of the dashboard, and Back returns
// to them.
export default function AdminLayout() {
  const c = useColors();
  return (
    <RoleGate role="admin">
      <Stack screenOptions={headerOptions(c)}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="approve/[id]" options={{ title: "Approve and invite", headerBackTitle: "Back" }} />
        <Stack.Screen name="invite" options={{ title: "Invite a team member", headerBackTitle: "Back" }} />
        <Stack.Screen name="materials" options={{ title: "Materials", headerBackTitle: "Back" }} />
        <Stack.Screen name="deliveries" options={{ title: "Deliveries", headerBackTitle: "Back" }} />
        <Stack.Screen name="user/[id]" options={{ title: "Person", headerBackTitle: "Back" }} />
        <Stack.Screen name="access-requests" options={{ headerShown: false }} />
        <Stack.Screen name="invitations" options={{ headerShown: false }} />
      </Stack>
    </RoleGate>
  );
}
