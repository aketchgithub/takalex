// The admin dashboard (change 6, migration 017): headline numbers, the
// trend, weight by site, materials and live activity, for one period, site
// and material. It reloads by itself when a delivery is submitted or
// reviewed (useLiveRefresh) and every minute as a backup.

import { router } from "expo-router";
import { useState, type ReactNode } from "react";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";

import { ActivityFeed, DashCard, MaterialDonut, SiteBars, SummaryTiles } from "@/components/dashboard/DashboardCards";
import { ALL, DashboardFilters, useFilterOptions, type FilterValues } from "@/components/dashboard/DashboardFilters";
import { TrendChart, type TrendMeasure } from "@/components/dashboard/TrendChart";
import { WelcomeBanner } from "@/components/dashboard/WelcomeBanner";
import { Segmented } from "@/components/Segmented";
import { InlineLink, Message, SecondaryButton } from "@/components/Ui";
import {
  fetchActivity,
  fetchMaterialTotals,
  fetchSiteTotals,
  fetchSummary,
  fetchTrend,
  type DashboardFilters as Filters,
} from "@/lib/admin/dashboard";
import {
  BUCKET_LABELS,
  allowedBuckets,
  effectiveBucket,
  materialColors,
  nairobiTime,
  presetRange,
  rangeTitle,
  type Bucket,
} from "@/lib/admin/dashboardModel";
import type { LiveState } from "@/lib/admin/useLiveRefresh";
import { nairobiDate } from "@/lib/recycler/model";
import { useQuery, type Query } from "@/lib/useQuery";
import { chartSeries, radius, type, type Palette } from "@/theme/tokens";
import { useFontSize } from "@/theme/useFontSize";
import { useColorSchemeChoice, useColors, useThemedStyles } from "@/theme/useTheme";

const WIDE = 960;

