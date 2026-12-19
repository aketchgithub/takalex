// Date ranges, periods and number formatting for the admin
// dashboard and deliveries list (migration 017). Pure TypeScript, tested by
// dashboardModel.test.ts. Dates are Nairobi calendar days as YYYY-MM-DD
// (nairobiDate in lib/recycler/model.ts).

const DAY_MS = 24 * 60 * 60 * 1000;
const NAIROBI_OFFSET_MS = 3 * 60 * 60 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export type RangePreset = "today" | "7d" | "30d" | "month" | "90d" | "12m";
export type Bucket = "day" | "week" | "month";
export type DateRange = { from: string; to: string };

export const RANGE_PRESETS: { value: RangePreset; label: string }[] = [
  { value: "today", label: "Today" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "month", label: "This month" },
  { value: "90d", label: "90 days" },
  { value: "12m", label: "12 months" },
];

export const BUCKET_LABELS: Record<Bucket, string> = { day: "Day", week: "Week", month: "Month" };

function utc(day: string): number {
  return Date.parse(`${day}T00:00:00Z`);
}

function iso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(day: string, days: number): string {
  return iso(utc(day) + days * DAY_MS);
}

// Days in a range, both ends included.
export function daysIn(range: DateRange): number {
  return Math.round((utc(range.to) - utc(range.from)) / DAY_MS) + 1;
}

//   today  today only
//   7d     today and the 6 days before it (30d, 90d likewise)
//   month  the 1st of this month to today
//   12m    the 1st of the month 11 months ago to today (12 calendar months)
export function presetRange(preset: RangePreset, today: string): DateRange {
  switch (preset) {
    case "today":
      return { from: today, to: today };
    case "7d":
      return { from: addDays(today, -6), to: today };
    case "30d":
      return { from: addDays(today, -29), to: today };
    case "90d":
      return { from: addDays(today, -89), to: today };
    case "month":
      return { from: `${today.slice(0, 8)}01`, to: today };
    case "12m": {
      const [y, m] = today.split("-").map(Number);
      const index = y * 12 + (m - 1) - 11;
      const year = Math.floor(index / 12);
      const month = (index % 12) + 1;
      return { from: `${year}-${String(month).padStart(2, "0")}-01`, to: today };
    }
  }
}

// The periods a range can be shown in, within the database limits
// (admin_delivery_trend: at most 92 days, 104 weeks or 36 months).
export function allowedBuckets(range: DateRange): Bucket[] {
  const days = daysIn(range);
  const buckets: Bucket[] = [];
  if (days <= 92) buckets.push("day");
  if (days >= 14 && days <= 700) buckets.push("week");
  if (days >= 60) buckets.push("month");
  return buckets.length > 0 ? buckets : ["month"];
}

// The default period for a range: days up to a month, then weeks, then months.
export function defaultBucket(range: DateRange): Bucket {
  const days = daysIn(range);
  if (days <= 31) return "day";
  if (days <= 92) return "week";
  return "month";
}

// The chosen period if the range allows it, otherwise the range's default.
export function effectiveBucket(chosen: Bucket | null, range: DateRange): Bucket {
  return chosen && allowedBuckets(range).includes(chosen) ? chosen : defaultBucket(range);
}

function dayMonth(day: string): string {
  const [, m, d] = day.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}

// Axis label for a bucket: "1 Dec", "30 Nov" (week start) or "Dec".
export function bucketLabel(bucketStart: string, bucket: Bucket): string {
  if (bucket === "month") return MONTHS[Number(bucketStart.slice(5, 7)) - 1] ?? bucketStart;
  return dayMonth(bucketStart);
}

// Tooltip title for a bucket: "Tue 1 Dec 2026", "Week of 30 Nov 2026" or "December 2026".
const LONG_MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function bucketTitle(bucketStart: string, bucket: Bucket): string {
  const year = bucketStart.slice(0, 4);
  if (bucket === "month") return `${LONG_MONTHS[Number(bucketStart.slice(5, 7)) - 1]} ${year}`;
  if (bucket === "week") return `Week of ${dayMonth(bucketStart)} ${year}`;
  return `${WEEKDAYS[new Date(utc(bucketStart)).getUTCDay()]} ${dayMonth(bucketStart)} ${year}`;
}

// "1–7 Dec 2026", "28 Nov – 4 Dec 2026", "Today, 9 Dec 2026"; across years
// both years are shown.
export function rangeTitle(range: DateRange, today: string): string {
  const [fy] = range.from.split("-");
  const [ty] = range.to.split("-");
  if (range.from === range.to) return `${range.to === today ? "Today, " : ""}${dayMonth(range.to)} ${ty}`;
  if (fy !== ty) return `${dayMonth(range.from)} ${fy} – ${dayMonth(range.to)} ${ty}`;
  if (range.from.slice(5, 7) === range.to.slice(5, 7)) {
    return `${Number(range.from.slice(8))}–${dayMonth(range.to)} ${ty}`;
  }
  return `${dayMonth(range.from)} – ${dayMonth(range.to)} ${ty}`;
}

