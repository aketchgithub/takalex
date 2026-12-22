// The dashboard's welcome banner (UI polish before launch): a greeting by
// Nairobi time of day, the date, and today's verified weight next to
// yesterday's.

import { compactKg } from "./dashboardModel.ts";

const NAIROBI_OFFSET_MS = 3 * 60 * 60 * 1000; // UTC+3, no daylight saving
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

// "Good morning" before noon, "Good afternoon" before 5 pm, then "Good evening".
export function greeting(now: Date): string {
  const hour = new Date(now.getTime() + NAIROBI_OFFSET_MS).getUTCHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

// "Martina" from "Martina Sikawa"; null when there is no name.
export function firstName(fullName: string | null | undefined): string | null {
  const first = (fullName ?? "").trim().split(/\s+/)[0];
  return first ? first : null;
}

// "Tuesday 22 December" from "2026-12-22".
export function longDate(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  const weekday = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  return `${weekday} ${d} ${MONTHS[m - 1]}`;
}

export type Comparison = { direction: "up" | "down" | "same"; text: string };

// Today's verified kg against yesterday's: "Up 40 kg on yesterday (120 kg)".
export function compareWithYesterday(todayKg: number, yesterdayKg: number): Comparison {
  const diff = Math.round((todayKg - yesterdayKg) * 10) / 10;
  if (diff === 0) {
    return { direction: "same", text: yesterdayKg === 0 ? "Nothing verified yesterday either" : `Same as yesterday (${compactKg(yesterdayKg)})` };
  }
  const word = diff > 0 ? "Up" : "Down";
  return {
    direction: diff > 0 ? "up" : "down",
    text: `${word} ${compactKg(Math.abs(diff))} on yesterday (${compactKg(yesterdayKg)})`,
  };
}
