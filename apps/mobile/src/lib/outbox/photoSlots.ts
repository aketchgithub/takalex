// The three delivery photos on the Record screen (change 5, migration 019):
// the whole load is required; the scale reading and a close-up are
// optional. Pure TypeScript, tested by photoSlots.test.ts.

import type { ExtraPhotoKind, PhotoKind } from "./types.ts";

export type PhotoSlot = {
  kind: PhotoKind;
  title: string;
  // Under the title, and at the top of the camera.
  hint: string;
  cameraTitle: string;
  required: boolean;
};

export const PHOTO_SLOTS: PhotoSlot[] = [
  {
    kind: "load",
    title: "Whole load",
    hint: "Required. Show the whole delivery on or next to the scale.",
    cameraTitle: "Photograph the whole load",
    required: true,
  },
  {
    kind: "scale",
    title: "Scale reading",
    hint: "Optional. A close photo of the weight on the scale.",
    cameraTitle: "Photograph the scale reading",
    required: false,
  },
  {
    kind: "closeup",
    title: "Close-up of the material",
    hint: "Optional. Shows the material is sorted and clean.",
    cameraTitle: "Close-up of the material",
    required: false,
  },
];

// Labels on the review screen, in this order.
export const PHOTO_KIND_LABELS: Record<PhotoKind, string> = {
  load: "Whole load",
  scale: "Scale reading",
  closeup: "Close-up",
};

export function sortByPhotoKind<T extends { kind: PhotoKind }>(photos: T[]): T[] {
  const order: PhotoKind[] = ["load", "scale", "closeup"];
  return [...photos].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}

// What saveSubmission needs from the chosen photos, or null while the
// required one is missing.
export function submissionPhotos<P extends { uri: string }>(
  photos: Partial<Record<PhotoKind, P | null>>,
): { load: P; extras: { kind: ExtraPhotoKind; uri: string }[] } | null {
  const load = photos.load;
  if (!load) return null;
  const extras: { kind: ExtraPhotoKind; uri: string }[] = [];
  for (const kind of ["scale", "closeup"] as const) {
    const photo = photos[kind];
    if (photo) extras.push({ kind, uri: photo.uri });
  }
  return { load, extras };
}
