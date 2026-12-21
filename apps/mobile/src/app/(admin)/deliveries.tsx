// Every delivery, with who reviewed it (change 6, admin_list_deliveries in
// migration 017). Same filters as the dashboard plus status; 50 at a time
// with "Show more". Downloads: an Excel workbook of up to 5000 matching
// deliveries, and for one delivery an Excel file or (on the web) a printable
// record to save as PDF. A table on a wide screen, cards on a phone.

import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";

import { ALL, DashboardFilters, useFilterOptions, type FilterValues } from "@/components/dashboard/DashboardFilters";
import { FilterChips } from "@/components/FilterChips";
import { DELIVERY_TONES, StatusBadge } from "@/components/StatusBadge";
import { InlineLink, Message, PrimaryButton, Screen, SecondaryButton } from "@/components/Ui";
import { fetchDeliveries, type DashboardFilters as Filters, type DeliveryStatusFilter } from "@/lib/admin/dashboard";
import {
  EXPORT_MAX_ROWS,
  PAGE_SIZE,
  RANGE_PRESETS,
  STATUS_LABELS,
  nairobiDateTime,
  presetRange,
  rangeTitle,
  type DeliveryRow,
  type RangePreset,
} from "@/lib/admin/dashboardModel";
import { deliveriesWorkbook, deliveryRecordHtml, deliveryRecordWorkbook, listFileName, recordFileName } from "@/lib/admin/deliveryExport";
import { canPrint, printHtml, saveFile } from "@/lib/export/saveFile";
import { XLSX_MIME } from "@/lib/export/xlsx";
import { nairobiDate } from "@/lib/recycler/model";
import { useQuery } from "@/lib/useQuery";
import { radius, type, type Palette } from "@/theme/tokens";
import { useFontSize } from "@/theme/useFontSize";
import { useThemedStyles } from "@/theme/useTheme";

const WIDE = 900;
const STATUS_OPTIONS: { value: string; label: string }[] = [
  { value: ALL, label: "All statuses" },
  { value: "pending", label: STATUS_LABELS.pending },
  { value: "approved", label: STATUS_LABELS.approved },
  { value: "rejected", label: STATUS_LABELS.rejected },
];

