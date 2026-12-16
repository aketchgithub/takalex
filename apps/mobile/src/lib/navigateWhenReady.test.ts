import assert from "node:assert/strict";
import { test } from "node:test";

import { navigateWhenReady, READY_MAX_TRIES, READY_RETRY_MS } from "./navigateWhenReady.ts";

function harness(readyAfter: number, opts: { throwsWhileReady?: number } = {}) {
  let checks = 0;
  let throwsLeft = opts.throwsWhileReady ?? 0;
  const calls = { navigated: 0, gaveUp: [] as unknown[], delays: [] as number[] };
  const queue: Array<() => void> = [];
  const deps = {
    isReady: () => ++checks > readyAfter,
    navigate: () => {
      if (throwsLeft > 0) {
        throwsLeft -= 1;
        throw new Error("The imperative router is unavailable before the first render has finished.");
      }
      calls.navigated += 1;
    },
    schedule: (run: () => void, ms: number) => {
      calls.delays.push(ms);
      queue.push(run);
    },
    onGiveUp: (error: unknown) => calls.gaveUp.push(error),
  };
  const drain = () => {
    while (queue.length > 0) queue.shift()!();
  };
  return { deps, calls, drain };
}

test("navigates at once when the navigator is ready", () => {
  const h = harness(0);
  navigateWhenReady(h.deps);
  assert.equal(h.calls.navigated, 1);
  assert.deepEqual(h.calls.delays, []);
});

test("waits and navigates once the navigator becomes ready", () => {
  const h = harness(3);
  navigateWhenReady(h.deps);
  assert.equal(h.calls.navigated, 0);
  h.drain();
  assert.equal(h.calls.navigated, 1);
  assert.deepEqual(h.calls.delays, [READY_RETRY_MS, READY_RETRY_MS, READY_RETRY_MS]);
  assert.equal(h.calls.gaveUp.length, 0);
});

test("a throw while reported ready is retried, not fatal", () => {
  const h = harness(0, { throwsWhileReady: 2 });
  assert.doesNotThrow(() => navigateWhenReady(h.deps));
  h.drain();
  assert.equal(h.calls.navigated, 1);
  assert.equal(h.calls.gaveUp.length, 0);
});

test("gives up quietly after the last try and reports why", () => {
  const h = harness(Number.POSITIVE_INFINITY);
  assert.doesNotThrow(() => {
    navigateWhenReady(h.deps);
    h.drain();
  });
  assert.equal(h.calls.navigated, 0);
  assert.equal(h.calls.delays.length, READY_MAX_TRIES - 1);
  assert.equal(h.calls.gaveUp.length, 1);
});

test("navigates only once", () => {
  const h = harness(1);
  navigateWhenReady(h.deps);
  h.drain();
  h.drain();
  assert.equal(h.calls.navigated, 1);
});
