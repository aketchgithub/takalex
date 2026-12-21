// Downloadable files for the deliveries list (change 6): an Excel workbook
// of every matching delivery, an Excel file for one delivery, and a
// printable page for one delivery (saved as PDF from the browser's print
// window). Pure TypeScript, tested by deliveryExport.test.ts.

import { nairobiDateTime, STATUS_LABELS, type DateRange, type DeliveryRow } from "./dashboardModel.ts";
import { buildXlsx, type Cell, type Sheet } from "../export/xlsx.ts";

const COLUMNS: Sheet["columns"] = [
  { header: "Submitted (Nairobi time)", width: 22, format: "dateTime" },
  { header: "Site", width: 22 },
  { header: "Collector", width: 22 },
  { header: "Reported material", width: 16 },
  { header: "Reported kg", width: 12, format: "decimal" },
  { header: "Status", width: 18 },
  { header: "Verified kg", width: 12, format: "decimal" },
  { header: "Verified materials", width: 32 },
  { header: "Reviewed by", width: 20 },
  { header: "Reviewed (Nairobi time)", width: 22, format: "dateTime" },
  { header: "Rejection reason", width: 30 },
  { header: "Delivery ID", width: 38 },
];

function when(at: string | null): Cell {
  return at ? { dateTime: new Date(at) } : null;
}

function rowCells(r: DeliveryRow): Cell[] {
  return [
    when(r.submittedAt),
    r.siteName,
    r.collectorName,
    r.reportedMaterial,
    r.reportedWeightKg,
    STATUS_LABELS[r.status],
    r.verifiedWeightKg,
    r.verifiedItems,
    r.reviewerName,
    when(r.verifiedAt),
    r.rejectionReason,
    r.id,
  ];
}

// Every delivery as one row, plus a small "About" sheet saying what the
// file holds.
export function deliveriesWorkbook(rows: DeliveryRow[], about: { range: string; filters: string; exportedAt: Date; total: number }): Uint8Array {
  const verified = rows.reduce((sum, r) => sum + (r.verifiedWeightKg ?? 0), 0);
  return buildXlsx([
    { name: "Deliveries", columns: COLUMNS, rows: rows.map(rowCells), table: true },
    {
      name: "About",
      columns: [
        { header: "Takalex deliveries export", width: 28 },
        { header: "", width: 50 },
      ],
      rows: [
        ["Submitted", about.range],
        ["Filters", about.filters],
        ["Deliveries in this file", rows.length],
        ["Matching deliveries", about.total],
        ["Verified kg in this file", Math.round(verified * 100) / 100],
        ["Exported", nairobiDateTime(about.exportedAt)],
        ["Note", "Verified kg comes from the weights confirmed by Chemolex staff. Reported kg is what the collector entered."],
      ],
    },
  ]);
}

// One delivery as label / value pairs.
export function recordFields(r: DeliveryRow): [string, Cell][] {
  return [
    ["Delivery ID", r.id],
    ["Status", STATUS_LABELS[r.status]],
    ["Site", r.siteName],
    ["Collector", r.collectorName ?? "Unknown"],
    ["Submitted (Nairobi time)", nairobiDateTime(new Date(r.submittedAt))],
    ["Reported material", r.reportedMaterial],
    ["Reported kg", r.reportedWeightKg],
    ["Verified kg", r.verifiedWeightKg],
    ["Verified materials", r.verifiedItems],
    ["Reviewed by", r.reviewerName],
    ["Reviewed (Nairobi time)", r.verifiedAt ? nairobiDateTime(new Date(r.verifiedAt)) : null],
    ["Rejection reason", r.rejectionReason],
  ];
}

export function deliveryRecordWorkbook(r: DeliveryRow): Uint8Array {
  return buildXlsx([
    {
      name: "Delivery",
      columns: [
        { header: "Field", width: 26 },
        { header: "Value", width: 48 },
      ],
      rows: recordFields(r).map(([label, value]) => [label, value]),
    },
  ]);
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function display(value: Cell): string {
  if (value === null || value === "") return "–";
  if (typeof value === "number") return value.toFixed(2);
  if (typeof value === "object") return nairobiDateTime(value.dateTime);
  return value;
}

// A one-page delivery record to print or save as PDF.
export function deliveryRecordHtml(r: DeliveryRow, printedAt: Date): string {
  const rows = recordFields(r)
    .map(([label, value]) => `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(display(value))}</td></tr>`)
    .join("");
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(recordFileBase(r))}</title>
<style>
  body { font-family: -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #14231A; margin: 40px; }
  .brand { color: #1F6B45; font-weight: 800; letter-spacing: 3px; font-size: 13px; }
  h1 { font-size: 22px; margin: 6px 0 2px; }
  .sub { color: #5B6658; font-size: 13px; margin-bottom: 24px; }
  table { border-collapse: collapse; width: 100%; font-size: 14px; }
  th, td { text-align: left; padding: 9px 12px; border-bottom: 1px solid #E2E7DC; vertical-align: top; }
  th { width: 34%; color: #5B6658; font-weight: 600; }
  .foot { color: #5B6658; font-size: 12px; margin-top: 24px; }
  @media print { body { margin: 16mm; } }
</style></head>
<body>
  <div class="brand">TAKALEX</div>
  <h1>Delivery record</h1>
  <div class="sub">${escapeHtml(r.siteName)} · ${escapeHtml(STATUS_LABELS[r.status])}</div>
  <table>${rows}</table>
  <p class="foot">Verified kg is the weight confirmed by Chemolex staff; reported kg is what the collector entered. Printed ${escapeHtml(
    nairobiDateTime(printedAt),
  )} (Nairobi time).</p>
</body></html>`;
}

// File names ------------------------------------------------------------

export function listFileName(range: DateRange): string {
  return `takalex-deliveries-${range.from}-to-${range.to}.xlsx`;
}

function recordFileBase(r: DeliveryRow): string {
  const day = new Date(new Date(r.submittedAt).getTime() + 3 * 3600_000).toISOString().slice(0, 10);
  const site = r.siteName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "site";
  return `takalex-delivery-${day}-${site}-${r.id.slice(0, 8)}`;
}

export function recordFileName(r: DeliveryRow): string {
  return `${recordFileBase(r)}.xlsx`;
}
