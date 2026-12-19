import { router } from "expo-router";
import { StyleSheet, Text, View } from "react-native";

import { AdminDashboard } from "@/components/dashboard/AdminDashboard";
import { Screen, SecondaryButton, uiStylesOf, useUiStyles } from "@/components/Ui";
import { useLiveRefresh } from "@/lib/admin/useLiveRefresh";
import type { Palette } from "@/theme/tokens";
import { useThemedStyles } from "@/theme/useTheme";

// The admin dashboard (change 6). It refreshes by itself when a delivery is
// submitted or reviewed; pulling down refreshes it at once.
export default function AdminOverview() {
  const ui = useUiStyles();
  const styles = useThemedStyles(makeStyles);
  const live = useLiveRefresh();

  return (
    <Screen align="top" onRefresh={live.refreshNow} subtitle="Deliveries, weights and activity across every site." title="Dashboard">
      <AdminDashboard live={live} />
      <View style={styles.card}>
        <Text accessibilityRole="header" style={ui.sectionHeading}>
          Materials
        </Text>
        <Text style={ui.meta}>Add, rename, reorder or retire the materials collectors can record.</Text>
        {/* Not a tab, so it is opened from here. "as any": the generated route
            types only learn new routes when Expo next starts. */}
        <SecondaryButton label="Manage materials" onPress={() => router.push("/(admin)/materials" as any)} />
      </View>
    </Screen>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    card: { ...uiStylesOf(c).card, gap: 12 },
  });