function isPreset(value: unknown): value is RangePreset {
  return RANGE_PRESETS.some((p) => p.value === value);
}

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default function AdminDeliveries() {
  const params = useLocalSearchParams<{ preset?: string; site?: string; material?: string }>();
  const styles = useThemedStyles(makeStyles);
  const fs = useFontSize();
  const { width } = useWindowDimensions();
  const wide = width >= WIDE;
  const { sites, materials } = useFilterOptions();

  const [filters, setFilters] = useState<FilterValues>(() => {
    const preset = one(params.preset);
    return {
      preset: isPreset(preset) ? preset : "30d",
      site: one(params.site) || ALL,
      material: one(params.material) || ALL,
    };
  });
  const [status, setStatus] = useState<string>(ALL);
  const [refresh, setRefresh] = useState(0);
  const [more, setMore] = useState<{ key: string; rows: DeliveryRow[] }>({ key: "", rows: [] });
  const [loadingMore, setLoadingMore] = useState(false);
  const [notice, setNotice] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [downloading, setDownloading] = useState(false);
  // Today in Nairobi, renewed on pull to refresh.
  const [today, setToday] = useState(() => nairobiDate(new Date()));
  const range = presetRange(filters.preset, today);
  const query: Filters = {
    range,
    siteId: filters.site === ALL ? null : filters.site,
    materialCode: filters.material === ALL ? null : filters.material,
  };
  const statusFilter = (status === ALL ? null : status) as DeliveryStatusFilter;
  const key = `${range.from}|${range.to}|${query.siteId}|${query.materialCode}|${statusFilter}|${refresh}`;

  const first = useQuery(() => fetchDeliveries(query, statusFilter, PAGE_SIZE, 0), key);
  const extra = more.key === key ? more.rows : [];
  const rows = first.data ? [...first.data.rows, ...extra] : [];
  const total = first.data?.total ?? 0;

  const loadMore = async () => {
    setLoadingMore(true);
    setNotice(null);
    try {
      const page = await fetchDeliveries(query, statusFilter, PAGE_SIZE, rows.length);
      setMore({ key, rows: [...extra, ...page.rows] });
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : "Could not load more." });
    } finally {
      setLoadingMore(false);
    }
  };

  const scope = [
    sites.find((x) => x.id === query.siteId)?.name ?? "All sites",
    materials.find((m) => m.code === query.materialCode)?.displayName ?? "all materials",
    statusFilter ? STATUS_LABELS[statusFilter] : "all statuses",
  ].join(" · ");

  const download = async () => {
    setDownloading(true);
    setNotice(null);
    try {
      const all = await fetchDeliveries(query, statusFilter, EXPORT_MAX_ROWS, 0);
      const bytes = deliveriesWorkbook(all.rows, {
        range: rangeTitle(range, today),
        filters: scope,
        exportedAt: new Date(),
        total: all.total,
      });
      await saveFile(listFileName(range), bytes, XLSX_MIME);
      const capped =
        all.total > all.rows.length ? ` (the first ${all.rows.length} of ${all.total}; choose a shorter period for the rest)` : "";
      setNotice({ tone: "success", text: `Excel file ready with ${all.rows.length} ${all.rows.length === 1 ? "delivery" : "deliveries"}${capped}.` });
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : "Could not create the file." });
    } finally {
      setDownloading(false);
    }
  };

  const recordActions = {
    excel: async (row: DeliveryRow) => {
      setNotice(null);
      try {
        await saveFile(recordFileName(row), deliveryRecordWorkbook(row), XLSX_MIME);
      } catch (error) {
        setNotice({ tone: "error", text: error instanceof Error ? error.message : "Could not create the file." });
      }
    },
    pdf: (row: DeliveryRow) => {
      setNotice(null);
      if (!printHtml(deliveryRecordHtml(row, new Date()))) {
        setNotice({ tone: "error", text: "The browser blocked the print window. Allow pop-ups for this site and try again." });
      }
    },
  };

  return (
    <Screen align="top" brand={false} onRefresh={() => {
        setToday(nairobiDate(new Date()));
        setRefresh((n) => n + 1);
      }} subtitle="Every delivery and who reviewed it. Times are Nairobi time.">
      <View style={styles.card}>
        <DashboardFilters materials={materials} onChange={setFilters} sites={sites} value={filters} />
        <View style={styles.group}>
          <Text style={[styles.label, { fontSize: fs(type.label) }]}>Status</Text>
          <FilterChips onChange={setStatus} options={STATUS_OPTIONS} scrollable value={status} />
        </View>
      </View>

      <View style={styles.toolbar}>
        <Text style={[styles.count, { fontSize: fs(type.body) }]}>
          {first.data ? `${rows.length} of ${total} · submitted ${rangeTitle(range, today)}` : " "}
        </Text>
        <View style={styles.toolbarButton}>
          <SecondaryButton disabled={downloading || total === 0} label={downloading ? "Preparing…" : "Download Excel"} onPress={() => void download()} />
        </View>
      </View>
      {notice ? <Message tone={notice.tone}>{notice.text}</Message> : null}

      {first.data === null ? (
        first.error ? (
          <View>
            <Message tone="error">{first.error}</Message>
            <InlineLink label="Try again" onPress={first.retry} />
          </View>
        ) : (
          <Message>Loading…</Message>
        )
      ) : rows.length === 0 ? (
        <Message>No deliveries match these filters.</Message>
      ) : wide ? (
        <DeliveryTable actions={recordActions} rows={rows} />
      ) : (
        <View style={styles.cards}>
          {rows.map((row) => (
            <DeliveryCard actions={recordActions} key={row.id} row={row} />
          ))}
        </View>
      )}

      {first.data && rows.length < total ? (
        <PrimaryButton label={`Show ${Math.min(PAGE_SIZE, total - rows.length)} more`} loading={loadingMore} onPress={() => void loadMore()} />
      ) : null}
    </Screen>
  );
}

function verifiedLine(row: DeliveryRow): string | null {
  if (row.verifiedWeightKg === null) return null;
  return `${row.verifiedWeightKg.toFixed(2)} kg${row.verifiedItems ? ` (${row.verifiedItems})` : ""}`;
}

type RecordActions = { excel: (row: DeliveryRow) => Promise<void>; pdf: (row: DeliveryRow) => void };

// "Excel" and, on the web, "PDF" for one delivery.
function RecordLinks({ row, actions }: { row: DeliveryRow; actions: RecordActions }) {
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.links}>
      <InlineLink label="Excel" onPress={() => void actions.excel(row)} />
      {canPrint ? <InlineLink label="PDF" onPress={() => actions.pdf(row)} /> : null}
    </View>
  );
}

