import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { PHOTO_SLOTS, sortByPhotoKind, submissionPhotos } from "./photoSlots.ts";

describe("photo slots", () => {
  it("has the whole load first and only it required", () => {
    assert.deepEqual(PHOTO_SLOTS.map((s) => [s.kind, s.required]), [
      ["load", true],
      ["scale", false],
      ["closeup", false],
    ]);
  });
  it("needs the load photo before a delivery can be sent", () => {
    assert.equal(submissionPhotos({ scale: { uri: "s" } }), null);
    assert.equal(submissionPhotos({}), null);
  });
  it("sends the load photo and only the optional photos that were taken", () => {
    assert.deepEqual(submissionPhotos({ load: { uri: "l" } }), { load: { uri: "l" }, extras: [] });
    assert.deepEqual(submissionPhotos({ load: { uri: "l" }, closeup: { uri: "c" }, scale: null }), {
      load: { uri: "l" },
      extras: [{ kind: "closeup", uri: "c" }],
    });
    assert.deepEqual(submissionPhotos({ load: { uri: "l" }, closeup: { uri: "c" }, scale: { uri: "s" } })?.extras, [
      { kind: "scale", uri: "s" },
      { kind: "closeup", uri: "c" },
    ]);
  });
  it("orders photos load, scale, close-up", () => {
    assert.deepEqual(
      sortByPhotoKind([{ kind: "closeup" as const }, { kind: "load" as const }, { kind: "scale" as const }]).map((p) => p.kind),
      ["load", "scale", "closeup"],
    );
  });
});
