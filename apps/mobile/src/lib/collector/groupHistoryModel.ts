// The group's delivery history (change 7, migration 018): choosing months,
// adding up the totals, and the Excel statement. Pure TypeScript, tested
// by groupHistoryModel.test.ts. A month is "YYYY-MM"; dates are Nairobi
// calendar days as "YYYY-MM-DD".

import { buildXlsx, type Cell, type Sheet } from "../export/xlsx.ts";

export type Month = string;

const SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

// The longest period the database accepts is about three years; the app
// allows 36 whole months.
export const MAX_MONTHS = 36;

export function monthOf(day: string): Month {
  return day.slice(0, 7);
}

function index(month: Month): number {
  const [y, m] = month.split("-").map(Number);
  return y * 12 + (m - 1);
}

function fromIndex(i: number): Month {
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}

export function addMonths(month: Month, n: number): Month {
  return fromIndex(index(month) + n);
}

// Months from `from` to `to`, both included.
export function monthCount(from: Month, to: Month): number {
  return index(to) - index(from) + 1;
}

// "Oct 2026"
export function monthLabel(month: Month): string {
  return `${SHORT[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
}

// "October 2026"
export function monthLongLabel(month: Month): string {
  return `${LONG[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
}

// "Oct – Dec 2026", "Nov 2025 – Jan 2026", "October 2026"
export function periodLabel(from: Month, to: Month): string {
  if (from === to) return monthLongLabel(from);
  if (from.slice(0, 4) === to.slice(0, 4)) return `${SHORT[Number(from.slice(5, 7)) - 1]} – ${monthLabel(to)}`;
  return `${monthLabel(from)} – ${monthLabel(to)}`;
}

function daysInMonth(month: Month): number {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

// The dates the database is asked for: first day of `from` to last day of `to`.
export function periodDates(from: Month, to: Month): { from: string; to: string } {
  return { from: `${from}-01`, to: `${to}-${String(daysInMonth(to)).padStart(2, "0")}` };
}

export type Period = { from: Month; to: Month };
export type PeriodPreset = "thisMonth" | "last3" | "thisYear" | "last12";

export const PERIOD_PRESETS: { value: PeriodPreset; label: string }[] = [
  { value: "thisMonth", label: "This month" },
  { value: "last3", label: "Last 3 months" },
  { value: "thisYear", label: "This year" },
  { value: "last12", label: "Last 12 months" },
];

export function presetPeriod(preset: PeriodPreset, current: Month): Period {
  switch (preset) {
    case "thisMonth":
      return { from: current, to: current };
    case "last3":
      return { from: addMonths(current, -2), to: current };
    case "thisYear":
      return { from: `${current.slice(0, 4)}-01`, to: current };
    case "last12":
      return { from: addMonths(current, -11), to: current };
  }
}

// Keeps a chosen period valid after one end moves: never in the future,
// `from` not after `to`, and at most MAX_MONTHS long. `moved` says which
// end the person changed, so the other end gives way.
export function clampPeriod(period: Period, current: Month, moved: "from" | "to"): Period {
  let { from, to } = period;
  if (index(to) > index(current)) to = current;
  if (index(from) > index(current)) from = current;
  if (index(from) > index(to)) {
    if (moved === "from") to = from;
    else from = to;
  }
  if (monthCount(from, to) > MAX_MONTHS) {
    if (moved === "from") to = addMonths(from, MAX_MONTHS - 1);
    else from = addMonths(to, -(MAX_MONTHS - 1));
  }
  return { from, to };
}

// Totals ------------------------------------------------------------------

export type MonthCounts = { month: Month; submitted: number; approved: number; rejected: number; verifiedKg: number };
export type MaterialMonth = { month: Month; code: string; name: string; verifiedKg: number };

export type GroupSummary = {
  verifiedKg: number;
  submitted: number;
  approved: number;
  rejected: number;
  byMaterial: { code: string; name: string; verifiedKg: number; share: number }[];
  byMonth: MonthCounts[];
  // Verified kg per material for each month (zero where none).
  grid: { code: string; name: string; perMonth: number[]; total: number }[];
};

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function summarise(months: MonthCounts[], materials: MaterialMonth[]): GroupSummary {
  const verifiedKg = round2(months.reduce((sum, m) => sum + m.verifiedKg, 0));
  const order: string[] = [];
  const names = new Map<string, string>();
  for (const row of materials) {
    if (!names.has(row.code)) {
      order.push(row.code);
      names.set(row.code, row.name);
    }
  }
  const monthIndex = new Map(months.map((m, i) => [m.month, i]));
  const grid = order.map((code) => {
    const perMonth = months.map(() => 0);
    for (const row of materials) {
      const i = monthIndex.get(row.month);
      if (row.code === code && i !== undefined) perMonth[i] = round2(perMonth[i] + row.verifiedKg);
    }
    return { code, name: names.get(code) ?? code, perMonth, total: round2(perMonth.reduce((a, b) => a + b, 0)) };
  });
  const materialTotal = grid.reduce((sum, g) => sum + g.total, 0);
  const byMaterial = [...grid]
    .sort((a, b) => b.total - a.total)
    .map((g) => ({
      code: g.code,
      name: g.name,
      verifiedKg: g.total,
      share: materialTotal > 0 ? Math.round((g.total / materialTotal) * 1000) / 10 : 0,
    }));
  return {
    verifiedKg,
    submitted: months.reduce((sum, m) => sum + m.submitted, 0),
    approved: months.reduce((sum, m) => sum + m.approved, 0),
    rejected: months.reduce((sum, m) => sum + m.rejected, 0),
    byMaterial,
    byMonth: months,
    grid,
  };
}

// The statement ------------------------------------------------------------

export type GroupDelivery = {
  id: string;
  submittedAt: string;
  recordedByMe: boolean;
  reportedMaterial: string;
  reportedWeightKg: number;
  status: "pending" | "approved" | "rejected";
  verifiedWeightKg: number | null;
  verifiedItems: string | null;
  reviewerName: string | null;
  verifiedAt: string | null;
  rejectionReason: string | null;
};

const STATUS_TEXT: Record<GroupDelivery["status"], string> = {
  pending: "Pending review",
  approved: "Approved",
  rejected: "Rejected",
};

function when(at: string | null): Cell {
  return at ? { dateTime: new Date(at) } : null;
}

export function statementWorkbook(input: {
  siteName: string;
  onlyMine: boolean;
  period: Period;
  summary: GroupSummary;
  deliveries: GroupDelivery[];
  exportedAt: string;
}): Uint8Array {
  const { summary, period } = input;
  const months = summary.byMonth.map((m) => m.month);
  const summarySheet: Sheet = {
    name: "By material",
    // No filter buttons: sorting would move the Total row.
    columns: [
      { header: "Material", width: 18 },
      ...months.map((m) => ({ header: `${monthLabel(m)} (kg)`, width: 13, format: "decimal" as const })),
      { header: "Total (kg)", width: 13, format: "decimal" },
    ],
    rows: [
      ...summary.grid.map((g) => [g.name, ...g.perMonth, g.total] as Cell[]),
      ["Total", ...summary.byMonth.map((m) => m.verifiedKg), summary.verifiedKg],
    ],
  };
  const monthSheet: Sheet = {
    name: "By month",
    table: true,
    columns: [
      { header: "Month", width: 16 },
      { header: "Deliveries sent", width: 16 },
      { header: "Approved", width: 12 },
      { header: "Rejected", width: 12 },
      { header: "Verified kg", width: 14, format: "decimal" },
    ],
    rows: summary.byMonth.map((m) => [monthLongLabel(m.month), m.submitted, m.approved, m.rejected, m.verifiedKg]),
  };
  const deliverySheet: Sheet = {
    name: "Deliveries",
    table: true,
    columns: [
      { header: "Sent (Nairobi time)", width: 20, format: "dateTime" },
      { header: "Recorded on my account", width: 12 },
      { header: "Material reported", width: 18 },
      { header: "Reported kg", width: 12, format: "decimal" },
      { header: "Status", width: 22 },
      { header: "Verified kg", width: 13, format: "decimal" },
      { header: "Verified materials", width: 32 },
      { header: "Reviewed by", width: 18 },
      { header: "Reviewed (Nairobi time)", width: 20, format: "dateTime" },
      { header: "Rejection reason", width: 28 },
    ],
    rows: input.deliveries.map((d) => [
      when(d.submittedAt),
      d.recordedByMe ? "Yes" : "No",
      d.reportedMaterial,
      d.reportedWeightKg,
      STATUS_TEXT[d.status],
      d.verifiedWeightKg,
      d.verifiedItems,
      d.reviewerName,
      when(d.verifiedAt),
      d.rejectionReason,
    ]),
  };
  const about: Sheet = {
    name: "About",
    columns: [
      { header: "Takalex delivery statement", width: 28 },
      { header: "", width: 56 },
    ],
    rows: [
      ["Group", input.siteName],
      ["Showing", input.onlyMine ? "Only deliveries recorded on my account" : "Everyone in the group"],
      ["Period", periodLabel(period.from, period.to)],
      ["Verified kg", summary.verifiedKg],
      ["Deliveries sent", summary.submitted],
      ["Approved", summary.approved],
      ["Rejected", summary.rejected],
      ["Downloaded", input.exportedAt],
      [
        "Note",
        "Verified kg is the weight Chemolex staff confirmed, counted in the month the delivery was approved. Reported kg is what was entered when the delivery was recorded.",
      ],
    ],
  };
  return buildXlsx([about, summarySheet, monthSheet, deliverySheet]);
}

// "takalex-youthprinua-2026-10-to-2026-12.xlsx", with "-mine" for a
// personal statement.
export function statementFileName(siteName: string, period: Period, onlyMine = false): string {
  const slug = siteName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "group";
  const months = period.from === period.to ? period.from : `${period.from}-to-${period.to}`;
  return `takalex-${slug}${onlyMine ? "-mine" : ""}-${months}.xlsx`;
}
