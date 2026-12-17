import { CHORE_CATEGORIES, type ChoreCategory, type Interval } from "@homechore/core";
import { useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { ChoreInput } from "../api/types";
import { categoryMeta, space } from "../theme";
import { IntervalPicker } from "./IntervalPicker";
import { Button, Chip, Field, TextField } from "./ui";

export interface ChoreFormValues extends ChoreInput {}

export function ChoreForm({
  initial,
  submitLabel,
  submitting,
  onSubmit,
  children,
  header,
  footer,
}: {
  initial: ChoreFormValues;
  submitLabel: string;
  submitting: boolean;
  onSubmit: (values: ChoreFormValues) => void;
  /** Extra fields rendered after the standard ones. */
  children?: ReactNode;
  /** Rendered above the fields (e.g. the status card). */
  header?: ReactNode;
  /** Rendered below the submit button (e.g. delete, history). */
  footer?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const [title, setTitle] = useState(initial.title);
  const [category, setCategory] = useState<ChoreCategory | null>(initial.category);
  const [interval, setInterval] = useState<Interval>(initial.interval);
  const [notes, setNotes] = useState(initial.notes ?? "");
  const valid = title.trim().length > 0;

  return (
    <ScrollView
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xxxl }]}
      keyboardShouldPersistTaps="handled"
    >
      {header}
      <Field label="Chore">
        <TextField
          value={title}
          onChangeText={setTitle}
          placeholder="e.g. Bedsheets"
          maxLength={100}
          autoFocus={!initial.title}
          returnKeyType="done"
        />
      </Field>

      <Field label="How often">
        <IntervalPicker value={interval} onChange={setInterval} />
      </Field>

      <Field label="Category">
        <View style={styles.wrap}>
          {CHORE_CATEGORIES.map((c) => (
            <Chip
              key={c}
              label={categoryMeta[c].label}
              icon={categoryMeta[c].icon}
              selected={category === c}
              onPress={() => setCategory(category === c ? null : c)}
            />
          ))}
        </View>
      </Field>

      {children}

      <Field label="Notes">
        <TextField
          value={notes}
          onChangeText={setNotes}
          placeholder="Optional"
          multiline
          maxLength={1000}
          style={{ minHeight: 80, textAlignVertical: "top" }}
        />
      </Field>

      <Button
        title={submitLabel}
        loading={submitting}
        disabled={!valid}
        onPress={() => onSubmit({ title: title.trim(), category, interval, notes: notes.trim() || null })}
      />
      {footer}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.xl, gap: space.xxl },
  wrap: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
});
