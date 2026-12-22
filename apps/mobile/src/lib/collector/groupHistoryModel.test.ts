import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  addMonths,
  clampPeriod,
  monthCount,
  monthLabel,
  monthLongLabel,
  monthOf,
  periodDates,
  periodLabel,
  presetPeriod,
  statementFileName,
  statementWorkbook,
  summarise,
  type GroupDelivery,
  type MaterialMonth,
  type MonthCounts,
} from "./groupHistoryModel.ts";

describe("months", () => {
  it("steps and counts months across years", () => {
    assert.equal(monthOf("2026-12-21"), "2026-12");
    assert.equal(addMonths("2026-12", 1), "2027-01");
    assert.equal(addMonths("2026-01", -1), "2025-12");
    assert.equal(addMonths("2026-03", -14), "2025-01");
    assert.equal(monthCount("2025-11", "2026-01"), 3);
  });
  it("labels months and periods", () => {
    assert.equal(monthLabel("2026-10"), "Oct 2026");
    assert.equal(monthLongLabel("2026-10"), "October 2026");
    assert.equal(periodLabel("2026-10", "2026-10"), "October 2026");
    assert.equal(periodLabel("2026-10", "2026-12"), "Oct – Dec 2026");
    assert.equal(periodLabel("2025-11", "2026-01"), "Nov 2025 – Jan 2026");
  });
  it("asks for whole months, including leap Februaries", () => {
    assert.deepEqual(periodDates("2026-10", "2026-12"), { from: "2026-10-01", to: "2026-12-31" });
    assert.deepEqual(periodDates("2028-02", "2028-02"), { from: "2028-02-01", to: "2028-02-29" });
    assert.deepEqual(periodDates("2026-02", "2026-02"), { from: "2026-02-01", to: "2026-02-28" });
  });
  it("works out presets from the current month", () => {
    assert.deepEqual(presetPeriod("thisMonth", "2026-12"), { from: "2026-12", to: "2026-12" });
    assert.deepEqual(presetPeriod("last3", "2026-12"), { from: "2026-10", to: "2026-12" });
    assert.deepEqual(presetPeriod("thisYear", "2026-12"), { from: "2026-01", to: "2026-12" });
    assert.deepEqual(presetPeriod("last12", "2026-02"), { from: "2025-03", to: "2026-02" });
  });
  it("keeps a period valid when one end moves", () => {
    // never in the future
    assert.deepEqual(clampPeriod({ from: "2026-10", to: "2027-01" }, "2026-12", "to"), { from: "2026-10", to: "2026-12" });
    // moving `from` past `to` pulls `to` along, and the reverse
    assert.deepEqual(clampPeriod({ from: "2026-11", to: "2026-10" }, "2026-12", "from"), { from: "2026-11", to: "2026-11" });
    assert.deepEqual(clampPeriod({ from: "2026-11", to: "2026-10" }, "2026-12", "to"), { from: "2026-10", to: "2026-10" });
    // at most 36 months
    assert.deepEqual(clampPeriod({ from: "2023-01", to: "2026-12" }, "2026-12", "from"), { from: "2023-01", to: "2025-12" });
    assert.deepEqual(clampPeriod({ from: "2023-01", to: "2026-12" }, "2026-12", "to"), { from: "2024-01", to: "2026-12" });
  });
});

const months: MonthCounts[] = [
  { month: "2026-10", submitted: 2, approved: 1, rejected: 0, verifiedKg: 5.25 },
  { month: "2026-11", submitted: 1, approved: 1, rejected: 1, verifiedKg: 4 },
  { month: "2026-12", submitted: 1, approved: 0, rejected: 0, verifiedKg: 0 },
];
const materials: MaterialMonth[] = [
  { month: "2026-10", code: "PET", name: "PET", verifiedKg: 3.25 },
  { month: "2026-10", code: "HDPE", name: "HDPE", verifiedKg: 2 },
  { month: "2026-11", code: "PP", name: "PP", verifiedKg: 4 },
];

describe("summary", () => {
  it("adds up totals, shares and the month-by-material grid", () => {
    const s = summarise(months, materials);
    assert.equal(s.verifiedKg, 9.25);
    assert.equal(s.submitted, 4);
    assert.equal(s.approved, 2);
    assert.equal(s.rejected, 1);
    assert.deepEqual(
      s.byMaterial.map((m) => `${m.name}:${m.verifiedKg}:${m.share}`),
      ["PP:4:43.2", "PET:3.25:35.1", "HDPE:2:21.6"],
    );
    assert.deepEqual(s.grid.find((g) => g.code === "PET")?.perMonth, [3.25, 0, 0]);
    assert.deepEqual(s.grid.find((g) => g.code === "PP")?.perMonth, [0, 4, 0]);
  });
  it("handles an empty period", () => {
    const s = summarise([{ month: "2026-12", submitted: 0, approved: 0, rejected: 0, verifiedKg: 0 }], []);
    assert.equal(s.verifiedKg, 0);
    assert.deepEqual(s.byMaterial, []);
  });
});

describe("statement", () => {
  const deliveries: GroupDelivery[] = [
    {
      id: "a1",
      submittedAt: "2026-10-05T06:00:00Z",
      recordedByMe: true,
      reportedMaterial: "PET",
      reportedWeightKg: 10,
      status: "approved",
      verifiedWeightKg: 5.25,
      verifiedItems: "HDPE 2.00 kg, PET 3.25 kg",
      reviewerName: "Evans",
      verifiedAt: "2026-10-06T06:00:00Z",
      rejectionReason: null,
    },
  ];
  it("builds a workbook with the four sheets", () => {
    const bytes = statementWorkbook({
      siteName: "Youthprinua",
      onlyMine: true,
      period: { from: "2026-10", to: "2026-12" },
      summary: summarise(months, materials),
      deliveries,
      exportedAt: "21 Dec 2026, 18:30",
    });
    const text = Buffer.from(bytes).toString("latin1");
    for (const name of ["About", "By material", "By month", "Deliveries"]) assert.ok(text.includes(`<sheet name="${name}"`), name);
    assert.ok(text.includes("Oct 2026 (kg)"));
    assert.ok(text.includes("Only deliveries recorded on my account"));
    if (process.env.XLSX_OUT) writeFileSync(`${process.env.XLSX_OUT}/statement.xlsx`, bytes);
  });
  it("names the file after the group and months", () => {
    assert.equal(statementFileName("Domestic Workers & Waste pickers", { from: "2026-10", to: "2026-12" }),
      "takalex-domestic-workers-waste-pickers-2026-10-to-2026-12.xlsx");
    assert.equal(statementFileName("Youthprinua", { from: "2026-12", to: "2026-12" }), "takalex-youthprinua-2026-12.xlsx");
    assert.equal(statementFileName("Youthprinua", { from: "2026-12", to: "2026-12" }, true), "takalex-youthprinua-mine-2026-12.xlsx");
  });
});
