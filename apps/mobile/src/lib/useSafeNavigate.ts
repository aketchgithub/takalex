import * as Sentry from "@sentry/react-native";
import { useNavigationContainerRef } from "expo-router";
import { useCallback } from "react";

import { navigateWhenReady } from "./navigateWhenReady";

// Wraps a navigation (router.push / router.replace) so that a tap made
// before the navigator is ready waits instead of crashing the app. Use it on
// screens that can be the first one shown after Android recreates the app:
// the welcome screen and each role's home screen.
export function useSafeNavigate() {
  const navigationRef = useNavigationContainerRef();
  return useCallback(
    (navigate: () => void) => {
      navigateWhenReady({
        isReady: () => navigationRef.isReady(),
        navigate,
        schedule: (run, ms) => setTimeout(run, ms),
        onGiveUp: (error) => Sentry.captureException(error, { level: "warning", tags: { area: "navigation" } }),
      });
    },
    [navigationRef],
  );
}
