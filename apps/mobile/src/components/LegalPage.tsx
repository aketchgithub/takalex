// Lays out the privacy policy and the account deletion page (lib/legal.ts):
// headings, paragraphs and bullet lists, readable on a phone and capped in
// width on the web. Public: no sign-in needed. "Back" returns to wherever
// the reader came from (Account, or the landing page on the web).

import { router } from "expo-router";
import { type ReactNode } from "react";
import { Linking, StyleSheet, Text, View } from "react-native";

import { InlineLink, PrimaryButton, Screen } from "@/components/Ui";
import type { LegalSection } from "@/lib/legal";
import { type, type Palette } from "@/theme/tokens";
import { useFontSize } from "@/theme/useFontSize";
import { useThemedStyles } from "@/theme/useTheme";

function goBack() {
  if (router.canGoBack()) router.back();
  else router.replace("/" as any);
}

export function LegalPage({
  title,
  intro,
  sections,
  footer,
  action,
  related,
}: {
  title: string;
  intro: string;
  sections: LegalSection[];
  footer: string;
  action?: { label: string; url: string };
  // A link to the other legal page, e.g. the privacy policy to deletion.
  related?: { label: string; route: string };
}) {
  const styles = useThemedStyles(makeStyles);
  const fs = useFontSize();
  const body = { fontSize: fs(type.body), lineHeight: fs(24) };
  return (
    <Screen align="top" subtitle={intro} title={title} topLink={{ label: "‹ Back", onPress: goBack }}>
      <View style={styles.page}>
        {sections.map((section) => (
          <View key={section.heading} style={styles.section}>
            <Text accessibilityRole="header" style={[styles.heading, { fontSize: fs(type.title) }]}>
              {section.heading}
            </Text>
            {section.blocks.map((block, index): ReactNode =>
              typeof block === "string" ? (
                <Text key={index} style={[styles.text, body]}>
                  {block}
                </Text>
              ) : (
                <View key={index} style={styles.list}>
                  {block.map((item) => (
                    <View key={item} style={styles.item}>
                      <Text style={[styles.text, body]}>•</Text>
                      <Text style={[styles.text, styles.itemText, body]}>{item}</Text>
                    </View>
                  ))}
                </View>
              ),
            )}
          </View>
        ))}
        {action ? <PrimaryButton label={action.label} onPress={() => void Linking.openURL(action.url)} /> : null}
        {related ? <InlineLink label={related.label} onPress={() => router.push(related.route as any)} /> : null}
        <Text style={[styles.footer, { fontSize: fs(type.meta) }]}>{footer}</Text>
        <InlineLink label="‹ Back" onPress={goBack} />
      </View>
    </Screen>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    page: { alignSelf: "center", gap: 24, maxWidth: 760, width: "100%" },
    section: { gap: 10 },
    heading: { color: c.text, fontWeight: "700" },
    text: { color: c.text },
    list: { gap: 8 },
    item: { flexDirection: "row", gap: 10, paddingRight: 8 },
    itemText: { flex: 1 },
    footer: { color: c.muted },
  });
