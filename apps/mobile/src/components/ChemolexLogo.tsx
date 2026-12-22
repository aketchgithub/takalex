// Chemolex's logo (change 8). The full logo (mark and "Chemolex
// Green.Clean.Planet") and the round mark alone. Both have dark green text
// and a dark blue globe, so in dark mode they sit on a small white badge to
// stay readable.
//
// The files are cut from Chemolex's full-size logo (1600 x 439 PNG with a
// transparent background): the logo at 960 x 254 and the mark at 288 x 288,
// sharp up to about 85 points tall on a 3x screen.

import type { ReactNode } from "react";
import { Image, StyleSheet, View } from "react-native";

import { radius } from "@/theme/tokens";
import { useColorSchemeChoice } from "@/theme/useTheme";

const LOGO = require("../../assets/chemolex-logo.png");
const MARK = require("../../assets/chemolex-mark.png");
const LOGO_ASPECT = 960 / 254;

function Badge({ children, onDark }: { children: ReactNode; onDark: boolean }) {
  return onDark ? <View style={styles.badge}>{children}</View> : <>{children}</>;
}

// The full logo, `height` points tall. onColor: always on a white badge
// (for coloured backgrounds such as the green landing panel).
export function ChemolexLogo({ height = 28, onColor = false }: { height?: number; onColor?: boolean }) {
  const scheme = useColorSchemeChoice();
  return (
    <Badge onDark={onColor || scheme === "dark"}>
      <Image
        accessibilityLabel="Chemolex"
        accessibilityRole="image"
        accessible
        resizeMode="contain"
        source={LOGO}
        style={{ height, width: Math.round(height * LOGO_ASPECT) }}
      />
    </Badge>
  );
}

// The round mark alone, `size` points square. Decorative by default (it
// sits next to the words "Takalex by Chemolex").
export function ChemolexMark({ size = 24, label }: { size?: number; label?: string }) {
  const scheme = useColorSchemeChoice();
  return (
    <Badge onDark={scheme === "dark"}>
      <Image
        accessibilityElementsHidden={!label}
        accessibilityLabel={label}
        accessible={Boolean(label)}
        importantForAccessibility={label ? "yes" : "no-hide-descendants"}
        resizeMode="contain"
        source={MARK}
        style={{ height: size, width: size }}
      />
    </Badge>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: "flex-start",
    backgroundColor: "#FFFFFF",
    borderRadius: radius.md,
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
});
