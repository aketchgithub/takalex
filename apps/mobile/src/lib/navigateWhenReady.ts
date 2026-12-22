// Runs a navigation once the root navigator can take it.
//
// After Android destroys the activity in the background and recreates it,
// the screen can be tapped before expo-router's navigation container is
// ready again. Calling the imperative router then throws "The imperative
// router is unavailable before the first render has finished", and from a
// button press that error is fatal (Sentry, pilot, 9 Dec 2026). This waits
// for the container instead: a too-early tap navigates a moment later, and
// if the container never becomes ready the tap does nothing rather than
// closing the app.

export const READY_RETRY_MS = 100;
export const READY_MAX_TRIES = 30; // about 3 seconds

export type NavigateWhenReadyDeps = {
  isReady: () => boolean;
  navigate: () => void;
  schedule: (run: () => void, ms: number) => unknown;
  onGiveUp?: (error: unknown) => void;
};

export function navigateWhenReady(deps: NavigateWhenReadyDeps, tries: number = READY_MAX_TRIES): void {
  let lastError: unknown = null;
  if (deps.isReady()) {
    try {
      deps.navigate();
      return;
    } catch (error) {
      lastError = error;
    }
  }
  if (tries <= 1) {
    deps.onGiveUp?.(lastError ?? new Error("Navigation was not ready"));
    return;
  }
  deps.schedule(() => navigateWhenReady(deps, tries - 1), READY_RETRY_MS);
}
