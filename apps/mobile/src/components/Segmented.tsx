// A row of mutually exclusive choices (a segmented control), e.g. Text size
// and Appearance in Account, or Users · Invitations · Requests in People.
// Each choice is a radio button for screen readers.

import { Pressable, StyleSheet, Text, View } from "react-native";

import { radius, touch, type, type Palette } from "@/theme/tokens";
import { useFontSize } from "@/theme/useFontSize";
import { useThemedStyles } from "@/theme/useTheme";

export function Segmented<T extends string>({
  name,
  options,
  value,
  onChange,
}: {
  name: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const styles = useThemedStyles(makeStyles);
  const fs = useFontSize();
  return (
    <View accessibilityRole="radiogroup" style={styles.segments}>
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityLabel={`${name} ${option.label}`}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
            onPress={() => onChange(option.value)}
            style={[styles.segment, selected ? styles.segmentSelected : null]}
          >
            <Text style={[styles.segmentText, selected ? styles.segmentTextSelected : null, { fontSize: fs(type.body) }]}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    segments: {
      backgroundColor: c.track,
      borderRadius: radius.md,
      flexDirection: "row",
      gap: 4,
      padding: 4,
    },
    segment: {
      alignItems: "center",
      borderRadius: radius.sm,
      flex: 1,
      justifyContent: "center",
      minHeight: touch.min,
      paddingHorizontal: 4,
    },
    segmentSelected: { backgroundColor: c.primary },
    segmentText: { color: c.text, fontWeight: "600", textAlign: "center" },
    segmentTextSelected: { color: c.onPrimary },
  });