function DeliveryCard({ row, actions }: { row: DeliveryRow; actions: RecordActions }) {
  const styles = useThemedStyles(makeStyles);
  const fs = useFontSize();
  const verified = verifiedLine(row);
  return (
    <View style={styles.deliveryCard}>
      <View style={styles.cardTop}>
        <View style={styles.cardTitleWrap}>
          <Text style={[styles.cardTitle, { fontSize: fs(type.cardTitle) }]}>{row.siteName}</Text>
          <Text style={[styles.meta, { fontSize: fs(type.meta) }]}>
            {row.collectorName ?? "Unknown collector"} · {nairobiDateTime(new Date(row.submittedAt))}
          </Text>
        </View>
        <StatusBadge label={STATUS_LABELS[row.status]} tone={DELIVERY_TONES[row.status]} />
      </View>
      <Text style={[styles.body, { fontSize: fs(type.body) }]}>
        Reported: {row.reportedMaterial}, {row.reportedWeightKg.toFixed(2)} kg
      </Text>
      {verified ? <Text style={[styles.body, { fontSize: fs(type.body) }]}>Verified: {verified}</Text> : null}
      {row.reviewerName || row.verifiedAt ? (
        <Text style={[styles.meta, { fontSize: fs(type.meta) }]}>
          {row.status === "rejected" ? "Rejected" : "Approved"} by {row.reviewerName ?? "unknown"}
          {row.verifiedAt ? `, ${nairobiDateTime(new Date(row.verifiedAt))}` : ""}
        </Text>
      ) : null}
      {row.rejectionReason ? <Text style={[styles.reason, { fontSize: fs(type.meta) }]}>Reason: {row.rejectionReason}</Text> : null}
      <View style={styles.cardActions}>
        <Text style={[styles.meta, { fontSize: fs(type.meta) }]}>Download this delivery:</Text>
        <RecordLinks actions={actions} row={row} />
      </View>
    </View>
  );
}

function DeliveryTable({ rows, actions }: { rows: DeliveryRow[]; actions: RecordActions }) {
  const styles = useThemedStyles(makeStyles);
  const fs = useFontSize();
  const cell = [styles.td, { fontSize: fs(type.meta) }];
  return (
    <View style={styles.table}>
      <View style={[styles.tr, styles.thRow]}>
        {["Submitted", "Site", "Collector", "Reported", "Status", "Verified", "Reviewed by", "Download"].map((h, i) => (
          <Text key={h} style={[styles.th, { fontSize: fs(type.caption) }, i === 5 ? styles.wideCol : null]}>
            {h}
          </Text>
        ))}
      </View>
      {rows.map((row) => (
        <View key={row.id} style={styles.tr}>
          <Text style={cell}>{nairobiDateTime(new Date(row.submittedAt))}</Text>
          <Text style={cell}>{row.siteName}</Text>
          <Text style={cell}>{row.collectorName ?? "–"}</Text>
          <Text style={cell}>
            {row.reportedMaterial}, {row.reportedWeightKg.toFixed(2)} kg
          </Text>
          <View style={styles.tdBox}>
            <StatusBadge label={STATUS_LABELS[row.status]} tone={DELIVERY_TONES[row.status]} />
          </View>
          <Text style={[...cell, styles.wideCol]}>{verifiedLine(row) ?? (row.rejectionReason ? `Reason: ${row.rejectionReason}` : "–")}</Text>
          <Text style={cell}>
            {row.reviewerName ?? "–"}
            {row.verifiedAt ? `\n${nairobiDateTime(new Date(row.verifiedAt))}` : ""}
          </Text>
          <View style={styles.tdBox}>
            <RecordLinks actions={actions} row={row} />
          </View>
        </View>
      ))}
    </View>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    card: { backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.xl, borderWidth: 1, gap: 10, padding: 16 },
    group: { gap: 6 },
    label: { color: c.muted, fontWeight: "600" },
    toolbar: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: 12, justifyContent: "space-between" },
    toolbarButton: { minWidth: 180 },
    count: { color: c.text, flex: 1, fontWeight: "600" },
    cards: { gap: 10 },
    deliveryCard: { backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.lg, borderWidth: 1, gap: 6, padding: 14 },
    cardTop: { alignItems: "flex-start", flexDirection: "row", gap: 10, justifyContent: "space-between" },
    cardTitleWrap: { flex: 1, gap: 2 },
    cardTitle: { color: c.text, fontWeight: "700" },
    body: { color: c.text },
    meta: { color: c.muted },
    reason: { color: c.danger },
    table: { backgroundColor: c.surface, borderColor: c.border, borderRadius: radius.lg, borderWidth: 1, overflow: "hidden" },
    tr: { alignItems: "center", borderTopColor: c.divider, borderTopWidth: 1, flexDirection: "row", gap: 12, paddingHorizontal: 14, paddingVertical: 10 },
    thRow: { backgroundColor: c.background, borderTopWidth: 0 },
    th: { color: c.muted, flex: 1, fontWeight: "700", textTransform: "uppercase" },
    td: { color: c.text, flex: 1 },
    tdBox: { alignItems: "flex-start", flex: 1 },
    wideCol: { flex: 1.6 },
    links: { flexDirection: "row", gap: 16 },
    cardActions: { alignItems: "center", flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: 4 },
  });
