// One filter bar for the dashboard and the deliveries list: date range,
// site and material. Sites and materials are loaded once; "all" means no
// filter.

import { StyleSheet, Text, View } from "react-native";

import { FilterChips } from "@/components/FilterChips";
import { listAllMaterials } from "@/lib/admin/materials";
import { sortMaterials, type AdminMaterial } from "@/lib/admin/materialModel";
import { RANGE_PRESETS, type RangePreset } from "@/lib/admin/dashboardModel";
import { getActiveSites, type SiteOption } from "@/lib/sites";
import { useQuery } from "@/lib/useQuery";
import { type, type Palette } from "@/theme/tokens";
import { useFontSize } from "@/theme/useFontSize";
import { useThemedStyles } from "@/theme/useTheme";

export const ALL = "all";

export type FilterValues = { preset: RangePreset; site: string; material: string };

// Sites and materials for the chips (and the material colours).
export function useFilterOptions(): { sites: SiteOption[]; materials: AdminMaterial[] } {
  const sites = useQuery(getActiveSites, "sites");
  const materials = useQuery(listAllMaterials, "materials");
  return { sites: sites.data ?? [], materials: sortMaterials(materials.data ?? []) };
}

export function DashboardFilters({
  value,
  onChange,
  sites,
  materials,
}: {
  value: FilterValues;
  onChange: (next: FilterValues) => void;
  sites: SiteOption[];
  materials: AdminMaterial[];
}) {
  const styles = useThemedStyles(makeStyles);
  const fs = useFontSize();
  const siteOptions = [{ value: ALL, label: "All sites" }, ...sites.map((s) => ({ value: s.id, label: s.name }))];
  const materialOptions = [
    { value: ALL, label: "All materials" },
    ...materials
      .filter((m) => m.isActive && (m.isReportable || m.isVerifiable))
      .map((m) => ({ value: m.code, label: m.displayName })),
  ];
  return (
    <View style={styles.bar}>
      <View style={styles.group}>
        <Text style={[styles.label, { fontSize: fs(type.label) }]}>Period</Text>
        <FilterChips onChange={(preset) => onChange({ ...value, preset })} options={RANGE_PRESETS} scrollable value={value.preset} />
      </View>
      <View style={styles.group}>
        <Text style={[styles.label, { fontSize: fs(type.label) }]}>Site</Text>
        <FilterChips onChange={(site) => onChange({ ...value, site })} options={siteOptions} scrollable value={value.site} />
      </View>
      <View style={styles.group}>
        <Text style={[styles.label, { fontSize: fs(type.label) }]}>Material</Text>
        <FilterChips onChange={(material) => onChange({ ...value, material })} options={materialOptions} scrollable value={value.material} />
      </View>
    </View>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    bar: { gap: 10 },
    group: { gap: 6 },
    label: { color: c.muted, fontWeight: "600" },
  });
