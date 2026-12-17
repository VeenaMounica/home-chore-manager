import { addDays, type LocalDate } from "@homechore/core";
import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useChores, useCreateChore } from "../../src/api/hooks";
import { ChoreForm } from "../../src/components/ChoreForm";
import { useSnackbar } from "../../src/components/Snackbar";
import { Chip, Field } from "../../src/components/ui";
import { formatShort, pickDate } from "../../src/lib/dates";
import { space } from "../../src/theme";

type LastDone = "never" | "today" | "yesterday" | LocalDate;

export default function NewChoreScreen() {
  const router = useRouter();
  const snackbar = useSnackbar();
  const today = useChores().data?.today;
  const create = useCreateChore();
  const [lastDone, setLastDone] = useState<LastDone>("never");

  const lastDoneOn = (): LocalDate | undefined => {
    if (!today || lastDone === "never") return undefined;
    if (lastDone === "today") return today;
    if (lastDone === "yesterday") return addDays(today, -1);
    return lastDone;
  };
  const isCustomDate = lastDone !== "never" && lastDone !== "today" && lastDone !== "yesterday";

  return (
    <ChoreForm
      initial={{ title: "", category: null, notes: null, interval: { unit: "week", count: 1 } }}
      submitLabel="Add chore"
      submitting={create.isPending}
      onSubmit={(values) => {
        const last = lastDoneOn();
        create.mutate(
          { ...values, ...(last ? { lastDoneOn: last } : {}) },
          {
            onSuccess: () => (router.canGoBack() ? router.back() : router.replace("/")),
            onError: (err) => snackbar({ message: err.message }),
          },
        );
      }}
    >
      <Field label="Last done" hint="The first due date counts from this. 'Not yet' makes it due today.">
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.sm }}>
          <Chip label="Not yet" selected={lastDone === "never"} onPress={() => setLastDone("never")} />
          <Chip label="Today" selected={lastDone === "today"} onPress={() => setLastDone("today")} />
          <Chip label="Yesterday" selected={lastDone === "yesterday"} onPress={() => setLastDone("yesterday")} />
          <Chip
            label={isCustomDate && today ? formatShort(lastDone, today) : "Pick date…"}
            icon="calendar-outline"
            selected={isCustomDate}
            onPress={async () => {
              if (!today) return;
              const date = await pickDate({ initial: addDays(today, -7), max: today });
              if (date) setLastDone(date);
            }}
          />
        </View>
      </Field>
    </ChoreForm>
  );
}
