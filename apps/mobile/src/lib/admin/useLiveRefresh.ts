// Keeps the admin dashboard up to date (migration 017):
//   * live: Supabase Realtime sends each new collection_events row (a
//     delivery submitted, approved or rejected) that this admin may read;
//     the event is only a signal, and the dashboard reloads its totals
//     about a second later (several events close together reload once);
//   * backup: a reload every minute, in case the live connection drops.
// Returns a version number that changes on every reload, whether live is
// connected, and when the last reload was asked for.

import { useEffect, useRef, useState } from "react";

import { supabase } from "@/lib/supabase";

const DEBOUNCE_MS = 1200;
const BACKUP_MS = 60_000;

export type LiveState = { version: number; live: boolean; updatedAt: Date };

export function useLiveRefresh(): LiveState & { refreshNow: () => void } {
  const [state, setState] = useState<LiveState>(() => ({ version: 0, live: false, updatedAt: new Date() }));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const bump = () => setState((s) => ({ ...s, version: s.version + 1, updatedAt: new Date() }));
    const soon = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(bump, DEBOUNCE_MS);
    };

    const channel = supabase
      .channel(`admin-dashboard-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "collection_events" }, soon)
      .subscribe((status, error) => {
        // Logged so a connection problem shows in the Metro terminal (and
        // Sentry breadcrumbs); the dashboard still refreshes every minute.
        if (status !== "SUBSCRIBED") {
          console.warn(`[dashboard] realtime ${status}${error ? `: ${error.message}` : ""}`);
        }
        setState((s) => ({ ...s, live: status === "SUBSCRIBED" }));
      });

    const backup = setInterval(bump, BACKUP_MS);

    return () => {
      clearInterval(backup);
      if (timer.current) clearTimeout(timer.current);
      void supabase.removeChannel(channel);
    };
  }, []);

  return {
    ...state,
    refreshNow: () => setState((s) => ({ ...s, version: s.version + 1, updatedAt: new Date() })),
  };
}
