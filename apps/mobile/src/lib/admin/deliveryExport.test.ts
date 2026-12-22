import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { describe, it } from "node:test";

import type { DeliveryRow } from "./dashboardModel.ts";
import {
  deliveriesWorkbook,
  deliveryRecordHtml,
  deliveryRecordWorkbook,
  listFileName,
  recordFileName,
} from "./deliveryExport.ts";
import { columnName, crc32, excelDateTime, sheetName, utf8, zipStore } from "../export/xlsx.ts";

const approved: DeliveryRow = {
  id: "0f1e2d3c-4b5a-6978-8899-aabbccddeeff",
  submittedAt: "2026-12-01T05:00:00Z",
  siteName: "Youthprinua & Co <Kibera>",
  collectorName: "Washington",
  reportedMaterial: "PET",
  reportedWeightKg: 410,
  status: "approved",
  verifiedWeightKg: 404,
  verifiedItems: "HDPE 4.00 kg, PET 400.00 kg",
  reviewerName: "Evans",
  verifiedAt: "2026-12-01T21:30:00Z",
  rejectionReason: null,
};

function text(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("latin1");
}

describe("xlsx pieces", () => {
  it("names columns", () => {
    assert.deepEqual([0, 25, 26, 27, 51, 52, 701, 702].map(columnName), ["A", "Z", "AA", "AB", "AZ", "BA", "ZZ", "AAA"]);
  });
  it("computes CRC-32 and UTF-8 like the standard", () => {
    assert.equal(crc32(utf8("The quick brown fox jumps over the lazy dog")), 0x414fa339);
    assert.deepEqual([...utf8("é€😀")], [0xc3, 0xa9, 0xe2, 0x82, 0xac, 0xf0, 0x9f, 0x98, 0x80]);
  });
  it("converts instants to Excel dates in Nairobi time", () => {
    assert.equal(excelDateTime(new Date("2026-12-01T21:00:00Z")), 46358); // 2 Dec 2026 00:00 EAT
  });
  it("cleans sheet names", () => {
    assert.equal(sheetName("A/B:C?"), "A B C ");
    assert.equal(sheetName("x".repeat(40)).length, 31);
  });
  it("writes a readable zip", () => {
    const zip = zipStore([{ name: "a.txt", data: utf8("hello") }]);
    assert.equal(text(zip.slice(0, 4)), "PK\u0003\u0004");
    assert.ok(text(zip).includes("hello"));
  });
});

describe("delivery files", () => {
  it("builds the list workbook with escaped text, numbers and both sheets", () => {
    const bytes = deliveriesWorkbook([approved], {
      range: "1–9 Dec 2026",
      filters: "All sites · all materials",
      exportedAt: new Date("2026-12-09T12:00:00Z"),
      total: 1,
    });
    const body = text(bytes);
    assert.ok(body.includes("Youthprinua &amp; Co &lt;Kibera&gt;"));
    assert.ok(body.includes("<v>404</v>"));
    assert.ok(body.includes('<sheet name="Deliveries"'));
    assert.ok(body.includes('<sheet name="About"'));
    assert.ok(body.includes('<autoFilter ref="A1:L2"/>'));
    if (process.env.XLSX_OUT) writeFileSync(`${process.env.XLSX_OUT}/list.xlsx`, bytes);
  });
  it("builds one delivery's workbook", () => {
    const bytes = deliveryRecordWorkbook(approved);
    assert.ok(text(bytes).includes("Delivery ID"));
    if (process.env.XLSX_OUT) writeFileSync(`${process.env.XLSX_OUT}/record.xlsx`, bytes);
  });
  it("builds a printable record with every field escaped", () => {
    const html = deliveryRecordHtml(approved, new Date("2026-12-09T12:00:00Z"));
    assert.ok(html.includes("Youthprinua &amp; Co &lt;Kibera&gt;"));
    assert.ok(!html.includes("<Kibera>"));
    assert.ok(html.includes("<th>Verified kg</th><td>404.00</td>"));
    assert.ok(html.includes("<th>Rejection reason</th><td>–</td>"));
    assert.ok(html.includes("1 Dec 2026, 08:00"));
    assert.ok(html.includes("Printed 9 Dec 2026, 15:00"));
  });
  it("names the files", () => {
    assert.equal(listFileName({ from: "2026-12-01", to: "2026-12-09" }), "takalex-deliveries-2026-12-01-to-2026-12-09.xlsx");
    assert.equal(recordFileName(approved), "takalex-delivery-2026-12-01-youthprinua-co-kibera-0f1e2d3c.xlsx");
  });
});
