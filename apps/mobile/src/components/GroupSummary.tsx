// History → Summary for collectors (change 7, migration 018): what the
// whole group, or only this account, delivered in the chosen months, by
// material and by month, and an Excel statement to download. Needs the internet; the Deliveries
// view of History keeps working offline.

import { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import Feather from "@/components/Feather";
import { FilterChips } from "@/components/FilterChips";
import { SectionHeading } from "@/components/ReviewUi";
import { Segmented } from "@/components/Segmented";
import { InlineLink, Message, PrimaryButton } from "@/components/Ui";
import { fetchGroupDeliveries, fetchGroupTotals } from "@/lib/collector/groupHistory";
import {
  PERIOD_PRESETS,
  addMonths,
  clampPeriod,
  monthLabel,
  monthLongLabel,
  monthOf,
  periodLabel,
  presetPeriod,
  statementFileName,
  statementWorkbook,
  summarise,
  type Month,
  type Period,
  type PeriodPreset,
} from "@/lib/collector/groupHistoryModel";
import { compactKg, nairobiDateTime } from "@/lib/admin/dashboardModel";
import { saveFile } from "@/lib/export/saveFile";
import { XLSX_MIME } from "@/lib/export/xlsx";
import { nairobiDate } from "@/lib/recycler/model";
import { useQuery } from "@/lib/useQuery";
import { radius, type, type Palette } from "@/theme/tokens";
import { useFontSize } from "@/theme/useFontSize";
import { useColors, useThemedStyles } from "@/theme/useTheme";

const CUSTOM = "custom";

export function GroupSummary({ siteName }: { siteName: string | null }) {
  const styles = useThemedStyles(makeStyles);
  const fs = useFontSize();
  const c = useColors();
  const [current] = useState<Month>(() => monthOf(nairobiDate(new Date())));
  const [preset, setPreset] = useState<PeriodPreset | typeof CUSTOM>("last3");
  const [period, setPeriod] = useState<Period>(() => presetPeriod("last3", monthOf(nairobiDate(new Date()))));
  const [scope, setScope] = useState<"group" | "mine">("group");
  const onlyMine = scope === "mine";
  const [notice, setNotice] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [downloading, setDownloading] = useState(false);

  const totals = useQuery(() => fetchGroupTotals(period, onlyMine), `${period.from}|${period.to}|${scope}`);
  const summary = totals.data ? summarise(totals.data.months, totals.data.materials) : null;
  const maxMaterial = summary ? Math.max(0, ...summary.byMaterial.map((m) => m.verifiedKg)) : 0;

  const choosePreset = (value: string) => {
    setNotice(null);
    if (value === CUSTOM) {
      setPreset(CUSTOM);
      return;
    }
    const next = value as PeriodPreset;
    setPreset(next);
    setPeriod(presetPeriod(next, current));
  };

  const move = (end: "from" | "to", step: number) => {
    setNotice(null);
    setPreset(CUSTOM);
    setPeriod((p) => clampPeriod({ ...p, [end]: addMonths(p[end], step) }, current, end));
  };

  const download = async () => {
    if (!summary) return;
    setDownloading(true);
    setNotice(null);
    try {
      const { siteName: fromServer, deliveries } = await fetchGroupDeliveries(period, onlyMine);
      const group = siteName ?? fromServer ?? "Group";
      const bytes = statementWorkbook({
        siteName: group,
        onlyMine,
        period,
        summary,
        deliveries,
        exportedAt: nairobiDateTime(new Date()),
      });
      await saveFile(statementFileName(group, period, onlyMine), bytes, XLSX_MIME);
      setNotice({ tone: "success", text: `Statement ready: ${periodLabel(period.from, period.to)}, ${deliveries.length} deliveries.` });
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : "Could not create the statement." });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <View style={styles.page}>
      <View style={styles.card}>
        <Text style={[styles.label, { fontSize: fs(type.label) }]}>Deliveries</Text>
        <Segmented
          name="Deliveries"
          onChange={(next) => {
            setNotice(null);
            setScope(next);
          }}
          options={[
            { value: "group", label: "Whole group" },
            { value: "mine", label: "Only mine" },
          ]}
          value={scope}
        />
        <Text style={[styles.label, { fontSize: fs(type.label) }]}>Period</Text>
        <FilterChips
          onChange={choosePreset}
          options={[...PERIOD_PRESETS, { value: CUSTOM, label: "Choose months" }]}
          scrollable
          value={preset}
        />
        {preset === CUSTOM ? (
          <View style={styles.steppers}>
            <MonthStepper
              canEarlier
              canLater={period.from < current}
              label="From"
              month={period.from}
              onEarlier={() => move("from", -1)}
              onLater={() => move("from", 1)}
            />
            <MonthStepper
              canEarlier
              canLater={period.to < current}
              label="To"
              month={period.to}
              onEarlier={() => move("to", -1)}
              onLater={() => move("to", 1)}
            />
          </View>
        ) : null}
        <Text style={[styles.meta, { fontSize: fs(type.meta) }]}>
          {periodLabel(period.from, period.to)} ·{" "}
          {onlyMine ? "deliveries recorded on your account" : siteName ? `everyone in ${siteName}` : "your whole group"}
        </Text>
      </View>

      {summary === null ? (
        totals.error ? (
          <View>
            <Message tone="error">{totals.error}</Message>
            <InlineLink label="Try again" onPress={totals.retry} />
          </View>
        ) : (
          <Message>Loading…</Message>
        )
      ) : (
        <View style={[styles.page, totals.loading ? styles.dimmed : null]}>
          {totals.error ? <Message tone="error">{`${totals.error} Showing the last figures.`}</Message> : null}

          <View accessible accessibilityLabel={`Verified ${compactKg(summary.verifiedKg)}`} style={styles.hero}>
            <Text style={[styles.heroLabel, { fontSize: fs(type.meta) }]}>Verified weight</Text>
            <Text style={[styles.heroValue, { fontSize: fs(40) }]}>{compactKg(summary.verifiedKg)}</Text>
            <Text style={[styles.meta, { fontSize: fs(type.meta) }]}>
              {summary.submitted} sent · {summary.approved} approved · {summary.rejected} rejected
            </Text>
          </View>

          <View>
            <SectionHeading note="Verified weight, largest first">By material</SectionHeading>
            <View style={styles.card}>
              {summary.byMaterial.length === 0 ? (
                <Text style={[styles.meta, { fontSize: fs(type.meta) }]}>No approved deliveries in this period yet.</Text>
              ) : (
                summary.byMaterial.map((m) => (
                  <View
                    key={m.code}
                    accessible
                    accessibilityLabel={`${m.name}: ${compactKg(m.verifiedKg)}, ${m.share}%`}
                    style={styles.barRow}
                  >
                    <View style={styles.barText}>
                      <Text style={[styles.body, styles.flex, { fontSize: fs(type.body) }]}>{m.name}</Text>
                      <Text style={[styles.value, { fontSize: fs(type.body) }]}>{compactKg(m.verifiedKg)}</Text>
                      <Text style={[styles.share, { fontSize: fs(type.meta) }]}>{m.share}%</Text>
                    </View>
                    <View style={styles.track}>
                      <View
                        style={[
                          styles.fill,
                          { backgroundColor: c.primary, width: `${maxMaterial > 0 ? Math.max(2, (m.verifiedKg / maxMaterial) * 100) : 0}%` },
                        ]}
                      />
                    </View>
                  </View>
                ))
              )}
            </View>
          </View>

          <View>
            <SectionHeading note="Verified weight counts in the month it was approved">By month</SectionHeading>
            <View style={styles.card}>
              {[...summary.byMonth].reverse().map((m) => (
                <View
                  key={m.month}
                  accessible
                  accessibilityLabel={`${monthLongLabel(m.month)}: ${compactKg(m.verifiedKg)} verified, ${m.submitted} sent, ${m.approved} approved, ${m.rejected} rejected`}
                  style={styles.monthRow}
                >
                  <View style={styles.flex}>
                    <Text style={[styles.body, { fontSize: fs(type.body) }]}>{monthLongLabel(m.month)}</Text>
                    <Text style={[styles.meta, { fontSize: fs(type.caption) }]}>
                      {m.submitted} sent · {m.approved} approved · {m.rejected} rejected
                    </Text>
                  </View>
                  <Text style={[styles.value, { fontSize: fs(type.body) }]}>{compactKg(m.verifiedKg)}</Text>
                </View>
              ))}
            </View>
          </View>

          {notice ? <Message tone={notice.tone}>{notice.text}</Message> : null}
          <PrimaryButton
            label={onlyMine ? "Download my statement" : "Download group statement"}
            loading={downloading}
            onPress={() => void download()}
          />
          <Text style={[styles.meta, { fontSize: fs(type.caption) }]}>
            {onlyMine
              ? "Your statement has your totals by material and month and every delivery recorded on your account in the period."
              : "The statement has the group's totals by material and month and every delivery in the period. Deliveries recorded by other members are included without their names."}
          </Text>
        </View>
      )}
    </View>
  );
}

