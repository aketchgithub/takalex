import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { compareWithYesterday, firstName, greeting, longDate } from "./welcomeModel.ts";

describe("welcome banner", () => {
  it("greets by Nairobi time of day", () => {
    assert.equal(greeting(new Date("2026-12-22T05:59:00Z")), "Good morning"); // 08:59
    assert.equal(greeting(new Date("2026-12-22T09:00:00Z")), "Good afternoon"); // 12:00
    assert.equal(greeting(new Date("2026-12-22T13:59:00Z")), "Good afternoon"); // 16:59
    assert.equal(greeting(new Date("2026-12-22T14:00:00Z")), "Good evening"); // 17:00
    assert.equal(greeting(new Date("2026-12-22T21:30:00Z")), "Good morning"); // 00:30 next day
  });

  it("uses the first name only", () => {
    assert.equal(firstName("Martina Sikawa"), "Martina");
    assert.equal(firstName("  Evans  "), "Evans");
    assert.equal(firstName(""), null);
    assert.equal(firstName(null), null);
  });

  it("writes the date out in full", () => {
    assert.equal(longDate("2026-12-22"), "Tuesday 22 December");
    assert.equal(longDate("2027-01-01"), "Friday 1 January");
  });

  it("compares today with yesterday", () => {
    assert.deepEqual(compareWithYesterday(160, 120), { direction: "up", text: "Up 40 kg on yesterday (120 kg)" });
    assert.deepEqual(compareWithYesterday(20.5, 30), { direction: "down", text: "Down 9.5 kg on yesterday (30 kg)" });
    assert.deepEqual(compareWithYesterday(0, 0), { direction: "same", text: "Nothing verified yesterday either" });
    assert.deepEqual(compareWithYesterday(50, 50), { direction: "same", text: "Same as yesterday (50 kg)" });
  });
});
