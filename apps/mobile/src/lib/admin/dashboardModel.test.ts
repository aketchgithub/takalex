import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  activitySentence,
  addDays,
  allowedBuckets,
  bucketLabel,
  bucketTitle,
  compactKg,
  daysIn,
  defaultBucket,
  effectiveBucket,
  materialColors,
  nairobiDateTime,
  nairobiTime,
  niceTicks,
  presetRange,
  rangeTitle,
  relativeTime,
  reviewTimeLabel,
  tickLabel,
} from "./dashboardModel.ts";

describe("ranges", () => {
  it("works out each preset from today", () => {
    assert.deepEqual(presetRange("today", "2026-12-09"), { from: "2026-12-09", to: "2026-12-09" });
    assert.deepEqual(presetRange("7d", "2026-12-09"), { from: "2026-12-03", to: "2026-12-09" });
    assert.deepEqual(presetRange("30d", "2026-12-09"), { from: "2026-11-10", to: "2026-12-09" });
    assert.deepEqual(presetRange("90d", "2026-12-09"), { from: "2026-09-11", to: "2026-12-09" });
    assert.deepEqual(presetRange("month", "2026-12-09"), { from: "2026-12-01", to: "2026-12-09" });
    assert.deepEqual(presetRange("12m", "2026-12-09"), { from: "2026-01-01", to: "2026-12-09" });
    assert.deepEqual(presetRange("12m", "2027-02-15"), { from: "2026-03-01", to: "2027-02-15" });
  });
  it("counts days and crosses months and leap days", () => {
    assert.equal(daysIn({ from: "2026-12-01", to: "2026-12-09" }), 9);
    assert.equal(addDays("2028-02-28", 1), "2028-02-29");
    assert.equal(addDays("2026-03-01", -1), "2026-02-28");
  });
  it("titles a range", () => {
    assert.equal(rangeTitle({ from: "2026-12-09", to: "2026-12-09" }, "2026-12-09"), "Today, 9 Dec 2026");
    assert.equal(rangeTitle({ from: "2026-12-08", to: "2026-12-08" }, "2026-12-09"), "8 Dec 2026");
    assert.equal(rangeTitle({ from: "2026-12-01", to: "2026-12-09" }, "2026-12-09"), "1–9 Dec 2026");
    assert.equal(rangeTitle({ from: "2026-11-10", to: "2026-12-09" }, "2026-12-09"), "10 Nov – 9 Dec 2026");
    assert.equal(rangeTitle({ from: "2025-12-20", to: "2026-01-05" }, "2026-01-05"), "20 Dec 2025 – 5 Jan 2026");
  });
});

describe("periods", () => {
  it("offers only the periods the database accepts", () => {
    assert.deepEqual(allowedBuckets({ from: "2026-12-09", to: "2026-12-09" }), ["day"]);
    assert.deepEqual(allowedBuckets(presetRange("30d", "2026-12-09")), ["day", "week"]);
    assert.deepEqual(allowedBuckets(presetRange("90d", "2026-12-09")), ["day", "week", "month"]);
    assert.deepEqual(allowedBuckets(presetRange("12m", "2026-12-09")), ["week", "month"]);
  });
  it("picks a sensible default and falls back when the choice is not allowed", () => {
    assert.equal(defaultBucket(presetRange("7d", "2026-12-09")), "day");
    assert.equal(defaultBucket(presetRange("90d", "2026-12-09")), "week");
    assert.equal(defaultBucket(presetRange("12m", "2026-12-09")), "month");
    assert.equal(effectiveBucket("month", presetRange("7d", "2026-12-09")), "day");
    assert.equal(effectiveBucket("week", presetRange("30d", "2026-12-09")), "week");
    assert.equal(effectiveBucket(null, presetRange("30d", "2026-12-09")), "day");
  });
  it("labels buckets", () => {
    assert.equal(bucketLabel("2026-12-01", "day"), "1 Dec");
    assert.equal(bucketLabel("2026-11-30", "week"), "30 Nov");
    assert.equal(bucketLabel("2026-12-01", "month"), "Dec");
    assert.equal(bucketTitle("2026-12-01", "day"), "Tue 1 Dec 2026");
    assert.equal(bucketTitle("2026-11-30", "week"), "Week of 30 Nov 2026");
    assert.equal(bucketTitle("2026-12-01", "month"), "December 2026");
  });
});

