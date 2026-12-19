// Pieces of the admin dashboard: headline tiles, weight by site, the
// material donut and the live activity feed. Colours come from the theme;
// every coloured mark has its name and value next to it, so colour is never
// the only signal.

import type { ComponentProps, ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import Svg, { Circle } from "react-native-svg";

import Feather from "@/components/Feather";
import type { Activity, MaterialTotal, SiteTotal, Summary } from "@/lib/admin/dashboard";
import { activitySentence, compactKg, countLabel, relativeTime, reviewTimeLabel } from "@/lib/admin/dashboardModel";
import { radius, type, type Palette } from "@/theme/tokens";
import { useFontSize } from "@/theme/useFontSize";
import { useColors, useThemedStyles } from "@/theme/useTheme";

// ---------------------------------------------------------------- card shell

export function DashCard({
  title,
  note,
  right,
  children,
  dimmed = false,
}: {
  title: string;
  note?: string;
  right?: ReactNode;
  children: ReactNode;
  dimmed?: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const fs = useFontSize();
  return (
    <View style={[styles.card, dimmed ? styles.dimmed : null]}>
      <View style={styles.cardHead}>
        <View style={styles.cardHeadText}>
          <Text accessibilityRole="header" style={[styles.cardTitle, { fontSize: fs(type.cardTitle) }]}>
            {title}
          </Text>
          {note ? <Text style={[styles.meta, { fontSize: fs(type.meta) }]}>{note}</Text> : null}
        </View>
        {right}
      </View>
      {children}
    </View>
  );
}

// ---------------------------------------------------------------- tiles

type IconName = ComponentProps<typeof Feather>["name"];

function Tile({ label, value, sub, icon, hero = false, tone }: {
  label: string;
  value: string;
  sub?: string;
  icon: IconName;
  hero?: boolean;
  tone?: "warning";
}) {
  const styles = useThemedStyles(makeStyles);
  const c = useColors();
  const fs = useFontSize();
  return (
    <View accessible accessibilityLabel={`${label}: ${value}${sub ? `, ${sub}` : ""}`} style={[styles.tile, hero ? styles.heroTile : null]}>
      <View style={styles.tileHead}>
        <View style={[styles.tileIcon, tone === "warning" ? { backgroundColor: c.warningSoft } : null]}>
          <Feather color={tone === "warning" ? c.warning : c.primary} name={icon} size={16} />
        </View>
        <Text numberOfLines={2} style={[styles.tileLabel, { fontSize: fs(type.meta) }]}>
          {label}
        </Text>
      </View>
      <Text style={[styles.tileValue, { fontSize: fs(hero ? 44 : 26) }]}>{value}</Text>
      {sub ? <Text style={[styles.meta, { fontSize: fs(type.caption) }]}>{sub}</Text> : null}
    </View>
  );
}

export function SummaryTiles({ summary, wide }: { summary: Summary; wide: boolean }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={[styles.tiles, wide ? styles.tilesWide : null]}>
      <View style={wide ? styles.heroCol : null}>
        <Tile
          hero
          icon="package"
          label="Verified weight"
          sub={`${countLabel(summary.approved)} approved ${summary.approved === 1 ? "delivery" : "deliveries"}`}
          value={compactKg(summary.verifiedKg)}
        />
      </View>
      <View style={[styles.smallGrid, wide ? styles.smallGridWide : null]}>
        <View style={styles.smallCell}>
          <Tile
            icon="inbox"
            label="Submitted"
            sub={`${countLabel(summary.rejected)} rejected in this period`}
            value={countLabel(summary.submitted)}
          />
        </View>
        <View style={styles.smallCell}>
          <Tile
            icon="clock"
            label="Waiting for review"
            sub="Right now, any date"
            tone={summary.pending > 0 ? "warning" : undefined}
            value={countLabel(summary.pending)}
          />
        </View>
        <View style={styles.smallCell}>
          <Tile icon="users" label="Active collectors" sub="Submitted in this period" value={countLabel(summary.activeCollectors)} />
        </View>
        <View style={styles.smallCell}>
          <Tile icon="check-circle" label="Typical review time" sub="Median, submission to review" value={reviewTimeLabel(summary.medianReviewHours)} />
        </View>
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- sites

export function SiteBars({ rows, color }: { rows: SiteTotal[]; color: string }) {
  const styles = useThemedStyles(makeStyles);
  const fs = useFontSize();
  const max = Math.max(0, ...rows.map((r) => r.verifiedKg));
  if (rows.length === 0) return <Text style={[styles.meta, { fontSize: fs(type.meta) }]}>No sites yet.</Text>;
  return (
    <View style={styles.bars}>
      {rows.map((r) => {
        const fraction = max > 0 && r.verifiedKg > 0 ? Math.max(0.02, r.verifiedKg / max) : 0;
        return (
          <View
            key={r.siteId}
            accessible
            accessibilityLabel={`${r.siteName}: ${compactKg(r.verifiedKg)} verified, ${r.approved} approved, ${r.pending} waiting`}
            style={styles.barRow}
          >
            <View style={styles.barText}>
              <Text numberOfLines={1} style={[styles.barName, { fontSize: fs(type.body) }]}>
                {r.siteName}
                {r.active ? "" : " (inactive)"}
              </Text>
              <Text style={[styles.barValue, { fontSize: fs(type.body) }]}>{compactKg(r.verifiedKg)}</Text>
            </View>
            <View style={styles.barTrack}>
              {fraction > 0 ? <View style={[styles.barFill, { backgroundColor: color, width: `${fraction * 100}%` }]} /> : null}
            </View>
            <Text style={[styles.meta, { fontSize: fs(type.caption) }]}>
              {r.approved} approved{r.pending > 0 ? ` · ${r.pending} waiting for review` : ""}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

// ---------------------------------------------------------------- materials

export function MaterialDonut({ rows, colorFor }: { rows: MaterialTotal[]; colorFor: (code: string) => string }) {
  const styles = useThemedStyles(makeStyles);
  const c = useColors();
  const fs = useFontSize();
  const total = rows.reduce((sum, r) => sum + r.verifiedKg, 0);
  if (rows.length === 0 || total <= 0) {
    return <Text style={[styles.meta, { fontSize: fs(type.meta) }]}>No verified material in this period.</Text>;
  }
  const size = 156;
  const stroke = 22;
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const gap = rows.length > 1 ? 2 : 0;
  const shares = rows.map((row) => Math.round((row.verifiedKg / total) * 1000) / 10);
  const lengths = rows.map((row) => (row.verifiedKg / total) * circumference);
  const starts = lengths.map((_, i) => lengths.slice(0, i).reduce((sum, l) => sum + l, 0));

  return (
    <View style={styles.donutRow}>
      <View accessible accessibilityLabel={`Total ${compactKg(total)}`} style={{ height: size, width: size }}>
        <Svg height={size} width={size}>
          <Circle cx={size / 2} cy={size / 2} fill="none" r={r} stroke={c.track} strokeWidth={stroke} />
          {rows.map((row, i) => {
            const dash = Math.max(0, lengths[i] - gap);
            return (
              <Circle
                key={row.code}
                cx={size / 2}
                cy={size / 2}
                fill="none"
                r={r}
                stroke={colorFor(row.code)}
                strokeDasharray={[dash, circumference - dash]}
                strokeDashoffset={-starts[i]}
                strokeWidth={stroke}
                transform={`rotate(-90 ${size / 2} ${size / 2})`}
              />
            );
          })}
        </Svg>
        <View pointerEvents="none" style={styles.donutCenter}>
          <Text style={[styles.donutValue, { fontSize: fs(type.title) }]}>{compactKg(total)}</Text>
          <Text style={[styles.meta, { fontSize: fs(type.caption) }]}>verified</Text>
        </View>
      </View>
      <View style={styles.legendList}>
        {rows.map((row, i) => (
          <View key={row.code} accessible accessibilityLabel={`${row.name}: ${compactKg(row.verifiedKg)}, ${shares[i]}%`} style={styles.legendRow}>
            <View style={[styles.swatch, { backgroundColor: colorFor(row.code) }]} />
            <Text numberOfLines={1} style={[styles.legendName, { fontSize: fs(type.body) }]}>
              {row.name}
            </Text>
            <Text style={[styles.legendValue, { fontSize: fs(type.body) }]}>{compactKg(row.verifiedKg)}</Text>
            <Text style={[styles.legendShare, { fontSize: fs(type.meta) }]}>{shares[i]}%</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- activity

const ACTION_ICON: Record<Activity["action"], IconName> = {
  submitted: "upload",
  approved: "check-circle",
  rejected: "x-circle",
};

export function ActivityFeed({ items, now }: { items: Activity[]; now: Date }) {
  const styles = useThemedStyles(makeStyles);
  const c = useColors();
  const fs = useFontSize();
  if (items.length === 0) return <Text style={[styles.meta, { fontSize: fs(type.meta) }]}>No deliveries yet.</Text>;
  const tone = (action: Activity["action"]) =>
    action === "approved"
      ? { bg: c.successSoft, fg: c.success }
      : action === "rejected"
        ? { bg: c.dangerSoft, fg: c.danger }
        : { bg: c.primarySoft, fg: c.primary };
  return (
    <View style={styles.feed}>
      {items.map((item) => {
        const t = tone(item.action);
        const sentence = activitySentence(item);
        const when = relativeTime(new Date(item.occurredAt), now);
        return (
          <View key={item.id} accessible accessibilityLabel={`${sentence}, ${when}`} style={styles.feedRow}>
            <View style={[styles.feedIcon, { backgroundColor: t.bg }]}>
              <Feather color={t.fg} name={ACTION_ICON[item.action]} size={16} />
            </View>
            <Text style={[styles.feedText, { fontSize: fs(type.body) }]}>{sentence}</Text>
            <Text style={[styles.feedTime, { fontSize: fs(type.caption) }]}>{when}</Text>
          </View>
        );
      })}
    </View>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    card: {
      backgroundColor: c.surface,
      borderColor: c.border,
      borderRadius: radius.xl,
      borderWidth: 1,
      gap: 14,
      padding: 18,
    },
    dimmed: { opacity: 0.6 },
    cardHead: { alignItems: "flex-start", flexDirection: "row", gap: 12, justifyContent: "space-between" },
    cardHeadText: { flex: 1, gap: 2 },
    cardTitle: { color: c.text, fontWeight: "700" },
    meta: { color: c.muted, lineHeight: 18 },

    tiles: { gap: 12 },
    tilesWide: { flexDirection: "row" },
    heroCol: { flex: 1.1 },
    smallGrid: { flexDirection: "row", flexWrap: "wrap", gap: 12 },
    smallGridWide: { flex: 2 },
    smallCell: { flexBasis: "45%", flexGrow: 1 },
    tile: {
      backgroundColor: c.surface,
      borderColor: c.border,
      borderRadius: radius.xl,
      borderWidth: 1,
      gap: 6,
      padding: 16,
    },
    heroTile: { flex: 1, justifyContent: "center", minHeight: 150 },
    tileHead: { alignItems: "center", flexDirection: "row", gap: 8 },
    tileIcon: {
      alignItems: "center",
      backgroundColor: c.primarySoft,
      borderRadius: radius.pill,
      height: 28,
      justifyContent: "center",
      width: 28,
    },
    // Shrinks and wraps beside the icon instead of running past the card edge.
    tileLabel: { color: c.muted, flex: 1, flexShrink: 1, fontWeight: "600" },
    tileValue: { color: c.text, flexShrink: 1, fontWeight: "700" },

    bars: { gap: 14 },
    barRow: { gap: 6 },
    barText: { flexDirection: "row", gap: 12, justifyContent: "space-between" },
    barName: { color: c.text, flex: 1, fontWeight: "600" },
    barValue: { color: c.text, fontVariant: ["tabular-nums"], fontWeight: "700" },
    barTrack: { backgroundColor: c.track, borderRadius: 4, height: 10, overflow: "hidden" },
    barFill: { borderBottomRightRadius: 4, borderTopRightRadius: 4, height: 10 },

    donutRow: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: 20 },
    donutCenter: { alignItems: "center", bottom: 0, justifyContent: "center", left: 0, position: "absolute", right: 0, top: 0 },
    donutValue: { color: c.text, fontWeight: "700" },
    legendList: { flex: 1, gap: 10, minWidth: 200 },
    legendRow: { alignItems: "center", flexDirection: "row", gap: 10 },
    swatch: { borderRadius: 3, height: 12, width: 12 },
    legendName: { color: c.text, flex: 1 },
    legendValue: { color: c.text, fontVariant: ["tabular-nums"], fontWeight: "600" },
    legendShare: { color: c.muted, fontVariant: ["tabular-nums"], minWidth: 48, textAlign: "right" },

    feed: { gap: 2 },
    feedRow: {
      alignItems: "center",
      borderBottomColor: c.divider,
      borderBottomWidth: 1,
      flexDirection: "row",
      gap: 12,
      paddingVertical: 10,
    },
    feedIcon: { alignItems: "center", borderRadius: radius.pill, height: 32, justifyContent: "center", width: 32 },
    feedText: { color: c.text, flex: 1 },
    feedTime: { color: c.muted },
  });
