// The dashboard's main chart: verified kg (one line with a light area), or
// deliveries (submitted and approved, two lines on the same count axis),
// per day, week or month. Drawn with react-native-svg; hovering (web) or
// touching (phone) a period shows a crosshair and a tooltip with its
// values, and "Show as table" lists every period for screen readers.

import { useState } from "react";
import { Pressable, StyleSheet, Text, View, type LayoutChangeEvent } from "react-native";
import Svg, { Circle, Line, Path, Text as SvgText } from "react-native-svg";

import { InlineLink } from "@/components/Ui";
import type { TrendPoint } from "@/lib/admin/dashboard";
import { bucketLabel, bucketTitle, compactKg, countLabel, niceTicks, tickLabel, type Bucket } from "@/lib/admin/dashboardModel";
import { chartSeries, radius, type, type Palette } from "@/theme/tokens";
import { useFontSize } from "@/theme/useFontSize";
import { useColorSchemeChoice, useColors, useThemedStyles } from "@/theme/useTheme";

export type TrendMeasure = "kg" | "deliveries";

const HEIGHT = 220;
const PAD = { top: 12, right: 12, bottom: 28, left: 48 };
const MAX_X_LABELS = 7;

type Series = { name: string; color: string; values: number[]; format: (v: number) => string };

