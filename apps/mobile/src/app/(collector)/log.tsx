import { useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Image, Linking, Pressable, StyleSheet, Text, View } from "react-native";

import { EvidenceCamera, type CapturedPhoto } from "@/components/EvidenceCamera";
import Feather from "@/components/Feather";
import { Field, InlineLink, Message, PrimaryButton, Screen, type ScreenScrollView, SecondaryButton, uiStylesOf } from "@/components/Ui";
import { loadCollectorContext, type CollectorContext } from "@/lib/collectorContext";
import { getOutboxRow, saveSubmission } from "@/lib/outbox";
import { deleteTemporaryPhoto } from "@/lib/outbox/photo";
import { PHOTO_SLOTS, submissionPhotos, type PhotoSlot } from "@/lib/outbox/photoSlots";
import type { PhotoKind } from "@/lib/outbox/types";
import { formatDateTime, noticeAutoDismissMs, submitOutcome, type Notice } from "@/lib/outbox/presentation";
import { normalizeReportedWeight } from "@/lib/outbox/validation";
import { locationMessage, useDeliveryLocation } from "@/lib/useDeliveryLocation";
import { useAuthStore } from "@/stores/authStore";
import { radius, type, type Palette } from "@/theme/tokens";
import { useFontSize } from "@/theme/useFontSize";
import { useColors, useThemedStyles } from "@/theme/useTheme";

const WEIGHT_ERROR = "Enter a weight above 0 kg with at most two decimals, for example 12.5.";

