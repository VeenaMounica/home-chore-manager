import { MAX_INTERVAL_COUNT, PRESETS, presetOf, type Interval, type IntervalUnit, type PresetName } from "@homechore/core";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { colors, fonts, radius, space } from "../theme";
import { Chip, Text, TextField } from "./ui";

const PRESET_LABELS: Record<PresetName, string> = {
  daily: "Daily",
  weekly: "Weekly",
  biweekly: "Every 2 weeks",
  monthly: "Monthly",
};
const UNITS: { unit: IntervalUnit; label: string }[] = [
  { unit: "day", label: "days" },
  { unit: "week", label: "weeks" },
  { unit: "month", label: "months" },
];

export function IntervalPicker({ value, onChange }: { value: Interval; onChange: (i: Interval) => void }) {
  const [custom, setCustom] = useState(presetOf(value) === null);
  const [countText, setCountText] = useState(String(value.count));
  const preset = custom ? null : presetOf(value);

  const setCount = (text: string) => {
    const digits = text.replace(/\D/g, "").slice(0, 3);
    setCountText(digits);
    const n = Number(digits);
    if (n >= 1 && n <= MAX_INTERVAL_COUNT) onChange({ ...value, count: n });
  };

  return (
    <View style={{ gap: space.md }}>
      <View style={styles.wrap}>
        {(Object.keys(PRESETS) as PresetName[]).map((name) => (
          <Chip
            key={name}
            label={PRESET_LABELS[name]}
            selected={preset === name}
            onPress={() => {
              setCustom(false);
              setCountText(String(PRESETS[name].count));
              onChange({ ...PRESETS[name] });
            }}
          />
        ))}
        <Chip label="Custom" selected={custom} onPress={() => setCustom(true)} />
      </View>

      {custom && (
        <View style={styles.customRow}>
          <Text variant="label">Every</Text>
          <TextField
            value={countText}
            onChangeText={setCount}
            keyboardType="number-pad"
            style={styles.countInput}
            accessibilityLabel="Interval count"
            selectTextOnFocus
          />
          <View style={styles.segmented}>
            {UNITS.map(({ unit, label }) => (
              <Pressable
                key={unit}
                onPress={() => onChange({ ...value, unit })}
                style={[styles.segment, value.unit === unit && styles.segmentOn]}
                accessibilityRole="button"
                accessibilityState={{ selected: value.unit === unit }}
              >
                <Text style={[styles.segmentText, value.unit === unit && { color: colors.text }]}>{label}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
  customRow: { flexDirection: "row", alignItems: "center", gap: space.md },
  countInput: { width: 64, textAlign: "center", paddingHorizontal: space.sm },
  segmented: {
    flex: 1,
    flexDirection: "row",
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: 3,
    height: 50,
  },
  segment: { flex: 1, alignItems: "center", justifyContent: "center", borderRadius: radius.sm },
  segmentOn: { backgroundColor: colors.surfaceRaised },
  segmentText: { fontFamily: fonts.medium, fontSize: 14, color: colors.textMuted },
});