function MonthStepper({
  label,
  month,
  onEarlier,
  onLater,
  canEarlier,
  canLater,
}: {
  label: string;
  month: Month;
  onEarlier: () => void;
  onLater: () => void;
  canEarlier: boolean;
  canLater: boolean;
}) {
  const styles = useThemedStyles(makeStyles);
  const c = useColors();
  const fs = useFontSize();
  return (
    <View style={styles.stepper}>
      <Text style={[styles.stepLabel, { fontSize: fs(type.body) }]}>{label}</Text>
      <Pressable
        accessibilityLabel={`${label}: earlier month`}
        accessibilityRole="button"
        accessibilityState={{ disabled: !canEarlier }}
        disabled={!canEarlier}
        hitSlop={8}
        onPress={onEarlier}
        style={styles.stepButton}
      >
        <Feather color={canEarlier ? c.primary : c.muted} name="chevron-left" size={22} />
      </Pressable>
      <Text accessibilityLiveRegion="polite" style={[styles.stepMonth, { fontSize: fs(type.body) }]}>
        {monthLabel(month)}
      </Text>
      <Pressable
        accessibilityLabel={`${label}: later month`}
        accessibilityRole="button"
        accessibilityState={{ disabled: !canLater }}
        disabled={!canLater}
        hitSlop={8}
        onPress={onLater}
        style={styles.stepButton}
      >
        <Feather color={canLater ? c.primary : c.muted} name="chevron-right" size={22} />
      </Pressable>
    </View>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    page: { gap: 16 },
    dimmed: { opacity: 0.6 },
    card: { backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.xl, borderWidth: 1, gap: 12, padding: 16 },
    label: { color: c.muted, fontWeight: "600" },
    meta: { color: c.muted },
    body: { color: c.text },
    value: { color: c.text, fontVariant: ["tabular-nums"], fontWeight: "700" },
    share: { color: c.muted, fontVariant: ["tabular-nums"], minWidth: 48, textAlign: "right" },
    flex: { flex: 1 },
    steppers: { gap: 8 },
    stepper: { alignItems: "center", flexDirection: "row", gap: 8 },
    stepLabel: { color: c.muted, fontWeight: "600", width: 48 },
    stepButton: {
      alignItems: "center",
      borderColor: c.border,
      borderRadius: radius.pill,
      borderWidth: 1,
      height: 44,
      justifyContent: "center",
      width: 44,
    },
    stepMonth: { color: c.text, fontWeight: "700", minWidth: 90, textAlign: "center" },
    hero: { backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.xl, borderWidth: 1, gap: 4, padding: 18 },
    heroLabel: { color: c.muted, fontWeight: "600" },
    heroValue: { color: c.text, fontWeight: "700" },
    barRow: { gap: 6 },
    barText: { alignItems: "center", flexDirection: "row", gap: 10 },
    track: { backgroundColor: c.track, borderRadius: 4, height: 10, overflow: "hidden" },
    fill: { borderBottomRightRadius: 4, borderTopRightRadius: 4, height: 10 },
    monthRow: {
      alignItems: "center",
      borderBottomColor: c.divider,
      borderBottomWidth: 1,
      flexDirection: "row",
      gap: 12,
      paddingBottom: 10,
    },
  });