// Big numbers on tiles: "940 kg", "1,284 kg", "12.9 t" from 10 tonnes.
export function compactKg(kg: number): string {
  if (!Number.isFinite(kg)) return "–";
  if (kg >= 10000) return `${trimZero((kg / 1000).toFixed(1))} t`;
  if (kg >= 100) return `${groupThousands(Math.round(kg))} kg`;
  return `${trimZero(kg.toFixed(1))} kg`;
}

function trimZero(text: string): string {
  return text.endsWith(".0") ? text.slice(0, -2) : text;
}

function groupThousands(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function countLabel(n: number): string {
  return groupThousands(n);
}

// Median review time: "35 min", "4.5 h", "2.1 days"; "–" when there is none.
export function reviewTimeLabel(hours: number | null): string {
  if (hours === null || !Number.isFinite(hours)) return "–";
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  if (hours < 48) return `${trimZero(hours.toFixed(1))} h`;
  return `${trimZero((hours / 24).toFixed(1))} days`;
}

// "just now", "5 min ago", "3 h ago", "yesterday", "4 Dec".
export function relativeTime(at: Date, now: Date): string {
  const seconds = Math.max(0, Math.round((now.getTime() - at.getTime()) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  const atDay = iso(at.getTime() + NAIROBI_OFFSET_MS);
  const nowDay = iso(now.getTime() + NAIROBI_OFFSET_MS);
  if (atDay === nowDay) return `${hours} h ago`;
  if (atDay === addDays(nowDay, -1)) return "yesterday";
  return dayMonth(atDay);
}

// "09:05" in Nairobi time.
export function nairobiTime(at: Date): string {
  return new Date(at.getTime() + NAIROBI_OFFSET_MS).toISOString().slice(11, 16);
}

// "9 Dec 2026, 14:05" in Nairobi time.
export function nairobiDateTime(at: Date): string {
  const day = iso(at.getTime() + NAIROBI_OFFSET_MS);
  return `${dayMonth(day)} ${day.slice(0, 4)}, ${nairobiTime(at)}`;
}

// Clean axis ticks from 0 to at least max: 0, 50, 100, 150, 200.
export function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const rough = max / count;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((f) => f * magnitude).find((s) => s >= rough) ?? 10 * magnitude;
  const ticks: number[] = [];
  for (let v = 0; v < max + step / 2 && ticks.length <= count + 1; v += step) ticks.push(Number(v.toPrecision(12)));
  if (ticks[ticks.length - 1] < max) ticks.push(Number((ticks[ticks.length - 1] + step).toPrecision(12)));
  return ticks;
}

// Axis tick text: "0", "250", "1,000", "12K".
export function tickLabel(value: number): string {
  if (value >= 10000) return `${trimZero((value / 1000).toFixed(1))}K`;
  return groupThousands(Math.round(value * 100) / 100);
}

// Activity feed wording.
export type ActivityAction = "submitted" | "approved" | "rejected";

export function activitySentence(item: {
  action: ActivityAction;
  siteName: string;
  actorName: string | null;
  collectorName: string | null;
  materialName: string;
  weightKg: number | null;
}): string {
  const kg = item.weightKg !== null ? `${groupThousands(Number(item.weightKg.toFixed(2)))} kg` : null;
  switch (item.action) {
    case "submitted":
      return `${item.collectorName ?? "A collector"} (${item.siteName}) submitted ${
        kg ? `${kg} ${item.materialName} (reported)` : item.materialName
      }`;
    case "approved":
      return `${item.actorName ?? "Staff"} approved ${item.siteName}'s delivery: ${kg ?? "?"} verified`;
    case "rejected":
      return `${item.actorName ?? "Staff"} rejected a delivery from ${item.siteName}`;
  }
}

// Deliveries ---------------------------------------------------------------

export type DeliveryRow = {
  id: string;
  submittedAt: string;
  siteName: string;
  collectorName: string | null;
  reportedMaterial: string;
  reportedWeightKg: number;
  status: "pending" | "approved" | "rejected";
  verifiedWeightKg: number | null;
  verifiedItems: string | null;
  reviewerName: string | null;
  verifiedAt: string | null;
  rejectionReason: string | null;
};

export const STATUS_LABELS: Record<DeliveryRow["status"], string> = {
  pending: "Waiting for review",
  approved: "Approved",
  rejected: "Rejected",
};

// The list pages 50 rows at a time; the Excel download takes up to 5000.
export const PAGE_SIZE = 50;
export const EXPORT_MAX_ROWS = 5000;

// Colour per material, following the material, never its rank: the first
// verifiable materials in the admin-defined order get the chart colours in
// order; any beyond the palette share the "other" colour.
export function materialColors(codesInOrder: string[], palette: readonly string[], other: string): (code: string) => string {
  const map = new Map<string, string>();
  codesInOrder.forEach((code, i) => map.set(code, i < palette.length ? palette[i] : other));
  return (code) => map.get(code) ?? other;
}
