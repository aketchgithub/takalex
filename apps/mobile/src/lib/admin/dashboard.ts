// The admin dashboard and deliveries list functions (migration 017): for
// active administrators only; anyone else is refused with 42501.

import { z } from "zod";

import type { ActivityAction, Bucket, DateRange, DeliveryRow } from "@/lib/admin/dashboardModel";
import { supabase } from "@/lib/supabase";

const numeric = z.union([z.number(), z.string()]).transform((value) => Number(value));
const nullableNumeric = z.union([z.number(), z.string(), z.null()]).transform((value) => (value === null ? null : Number(value)));

export type DashboardFilters = { range: DateRange; siteId: string | null; materialCode: string | null };

export type Summary = {
  verifiedKg: number;
  approved: number;
  rejected: number;
  submitted: number;
  pending: number;
  activeCollectors: number;
  medianReviewHours: number | null;
};
export type TrendPoint = { bucketStart: string; verifiedKg: number; approved: number; rejected: number; submitted: number };
export type SiteTotal = { siteId: string; siteName: string; active: boolean; verifiedKg: number; approved: number; pending: number };
export type MaterialTotal = { code: string; name: string; verifiedKg: number };
export type Activity = {
  id: string;
  occurredAt: string;
  action: ActivityAction;
  siteName: string;
  actorName: string | null;
  collectorName: string | null;
  materialName: string;
  weightKg: number | null;
  weightIsVerified: boolean;
};

const CONNECTION = "Could not load the dashboard. Check your connection and try again.";

async function call(fn: string, args: Record<string, unknown>): Promise<unknown> {
  let result;
  try {
    result = await supabase.rpc(fn, args);
  } catch {
    throw new Error(CONNECTION);
  }
  if (result.error) {
    console.warn(`[dashboard] ${fn} failed: HTTP ${result.status} code=${result.error.code || "none"}`);
    if (result.error.code === "42501") throw new Error("Only active administrators can see the dashboard.");
    if (result.error.code === "22023") throw new Error(result.error.message);
    throw new Error(CONNECTION);
  }
  return result.data ?? [];
}

function parsed<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) throw new Error("The dashboard data could not be read.");
  return result.data;
}

const summarySchema = z.array(
  z.object({
    verified_weight_kg: numeric,
    approved_count: numeric,
    rejected_count: numeric,
    submitted_count: numeric,
    pending_count: numeric,
    active_collectors: numeric,
    median_review_hours: nullableNumeric,
  }),
);

export async function fetchSummary(f: DashboardFilters): Promise<Summary> {
  const rows = parsed(
    summarySchema,
    await call("admin_dashboard_summary", {
      p_from: f.range.from,
      p_to: f.range.to,
      p_site_id: f.siteId,
      p_material_code: f.materialCode,
    }),
  );
  const r = rows[0];
  if (!r) throw new Error("The dashboard data could not be read.");
  return {
    verifiedKg: r.verified_weight_kg,
    approved: r.approved_count,
    rejected: r.rejected_count,
    submitted: r.submitted_count,
    pending: r.pending_count,
    activeCollectors: r.active_collectors,
    medianReviewHours: r.median_review_hours,
  };
}

const trendSchema = z.array(
  z.object({
    bucket_start: z.string(),
    verified_weight_kg: numeric,
    approved_count: numeric,
    rejected_count: numeric,
    submitted_count: numeric,
  }),
);

export async function fetchTrend(f: DashboardFilters, bucket: Bucket): Promise<TrendPoint[]> {
  const rows = parsed(
    trendSchema,
    await call("admin_delivery_trend", {
      p_from: f.range.from,
      p_to: f.range.to,
      p_bucket: bucket,
      p_site_id: f.siteId,
      p_material_code: f.materialCode,
    }),
  );
  return rows.map((r) => ({
    bucketStart: r.bucket_start.slice(0, 10),
    verifiedKg: r.verified_weight_kg,
    approved: r.approved_count,
    rejected: r.rejected_count,
    submitted: r.submitted_count,
  }));
}

const siteSchema = z.array(
  z.object({
    site_id: z.string().uuid(),
    site_name: z.string(),
    site_active: z.boolean(),
    verified_weight_kg: numeric,
    approved_count: numeric,
    pending_count: numeric,
  }),
);

export async function fetchSiteTotals(f: DashboardFilters): Promise<SiteTotal[]> {
  const rows = parsed(
    siteSchema,
    await call("admin_site_totals", { p_from: f.range.from, p_to: f.range.to, p_material_code: f.materialCode }),
  );
  return rows.map((r) => ({
    siteId: r.site_id,
    siteName: r.site_name,
    active: r.site_active,
    verifiedKg: r.verified_weight_kg,
    approved: r.approved_count,
    pending: r.pending_count,
  }));
}

const materialSchema = z.array(
  z.object({ material_code: z.string(), display_name: z.string(), verified_weight_kg: numeric }),
);

export async function fetchMaterialTotals(f: DashboardFilters): Promise<MaterialTotal[]> {
  const rows = parsed(
    materialSchema,
    await call("admin_material_totals", { p_from: f.range.from, p_to: f.range.to, p_site_id: f.siteId }),
  );
  return rows.map((r) => ({ code: r.material_code, name: r.display_name, verifiedKg: r.verified_weight_kg }));
}

const activitySchema = z.array(
  z.object({
    event_id: z.string().uuid(),
    occurred_at: z.string(),
    action: z.enum(["submitted", "approved", "rejected"]),
    site_name: z.string(),
    actor_name: z.string().nullable(),
    collector_name: z.string().nullable(),
    material_name: z.string(),
    weight_kg: nullableNumeric,
    weight_is_verified: z.boolean(),
  }),
);

export async function fetchActivity(siteId: string | null, limit = 12): Promise<Activity[]> {
  const rows = parsed(activitySchema, await call("admin_recent_activity", { p_limit: limit, p_site_id: siteId }));
  return rows.map((r) => ({
    id: r.event_id,
    occurredAt: r.occurred_at,
    action: r.action,
    siteName: r.site_name,
    actorName: r.actor_name,
    collectorName: r.collector_name,
    materialName: r.material_name,
    weightKg: r.weight_kg,
    weightIsVerified: r.weight_is_verified,
  }));
}

const deliverySchema = z.array(
  z.object({
    collection_id: z.string().uuid(),
    submitted_at: z.string(),
    site_name: z.string(),
    collector_name: z.string().nullable(),
    reported_material: z.string(),
    reported_weight_kg: numeric,
    status: z.enum(["pending", "approved", "rejected"]),
    verified_weight_kg: nullableNumeric,
    verified_items: z.string().nullable(),
    reviewer_name: z.string().nullable(),
    verified_at: z.string().nullable(),
    rejection_reason: z.string().nullable(),
    total_count: numeric,
  }),
);

export type DeliveryStatusFilter = "pending" | "approved" | "rejected" | null;

export async function fetchDeliveries(
  f: DashboardFilters,
  status: DeliveryStatusFilter,
  limit: number,
  offset: number,
): Promise<{ rows: DeliveryRow[]; total: number }> {
  const rows = parsed(
    deliverySchema,
    await call("admin_list_deliveries", {
      p_from: f.range.from,
      p_to: f.range.to,
      p_site_id: f.siteId,
      p_material_code: f.materialCode,
      p_status: status,
      p_limit: limit,
      p_offset: offset,
    }),
  );
  return {
    total: rows[0]?.total_count ?? 0,
    rows: rows.map((r) => ({
      id: r.collection_id,
      submittedAt: r.submitted_at,
      siteName: r.site_name,
      collectorName: r.collector_name,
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