export default function NewDeliveryScreen() {
  const c = useColors();
  const styles = useThemedStyles(makeStyles);
  const router = useRouter();
  const profile = useAuthStore((state) => state.profile);

  const [context, setContext] = useState<CollectorContext | null>(null);
  const [contextError, setContextError] = useState<string | null>(null);
  const [contextVersion, setContextVersion] = useState(0);

  const [selectedCode, setMaterialCode] = useState<string | null>(null);
  const [weight, setWeight] = useState("");
  const [weightError, setWeightError] = useState<string | undefined>();
  // The whole load (required), the scale reading and a close-up (optional).
  const [photos, setPhotos] = useState<Partial<Record<PhotoKind, CapturedPhoto>>>({});
  const [cameraFor, setCameraFor] = useState<PhotoKind | null>(null);
  const chosen = submissionPhotos<CapturedPhoto>(photos);

  const [phase, setPhase] = useState<"idle" | "locating" | "saving">("idle");
  const [notice, setNotice] = useState<Notice | null>(null);
  const submitting = useRef(false);
  const latestSubmission = useRef(0);
  // The submission whose result card the collector has already moved on from.
  const dismissedSubmission = useRef(0);

  const location = useDeliveryLocation();
  const fs = useFontSize();

  // A success notice ("Uploaded…") disappears by itself; errors and
  // "waiting to upload" stay (lib/outbox/presentation.ts).
  useEffect(() => {
    const ms = noticeAutoDismissMs(notice);
    if (ms === null) return;
    const timer = setTimeout(() => setNotice((current) => (current === notice ? null : current)), ms);
    return () => clearTimeout(timer);
  }, [notice]);

  // The result of a submit is shown at the top of the form.
  const scrollRef = useRef<ScreenScrollView | null>(null);
  const showNotice = (next: Notice) => {
    setNotice(next);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  useEffect(() => {
    if (!profile) return;
    let active = true;
    loadCollectorContext(profile)
      .then((result) => {
        if (active) setContext(result);
      })
      .catch((error: unknown) => {
        if (active) setContextError(error instanceof Error ? error.message : "Could not load your site.");
      });
    return () => {
      active = false;
    };
  }, [profile, contextVersion]);

  // Starting the next delivery clears the previous result card (an error
  // stays). A late "uploaded" result for that delivery is then not shown
  // again; a late failure still is.
  const startNext = () => {
    dismissedSubmission.current = latestSubmission.current;
    setNotice((current) => (current && current.tone !== "error" ? null : current));
  };

  const onCaptured = useCallback(
    (captured: CapturedPhoto) => {
      if (!cameraFor) return;
      const kind = cameraFor;
      setPhotos((previous) => {
        const old = previous[kind];
        if (old) deleteTemporaryPhoto(old.uri);
        return { ...previous, [kind]: captured };
      });
      setCameraFor(null);
    },
    [cameraFor],
  );

  const openCamera = (kind: PhotoKind) => {
    startNext();
    setCameraFor(kind);
  };

  const removePhoto = (kind: PhotoKind) => {
    setPhotos((previous) => {
      const old = previous[kind];
      if (old) deleteTemporaryPhoto(old.uri);
      const next = { ...previous };
      delete next[kind];
      return next;
    });
  };

  const site = context?.site ?? null;
  // Only a material that is currently offered counts as selected.
  const materialCode = context?.materials.some((m) => m.code === selectedCode) ? selectedCode : null;
  const canSubmit = Boolean(site && materialCode && chosen) && phase === "idle";

  const submit = async () => {
    if (submitting.current || !site || !materialCode || !chosen) return;
    if (!normalizeReportedWeight(weight)) {
      setWeightError(WEIGHT_ERROR);
      return;
    }

    submitting.current = true;
    const submissionId = ++latestSubmission.current;
    setNotice(null);
    let saved: Awaited<ReturnType<typeof saveSubmission>>;
    try {
      setPhase("locating");
      const deviceLocation = await location.waitForLocation();

      setPhase("saving");
      saved = await saveSubmission({
        siteId: site.id,
        materialCode,
        reportedWeight: weight,
        capturedAt: chosen.load.capturedAt,
        location: deviceLocation,
        photoUri: chosen.load.uri,
        extraPhotos: chosen.extras,
      });
    } catch (error: unknown) {
      showNotice({
        tone: "error",
        text: error instanceof Error ? error.message : "The delivery could not be saved. Try again.",
      });
      return;
    } finally {
      setPhase("idle");
      submitting.current = false;
    }

    // Safely on the phone: clear the form for the next delivery, then report
    // the upload result (unless a newer delivery has been saved since).
    showNotice({ tone: "info", text: "Saved on this phone, uploading…" });
    setPhotos({});
    setWeight("");
    setMaterialCode(null);
    location.refresh();

    const summary = await saved.sync;
    const row = await getOutboxRow(saved.row.clientRecordId).catch(() => null);
    if (latestSubmission.current !== submissionId) return;
    const outcome = submitOutcome(summary, row);
    if (dismissedSubmission.current !== submissionId || outcome.tone === "error") setNotice(outcome);
  };

  if (!context) {
    return (
      <Screen align="top" title="Record a delivery">
        {contextError ? (
          <>
            <Message tone="error">{contextError}</Message>
            <PrimaryButton
              label="Try again"
              onPress={() => {
                setContextError(null);
                setContextVersion((v) => v + 1);
              }}
            />
          </>
        ) : (
          <Message>Loading your site and materials…</Message>
        )}
      </Screen>
    );
  }

  return (
    <Screen
      align="top"
      scrollRef={scrollRef}
      title="Record a delivery"
      subtitle="Choose the material, enter the weight and photograph the load."
    >
      {notice ? (
        <View style={[styles.noticeCard, notice.tone === "error" ? styles.noticeCardError : null]}>
          <Message tone={notice.tone}>{notice.text}</Message>
          <InlineLink label="View history" onPress={() => router.push("/(collector)/history")} />
        </View>
      ) : null}

      <View style={styles.card}>
        <View style={styles.siteRow}>
          <Feather color={c.primary} name="map-pin" size={20} />
          <View style={styles.siteText}>
            <Text style={styles.label}>Site</Text>
            {site ? <Text style={[styles.value, { fontSize: fs(type.cardTitle) }]}>{site.name}</Text> : null}
          </View>
        </View>
        {site ? null : (
          <Message tone="error">{context.siteProblem}</Message>
        )}
        {context.source === "cache" ? (
          <Text style={styles.hint}>
            Offline: using your site and materials saved on {formatDateTime(context.savedAt)}.
          </Text>
        ) : null}
      </View>

      <View style={styles.section}>
        <Text style={styles.label}>Material</Text>
        {context.materials.length === 0 ? (
          <Message tone="error">No materials are available. Ask an administrator.</Message>
        ) : (
          <View accessibilityRole="radiogroup" style={styles.options}>
            {context.materials.map((material) => {
              const selected = material.code === materialCode;
              return (
                <Pressable
                  key={material.code}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  onPress={() => {
                    startNext();
                    setMaterialCode(material.code);
                  }}
                  style={[styles.option, selected ? styles.optionSelected : null]}
                >
                  <Text style={[styles.optionText, selected ? styles.optionTextSelected : null, { fontSize: fs(14) }]}>
                    {selected ? `✓ ${material.displayName}` : material.displayName}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
      </View>

      <Field
        label="Weight (kg)"
        keyboardType="decimal-pad"
        placeholder="e.g. 12.5"
        value={weight}
        error={weightError}
        onChangeText={(text) => {
          startNext();
          setWeight(text);
          setWeightError(undefined);
        }}
        onBlur={() => {
          if (weight.trim() && !normalizeReportedWeight(weight)) setWeightError(WEIGHT_ERROR);
        }}
      />

      <View style={styles.section}>
        <Text style={styles.label}>Photos</Text>
        {PHOTO_SLOTS.map((slot) => (
          <PhotoSlotView
            key={slot.kind}
            onRemove={() => removePhoto(slot.kind)}
            onTake={() => openCamera(slot.kind)}
            photo={photos[slot.kind] ?? null}
            slot={slot}
          />
        ))}
        <View style={styles.locationRow}>
          <Feather
            color={location.state.status === "ready" ? c.success : c.muted}
            name={location.state.status === "unavailable" ? "map-pin" : location.state.status === "ready" ? "check-circle" : "loader"}
            size={16}
          />
          <Text style={[styles.hint, styles.locationText, { fontSize: fs(type.meta) }]}>{locationMessage(location.state)}</Text>
        </View>
        {location.state.status === "unavailable" ? (
          location.state.reason === "blocked" ? (
            <InlineLink label="Open settings" onPress={() => void Linking.openSettings()} />
          ) : (
            <InlineLink label="Try again" onPress={location.refresh} />
          )
        ) : null}
      </View>

      <PrimaryButton
        label={phase === "locating" ? "Getting location…" : "Submit delivery"}
        loading={phase === "saving"}
        disabled={!canSubmit}
        onPress={() => void submit()}
      />
      {(!chosen || !materialCode) && (!notice || notice.tone === "error") ? (
        <Text style={styles.hint}>Choose a material, enter the weight and photograph the whole load to submit.</Text>
      ) : null}

      <EvidenceCamera
        onCancel={() => setCameraFor(null)}
        onCaptured={onCaptured}
        title={PHOTO_SLOTS.find((slot) => slot.kind === cameraFor)?.cameraTitle}
        visible={cameraFor !== null}
      />
    </Screen>
  );
}

// One photo: a dashed "take" box until it is taken, then the preview with
// Retake (and Remove for the optional ones).
function PhotoSlotView({
  slot,
  photo,
  onTake,
  onRemove,
}: {
  slot: PhotoSlot;
  photo: CapturedPhoto | null;
  onTake: () => void;
  onRemove: () => void;
}) {
  const c = useColors();
  const styles = useThemedStyles(makeStyles);
  const fs = useFontSize();
  if (photo) {
    return (
      <View style={styles.slot}>
        <Text style={[styles.slotTitle, { fontSize: fs(type.body) }]}>{slot.title}</Text>
        <Image
          accessibilityLabel={`Photo: ${slot.title}`}
          source={{ uri: photo.uri }}
          style={[slot.required ? styles.preview : styles.previewSmall, { aspectRatio: photo.width / photo.height || 0.75 }]}
        />
        <View style={styles.slotActions}>
          <View style={styles.slotAction}>
            <SecondaryButton label="Retake" onPress={onTake} />
          </View>
          {slot.required ? null : (
            <View style={styles.slotAction}>
              <SecondaryButton label="Remove" onPress={onRemove} tone="danger" />
            </View>
          )}
        </View>
      </View>
    );
  }
  return (
    <Pressable
      accessibilityHint={slot.hint}
      accessibilityLabel={`Take photo: ${slot.title}${slot.required ? ", required" : ", optional"}`}
      accessibilityRole="button"
      onPress={onTake}
      style={({ pressed }) => [styles.photoBox, slot.required ? null : styles.photoBoxOptional, pressed ? styles.photoBoxPressed : null]}
    >
      <Feather color={c.primary} name="camera" size={slot.required ? 28 : 22} />
      <Text style={[styles.photoTitle, { fontSize: fs(type.body) }]}>{slot.title}</Text>
      <Text style={[styles.hint, styles.center, { fontSize: fs(type.meta) }]}>{slot.hint}</Text>
    </Pressable>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    card: uiStylesOf(c).card,
    // Saved or uploaded: green card. A failure: red border.
    noticeCard: { ...uiStylesOf(c).card, backgroundColor: c.primarySoft, borderColor: c.primary, borderWidth: 1.5 },
    noticeCardError: { backgroundColor: c.surface, borderColor: c.danger },
    section: uiStylesOf(c).fieldGroup,
    label: uiStylesOf(c).fieldLabel,
    value: uiStylesOf(c).sectionHeading,
    hint: uiStylesOf(c).meta,
    options: uiStylesOf(c).chipRow,
    option: uiStylesOf(c).chip,
    optionSelected: uiStylesOf(c).chipSelected,
    optionText: uiStylesOf(c).chipText,
    optionTextSelected: uiStylesOf(c).chipTextSelected,
    preview: { backgroundColor: c.border, borderRadius: 12, width: "100%" },
    siteRow: { alignItems: "center", flexDirection: "row", gap: 12 },
    siteText: { flex: 1, gap: 2 },
    photoBox: {
      alignItems: "center",
      backgroundColor: c.surface,
      borderColor: c.inputBorder,
      borderRadius: radius.lg,
      borderStyle: "dashed",
      borderWidth: 1.5,
      gap: 4,
      justifyContent: "center",
      minHeight: 128,
      padding: 16,
    },
    photoBoxOptional: { minHeight: 88 },
    photoBoxPressed: { backgroundColor: c.primarySoft },
    previewSmall: { backgroundColor: c.border, borderRadius: 12, maxHeight: 220, width: "100%" },
    slot: { gap: 8 },
    slotTitle: { color: c.text, fontWeight: "700" },
    slotActions: { flexDirection: "row", gap: 12 },
    slotAction: { flex: 1 },
    center: { textAlign: "center" },
    photoTitle: { color: c.primary, fontWeight: "700" },
    locationRow: { alignItems: "flex-start", flexDirection: "row", gap: 8 },
    locationText: { flex: 1 },
  });