export function TrendChart({ points, bucket, measure }: { points: TrendPoint[]; bucket: Bucket; measure: TrendMeasure }) {
  const c = useColors();
  const scheme = useColorSchemeChoice();
  const styles = useThemedStyles(makeStyles);
  const fs = useFontSize();
  const [width, setWidth] = useState(0);
  const [hovered, setActive] = useState<number | null>(null);
  const [showTable, setShowTable] = useState(false);

  const palette = chartSeries[scheme];
  const series: Series[] =
    measure === "kg"
      ? [{ name: "Verified kg", color: palette[0], values: points.map((p) => p.verifiedKg), format: compactKg }]
      : [
          { name: "Submitted", color: palette[0], values: points.map((p) => p.submitted), format: countLabel },
          { name: "Approved", color: palette[1], values: points.map((p) => p.approved), format: countLabel },
        ];

  const max = Math.max(0, ...series.flatMap((s) => s.values));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1] || 1;
  const n = points.length;
  const plotW = Math.max(0, width - PAD.left - PAD.right);
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const step = n > 0 ? plotW / n : 0;
  const x = (i: number) => PAD.left + (i + 0.5) * step;
  const y = (v: number) => PAD.top + plotH * (1 - v / top);
  const baseline = PAD.top + plotH;
  const labelEvery = Math.max(1, Math.ceil(n / MAX_X_LABELS));
  const empty = max === 0;
  // A hovered period from before the data changed may no longer exist.
  const active = hovered !== null && hovered < n ? hovered : null;

  const linePath = (values: number[]) => values.map((v, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(v)}`).join(" ");
  const areaPath = (values: number[]) =>
    n === 0 ? "" : `M${x(0)},${baseline} ${values.map((v, i) => `L${x(i)},${y(v)}`).join(" ")} L${x(n - 1)},${baseline} Z`;

  const summary =
    measure === "kg"
      ? `Verified kg per ${bucket}: ${points.map((p) => `${bucketLabel(p.bucketStart, bucket)} ${compactKg(p.verifiedKg)}`).join(", ")}`
      : `Deliveries per ${bucket}: ${points
          .map((p) => `${bucketLabel(p.bucketStart, bucket)} ${p.submitted} submitted, ${p.approved} approved`)
          .join("; ")}`;

  const tooltipLeft = active === null ? 0 : Math.min(Math.max(x(active) - 90, 0), Math.max(0, width - 180));

  return (
    <View style={styles.wrap}>
      {series.length > 1 ? (
        <View style={styles.legend}>
          {series.map((s) => (
            <View key={s.name} style={styles.legendItem}>
              <View style={[styles.legendKey, { backgroundColor: s.color }]} />
              <Text style={[styles.legendText, { fontSize: fs(type.meta) }]}>{s.name}</Text>
            </View>
          ))}
        </View>
      ) : null}

      <View
        accessible
        accessibilityLabel={summary}
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
        style={{ height: HEIGHT }}
      >
        {width > 0 ? (
          <Svg height={HEIGHT} width={width}>
            {ticks.map((t) => (
              <Line key={`g${t}`} stroke={c.divider} strokeWidth={1} x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} />
            ))}
            {ticks.map((t) => (
              <SvgText key={`t${t}`} fill={c.muted} fontSize={11} textAnchor="end" x={PAD.left - 8} y={y(t) + 4}>
                {tickLabel(t)}
              </SvgText>
            ))}
            {points.map((p, i) =>
              i % labelEvery === 0 ? (
                <SvgText key={`x${p.bucketStart}`} fill={c.muted} fontSize={11} textAnchor="middle" x={x(i)} y={HEIGHT - 8}>
                  {bucketLabel(p.bucketStart, bucket)}
                </SvgText>
              ) : null,
            )}
            {active !== null ? (
              <Line stroke={c.inputBorder} strokeWidth={1} x1={x(active)} x2={x(active)} y1={PAD.top} y2={baseline} />
            ) : null}
            {series.length === 1 && !empty ? <Path d={areaPath(series[0].values)} fill={series[0].color} fillOpacity={0.1} /> : null}
            {series.map((s) =>
              n > 1 ? (
                <Path key={`l${s.name}`} d={linePath(s.values)} fill="none" stroke={s.color} strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} />
              ) : null,
            )}
            {series.map((s) => {
              const i = active ?? n - 1;
              if (i < 0) return null;
              return <Circle key={`d${s.name}`} cx={x(i)} cy={y(s.values[i])} fill={s.color} r={4.5} stroke={c.surface} strokeWidth={2} />;
            })}
          </Svg>
        ) : null}

        {/* Hit areas, one per period, wider than the marks. */}
        <View style={[styles.hits, { left: PAD.left, right: PAD.right, top: PAD.top, height: plotH }]}>
          {points.map((p, i) => (
            <Pressable
              key={p.bucketStart}
              accessible={false}
              onHoverIn={() => setActive(i)}
              onHoverOut={() => setActive((a) => (a === i ? null : a))}
              onPressIn={() => setActive(i)}
              style={styles.hit}
            />
          ))}
        </View>

        {active !== null && points[active] ? (
          <View pointerEvents="none" style={[styles.tooltip, { left: tooltipLeft }]}>
            <Text style={[styles.tooltipTitle, { fontSize: fs(type.meta) }]}>{bucketTitle(points[active].bucketStart, bucket)}</Text>
            {series.map((s) => (
              <View key={s.name} style={styles.tooltipRow}>
                <View style={[styles.legendKey, { backgroundColor: s.color }]} />
                <Text style={[styles.tooltipText, { fontSize: fs(type.meta) }]}>
                  {s.name}: {s.format(s.values[active])}
                </Text>
              </View>
            ))}
            {measure === "kg" ? (
              <Text style={[styles.tooltipMuted, { fontSize: fs(type.caption) }]}>
                {points[active].approved} approved · {points[active].rejected} rejected
              </Text>
            ) : null}
          </View>
        ) : null}

        {empty ? (
          <View pointerEvents="none" style={styles.emptyWrap}>
            <Text style={[styles.emptyText, { fontSize: fs(type.meta) }]}>No activity in this period</Text>
          </View>
        ) : null}
      </View>

      <InlineLink label={showTable ? "Hide table" : "Show as table"} onPress={() => setShowTable((v) => !v)} />
      {showTable ? (
        <View style={styles.table}>
          <View style={[styles.tr, styles.th]}>
            <Text style={[styles.tdWide, styles.thText]}>Period</Text>
            <Text style={[styles.td, styles.thText]}>Verified</Text>
            <Text style={[styles.td, styles.thText]}>Submitted</Text>
            <Text style={[styles.td, styles.thText]}>Approved</Text>
            <Text style={[styles.td, styles.thText]}>Rejected</Text>
          </View>
          {points.map((p) => (
            <View key={p.bucketStart} style={styles.tr}>
              <Text style={styles.tdWide}>{bucketTitle(p.bucketStart, bucket)}</Text>
              <Text style={styles.td}>{compactKg(p.verifiedKg)}</Text>
              <Text style={styles.td}>{p.submitted}</Text>
              <Text style={styles.td}>{p.approved}</Text>
              <Text style={styles.td}>{p.rejected}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    wrap: { gap: 8 },
    legend: { flexDirection: "row", flexWrap: "wrap", gap: 16 },
    legendItem: { alignItems: "center", flexDirection: "row", gap: 6 },
    legendKey: { borderRadius: 2, height: 3, width: 14 },
    legendText: { color: c.text },
    hits: { flexDirection: "row", position: "absolute" },
    hit: { flex: 1 },
    tooltip: {
      backgroundColor: c.surface,
      borderColor: c.border,
      borderRadius: radius.md,
      borderWidth: 1,
      gap: 4,
      padding: 10,
      position: "absolute",
      top: 0,
      width: 180,
      shadowColor: "#000",
      shadowOpacity: 0.12,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 2 },
      elevation: 3,
    },
    tooltipTitle: { color: c.text, fontWeight: "700" },
    tooltipRow: { alignItems: "center", flexDirection: "row", gap: 6 },
    tooltipText: { color: c.text },
    tooltipMuted: { color: c.muted },
    emptyWrap: { alignItems: "center", bottom: PAD.bottom, justifyContent: "center", left: PAD.left, position: "absolute", right: 0, top: 0 },
    emptyText: { color: c.muted },
    table: { borderColor: c.border, borderRadius: radius.sm, borderWidth: 1, overflow: "hidden" },
    tr: { borderTopColor: c.divider, borderTopWidth: 1, flexDirection: "row", paddingHorizontal: 10, paddingVertical: 6 },
    th: { backgroundColor: c.background, borderTopWidth: 0 },
    thText: { color: c.muted, fontWeight: "700" },
    td: { color: c.text, flex: 1, fontSize: type.meta, fontVariant: ["tabular-nums"], textAlign: "right" },
    tdWide: { color: c.text, flex: 2, fontSize: type.meta },
  });