export function AdminDashboard({ live }: { live: LiveState }) {
  const styles = useThemedStyles(makeStyles);
  const fs = useFontSize();
  const c = useColors();
  const scheme = useColorSchemeChoice();
  const { width } = useWindowDimensions();
  const wide = width >= WIDE;

  const [filters, setFilters] = useState<FilterValues>({ preset: "30d", site: ALL, material: ALL });
  const [chosenBucket, setChosenBucket] = useState<Bucket | null>(null);
  const [measure, setMeasure] = useState<TrendMeasure>("kg");
  const { sites, materials } = useFilterOptions();

  const today = nairobiDate(live.updatedAt);
  const range = presetRange(filters.preset, today);
  const query: Filters = {
    range,
    siteId: filters.site === ALL ? null : filters.site,
    materialCode: filters.material === ALL ? null : filters.material,
  };
  const bucket = effectiveBucket(chosenBucket, range);
  const key = `${range.from}|${range.to}|${query.siteId}|${query.materialCode}|${live.version}`;

  const summary = useQuery(() => fetchSummary(query), key);
  const trend = useQuery(() => fetchTrend(query, bucket), `${key}|${bucket}`);
  const siteTotals = useQuery(() => fetchSiteTotals(query), key);
  const materialTotals = useQuery(() => fetchMaterialTotals(query), key);
  const activity = useQuery(() => fetchActivity(query.siteId), `${query.siteId}|${live.version}`);

  const palette = chartSeries[scheme];
  const colorFor = materialColors(
    materials.filter((m) => m.isVerifiable).map((m) => m.code),
    palette,
    c.muted,
  );
  const siteName = sites.find((s) => s.id === query.siteId)?.name;
  const materialName = materials.find((m) => m.code === query.materialCode)?.displayName;
  const scope = [siteName ?? "All sites", materialName ?? "all materials"].join(" · ");

  const openDeliveries = () =>
    router.push({
      pathname: "/(admin)/deliveries",
      params: { preset: filters.preset, site: filters.site, material: filters.material },
    } as any);

  return (
    <View style={styles.page}>
      <WelcomeBanner live={live} />

      <View style={styles.statusRow}>
        <View accessible accessibilityLabel={live.live ? "Live updates on" : "Live updates off, refreshing every minute"} style={styles.livePill}>
          <View style={[styles.liveDot, { backgroundColor: live.live ? c.success : c.muted }]} />
          <Text style={[styles.liveText, { fontSize: fs(type.caption) }]}>{live.live ? "Live" : "Refreshing every minute"}</Text>
        </View>
        <Text style={[styles.meta, { fontSize: fs(type.caption) }]}>Updated {nairobiTime(live.updatedAt)} (Nairobi time)</Text>
      </View>

      <DashCard title="Filters" note={`${rangeTitle(range, today)} · ${scope}`}>
        <DashboardFilters materials={materials} onChange={setFilters} sites={sites} value={filters} />
      </DashCard>

      <Section query={summary}>
        {(data) => <SummaryTiles summary={data} wide={wide} />}
      </Section>

      <DashCard
        dimmed={trend.loading && trend.data !== null}
        note={measure === "kg" ? "Verified weight of approved deliveries, by review day" : "Deliveries submitted and approved"}
        title="Trend"
      >
        <View style={[styles.controls, wide ? styles.controlsWide : null]}>
          <View style={styles.control}>
            <Segmented
              name="Show"
              onChange={setMeasure}
              options={[
                { value: "kg", label: "Verified kg" },
                { value: "deliveries", label: "Deliveries" },
              ]}
              value={measure}
            />
          </View>
          {allowedBuckets(range).length > 1 ? (
            <View style={styles.control}>
              <Segmented
                name="Per"
                onChange={setChosenBucket}
                options={allowedBuckets(range).map((b) => ({ value: b, label: BUCKET_LABELS[b] }))}
                value={bucket}
              />
            </View>
          ) : null}
        </View>
        <Section query={trend} inline>
          {(points) => <TrendChart bucket={bucket} measure={measure} points={points} />}
        </Section>
      </DashCard>

      <View style={[styles.row, wide ? styles.rowWide : null]}>
        <View style={styles.col}>
          <DashCard dimmed={siteTotals.loading && siteTotals.data !== null} note="Verified weight, largest first" title="By site">
            <Section query={siteTotals} inline>
              {(rows) => <SiteBars color={palette[0]} rows={rows} />}
            </Section>
          </DashCard>
        </View>
        <View style={styles.col}>
          <DashCard dimmed={materialTotals.loading && materialTotals.data !== null} note="Share of verified weight" title="Materials">
            <Section query={materialTotals} inline>
              {(rows) => <MaterialDonut colorFor={colorFor} rows={rows} />}
            </Section>
          </DashCard>
        </View>
      </View>

      <View style={[styles.row, wide ? styles.rowWide : null]}>
        <View style={[styles.col, wide ? styles.colWide : null]}>
          <DashCard
            note={siteName ? `Latest at ${siteName}` : "Latest submissions and reviews, all sites"}
            right={<InlineLink label="All deliveries" onPress={openDeliveries} />}
            title="Live activity"
          >
            <Section query={activity} inline>
              {(items) => <ActivityFeed items={items} now={live.updatedAt} />}
            </Section>
          </DashCard>
        </View>
        <View style={styles.col}>
          <DashCard note="Every delivery with who reviewed it. Download them all as Excel, or one delivery as Excel or PDF." title="Deliveries">
            <SecondaryButton label="Open deliveries list" onPress={openDeliveries} />
          </DashCard>
        </View>
      </View>
    </View>
  );
}

// Shows the data once there is some (dimmed while refreshing is handled by
// the card), "Loading…" before the first answer, and an error with retry.
function Section<T>({ query, children, inline = false }: { query: Query<T>; children: (data: T) => ReactNode; inline?: boolean }) {
  const styles = useThemedStyles(makeStyles);
  if (query.data === null) {
    if (query.error) {
      return (
        <View style={inline ? null : styles.errorBox}>
          <Message tone="error">{query.error}</Message>
          <InlineLink label="Try again" onPress={query.retry} />
        </View>
      );
    }
    return <Message>Loading…</Message>;
  }
  return (
    <>
      {children(query.data)}
      {query.error ? (
        <View>
          <Message tone="error">{`${query.error} Showing the last figures.`}</Message>
          <InlineLink label="Try again" onPress={query.retry} />
        </View>
      ) : null}
    </>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    page: { gap: 16 },
    statusRow: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: 12, justifyContent: "space-between" },
    livePill: {
      alignItems: "center",
      backgroundColor: c.surface,
      borderColor: c.border,
      borderRadius: radius.pill,
      borderWidth: 1,
      flexDirection: "row",
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    liveDot: { borderRadius: 4, height: 8, width: 8 },
    liveText: { color: c.text, fontWeight: "600" },
    meta: { color: c.muted },
    controls: { gap: 10 },
    controlsWide: { flexDirection: "row" },
    control: { flex: 1 },
    row: { gap: 16 },
    rowWide: { alignItems: "stretch", flexDirection: "row" },
    col: { flex: 1 },
    colWide: { flex: 2 },
    errorBox: { gap: 4 },
  });
