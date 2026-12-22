// The top of the admin dashboard: a greeting, the date and today's verified
// weight against yesterday's, on Chemolex green with the landing photo.
// Always for all sites and materials, whatever the filters below say.
// Laptop: the photo on the right. Phone: the photo behind, darkened.

import { Image, ImageBackground, StyleSheet, Text, View, useWindowDimensions } from "react-native";

import Feather from "@/components/Feather";
import { fetchSummary, type Summary } from "@/lib/admin/dashboard";
import { addDays, compactKg, countLabel } from "@/lib/admin/dashboardModel";
import type { LiveState } from "@/lib/admin/useLiveRefresh";
import { compareWithYesterday, firstName, greeting, longDate } from "@/lib/admin/welcomeModel";
import { nairobiDate } from "@/lib/recycler/model";
import { useQuery } from "@/lib/useQuery";
import { radius } from "@/theme/tokens";
import { useFontSize } from "@/theme/useFontSize";
import { useAuthStore } from "@/stores/authStore";

const PHOTO = require("../../../assets/landing-hero.jpg");
const WIDE = 760;
// Fixed, not themed: white text on deep green reads in light and dark mode.
const GREEN = "#0B5E25";
const SHADE = "rgba(6, 46, 22, 0.82)";
const SOFT_WHITE = "rgba(255, 255, 255, 0.82)";

async function todayAndYesterday(today: string): Promise<{ today: Summary; yesterday: Summary }> {
  const yesterday = addDays(today, -1);
  const all = { siteId: null, materialCode: null };
  const [t, y] = await Promise.all([
    fetchSummary({ ...all, range: { from: today, to: today } }),
    fetchSummary({ ...all, range: { from: yesterday, to: yesterday } }),
  ]);
  return { today: t, yesterday: y };
}

export function WelcomeBanner({ live }: { live: LiveState }) {
  const fs = useFontSize();
  const { width } = useWindowDimensions();
  const wide = width >= WIDE;
  const name = firstName(useAuthStore((state) => state.profile?.full_name));
  const today = nairobiDate(live.updatedAt);
  const figures = useQuery(() => todayAndYesterday(today), `${today}|${live.version}`);

  const data = figures.data;
  const comparison = data ? compareWithYesterday(data.today.verifiedKg, data.yesterday.verifiedKg) : null;
  const arrow = comparison?.direction === "up" ? "trending-up" : comparison?.direction === "down" ? "trending-down" : "minus";

  const text = (
    <View style={styles.text}>
      <Text style={[styles.date, { fontSize: fs(13) }]}>{longDate(today)}</Text>
      <Text accessibilityRole="header" style={[styles.hello, { fontSize: fs(wide ? 26 : 22) }]}>
        {name ? `${greeting(live.updatedAt)}, ${name}` : greeting(live.updatedAt)}
      </Text>
      {data ? (
        <View style={styles.figures}>
          <Text style={[styles.big, { fontSize: fs(wide ? 34 : 28) }]}>
            {compactKg(data.today.verifiedKg)}
            <Text style={[styles.bigLabel, { fontSize: fs(15) }]}> verified today</Text>
          </Text>
          <View style={styles.line}>
            <Feather color="#FFFFFF" name={arrow} size={16} />
            <Text style={[styles.small, { fontSize: fs(14) }]}>{comparison?.text}</Text>
          </View>
          <Text style={[styles.small, { fontSize: fs(14) }]}>
            {`${countLabel(data.today.submitted)} submitted today · ${countLabel(data.today.pending)} waiting for review`}
          </Text>
        </View>
      ) : (
        <Text style={[styles.small, { fontSize: fs(14) }]}>{figures.error ? "Today's figures could not be loaded." : "Loading today's figures…"}</Text>
      )}
    </View>
  );

  if (wide) {
    return (
      <View style={styles.banner}>
        {/* Pinned to the banner's height (the text sets it), never the
            photo's own 1400 px. */}
        <Image accessibilityIgnoresInvertColors resizeMode="cover" source={PHOTO} style={styles.photo} />
        <View style={styles.textBeside}>{text}</View>
      </View>
    );
  }
  return (
    <ImageBackground imageStyle={styles.bgImage} resizeMode="cover" source={PHOTO} style={styles.banner}>
      <View style={styles.shade}>{text}</View>
    </ImageBackground>
  );
}

const styles = StyleSheet.create({
  banner: { backgroundColor: GREEN, borderRadius: radius.xl, overflow: "hidden" },
  photo: { bottom: 0, height: "100%", position: "absolute", right: 0, top: 0, width: "34%" },
  textBeside: { marginRight: "34%", minHeight: 180 },
  bgImage: { borderRadius: radius.xl },
  shade: { backgroundColor: SHADE },
  text: { flexGrow: 1, gap: 6, justifyContent: "center", padding: 22 },
  date: { color: SOFT_WHITE, fontWeight: "600", letterSpacing: 0.3, textTransform: "uppercase" },
  hello: { color: "#FFFFFF", fontWeight: "700", letterSpacing: -0.3 },
  figures: { gap: 4, marginTop: 6 },
  big: { color: "#FFFFFF", fontWeight: "800", letterSpacing: -0.5 },
  bigLabel: { color: SOFT_WHITE, fontWeight: "600", letterSpacing: 0 },
  line: { alignItems: "center", flexDirection: "row", gap: 6 },
  small: { color: SOFT_WHITE },
});
