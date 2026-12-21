// The group's delivery history from the server (migration 018): for an
// active collector with one site; covers every collector of that site, or
// with onlyMine just the deliveries recorded on this account.

import { z } from "zod";

import {
  periodDates,
  type GroupDelivery,
  type MaterialMonth,
  type MonthCounts,
  type Period,
} from "@/lib/collector/groupHistoryModel";
import { supabase } from "@/lib/supabase";

const numeric = z.union([z.number(), z.string()]).transform((value) => Number(value));
const nullableNumeric = z.union([z.number(), z.string(), z.null()]).transform((value) => (value === null ? null : Number(value)));

const OFFLINE = "Could not load your group's history. Connect to the internet and try again.";

async function call(fn: string, args: Record<string, unknown>): Promise<unknown> {
  let result;
  try {
    result = await supabase.rpc(fn, args);
  } catch {
    throw new Error(OFFLINE);
  }
  if (result.error) {
    console.warn(`[group history] ${fn} failed: HTTP ${result.status} code=${result.error.code || "none"}`);
    if (result.error.code === "42501") {
      throw new Error("Your account is not linked to one group. Ask an administrator to check your site.");
    }
    if (result.error.code === "22023") throw new Error(result.error.message);
    throw new Error(OFFLINE);
  }
  return result.data ?? [];
}

function parsed<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) throw new Error("Your group's history could not be read.");
  return result.data;
}

const monthsSchema = z.array(
  z.object({
    month_start: z.string(),
    submitted_count: numeric,
    approved_count: numeric,
    rejected_count: numeric,
    verified_weight_kg: numeric,
  }),
);

const materialsSchema = z.array(
  z.object({ month_start: z.string(), material_code: z.string(), material_name: z.string(), verified_weight_kg: numeric }),
);

const deliveriesSchema = z.array(
  z.object({
    collection_id: z.string().uuid(),
    submitted_at: z.string(),
    site_name: z.string(),
    recorded_by_me: z.boolean(),
    reported_material: z.string(),
    reported_weight_kg: numeric,
    status: z.enum(["pending", "approved", "rejected"]),
    verified_weight_kg: nullableNumeric,
    verified_items: z.string().nullable(),
    reviewer_name: z.string().nullable(),
    verified_at: z.string().nullable(),
    rejection_reason: z.string().nullable(),
  }),
);

export async function fetchGroupTotals(
  period: Period,
  onlyMine: boolean,
): Promise<{ months: MonthCounts[]; materials: MaterialMonth[] }> {
  const dates = periodDates(period.from, period.to);
  const args = { p_from: dates.from, p_to: dates.to, p_only_mine: onlyMine };
  const [months, materials] = await Promise.all([
    call("my_group_month_counts", args).then((data) => parsed(monthsSchema, data)),
    call("my_group_material_months", args).then((data) => parsed(materialsSchema, data)),
  ]);
  return {
    months: months.map((m) => ({
      month: m.month_start.slice(0, 7),
      submitted: m.submitted_count,
      approved: m.approved_count,
      rejected: m.rejected_count,
      verifiedKg: m.verified_weight_kg,
    })),
    materials: materials.map((m) => ({
      month: m.month_start.slice(0, 7),
      code: m.material_code,
      name: m.material_name,
      verifiedKg: m.verified_weight_kg,
    })),
  };
}

// Up to 5000 deliveries for the statement.
export async function fetchGroupDeliveries(
  period: Period,
  onlyMine: boolean,
): Promise<{ siteName: string | null; deliveries: GroupDelivery[] }> {
  const dates = periodDates(period.from, period.to);
  const rows = parsed(
    deliveriesSchema,
    await call("my_group_deliveries", { p_from: dates.from, p_to: dates.to, p_only_mine: onlyMine, p_limit: 5000 }),
  );
  return {
    siteName: rows[0]?.site_name ?? null,
    deliveries: rows.map((r) => ({
      id: r.collection_id,
      submittedAt: r.submitted_at,
      recordedByMe: r.recorded_by_me,
      reportedMaterial: r.reported_material,
      reportedWeightKg: r.reported_weight_kg,
      status: r.status,
      verifiedWeightKg: r.verified_weight_kg,
      verifiedItems: r.verified_items,
      reviewerName: r.reviewer_name,
      verifiedAt: r.verified_at,
      rejectionReason: r.rejection_reason,
    })),
  };
}