describe("numbers and times", () => {
  it("formats kg compactly", () => {
    assert.equal(compactKg(0), "0 kg");
    assert.equal(compactKg(9.25), "9.3 kg");
    assert.equal(compactKg(404), "404 kg");
    assert.equal(compactKg(1284.4), "1,284 kg");
    assert.equal(compactKg(12900), "12.9 t");
    assert.equal(compactKg(20000), "20 t");
  });
  it("formats review time", () => {
    assert.equal(reviewTimeLabel(null), "–");
    assert.equal(reviewTimeLabel(0.25), "15 min");
    assert.equal(reviewTimeLabel(0), "1 min");
    assert.equal(reviewTimeLabel(4), "4 h");
    assert.equal(reviewTimeLabel(4.5), "4.5 h");
    assert.equal(reviewTimeLabel(50.4), "2.1 days");
  });
  it("says how long ago, in Nairobi days", () => {
    const now = new Date("2026-12-09T12:00:00Z"); // 15:00 EAT
    assert.equal(relativeTime(new Date("2026-12-09T11:59:30Z"), now), "just now");
    assert.equal(relativeTime(new Date("2026-12-09T11:55:00Z"), now), "5 min ago");
    assert.equal(relativeTime(new Date("2026-12-09T08:00:00Z"), now), "4 h ago");
    assert.equal(relativeTime(new Date("2026-12-08T20:00:00Z"), now), "yesterday"); // 23:00 EAT on the 8th
    assert.equal(relativeTime(new Date("2026-12-08T21:30:00Z"), now), "14 h ago"); // 00:30 EAT on the 9th
    assert.equal(relativeTime(new Date("2026-12-04T09:00:00Z"), now), "4 Dec");
  });
  it("shows Nairobi clock times", () => {
    assert.equal(nairobiTime(new Date("2026-12-09T06:05:00Z")), "09:05");
    assert.equal(nairobiDateTime(new Date("2026-12-09T22:30:00Z")), "10 Dec 2026, 01:30");
  });
  it("makes clean axis ticks that reach the maximum", () => {
    assert.deepEqual(niceTicks(0), [0, 1]);
    assert.deepEqual(niceTicks(9.25), [0, 2.5, 5, 7.5, 10]);
    assert.deepEqual(niceTicks(404), [0, 200, 400, 600]);
    assert.deepEqual(niceTicks(1000), [0, 250, 500, 750, 1000]);
    const ticks = niceTicks(37);
    assert.ok(ticks[ticks.length - 1] >= 37);
    assert.equal(tickLabel(1000), "1,000");
    assert.equal(tickLabel(12000), "12K");
    assert.equal(tickLabel(2.5), "2.5");
  });
});

describe("activity", () => {
  const base = { siteName: "Youthprinua", actorName: "Evans", collectorName: "Washington", materialName: "PET" };
  it("describes each action, saying which weight it is", () => {
    assert.equal(
      activitySentence({ ...base, action: "submitted", weightKg: 120 }),
      "Washington (Youthprinua) submitted 120 kg PET (reported)",
    );
    assert.equal(activitySentence({ ...base, action: "approved", weightKg: 404.5 }), "Evans approved Youthprinua's delivery: 404.5 kg verified");
    assert.equal(activitySentence({ ...base, action: "rejected", weightKg: null }), "Evans rejected a delivery from Youthprinua");
    assert.equal(
      activitySentence({ ...base, collectorName: null, action: "submitted", weightKg: null }),
      "A collector (Youthprinua) submitted PET",
    );
  });
});

describe("material colours", () => {
  it("follow the material, not its rank, and fold extras into other", () => {
    const colorFor = materialColors(["PET", "PP", "HDPE"], ["#1", "#2"], "#o");
    assert.equal(colorFor("PET"), "#1");
    assert.equal(colorFor("PP"), "#2");
    assert.equal(colorFor("HDPE"), "#o");
    assert.equal(colorFor("UNKNOWN"), "#o");
  });
});
