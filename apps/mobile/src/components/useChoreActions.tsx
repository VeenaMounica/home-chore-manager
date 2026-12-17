import { addDays, describeInterval, type LocalDate } from "@homechore/core";
import { useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ApiRequestError } from "../api/client";
import { useCompleteChore, usePostponeChore, useSkipChore, useUndoCompletion } from "../api/hooks";
import type { ChoreDto } from "../api/types";
import { formatRelative, formatShort, pickDate } from "../lib/dates";
import { haptics } from "../lib/haptics";
import { ActionSheet } from "./ActionSheet";
import { useSnackbar } from "./Snackbar";

const errorMessage = (err: unknown) =>
  err instanceof ApiRequestError && err.isConflict
    ? "Changed on the other phone just now. Refreshed."
    : err instanceof Error
      ? err.message
      : "Something went wrong";

/** Completion with Undo, plus the long-press sheet (backdate, skip, postpone, edit). */
export function useChoreActions(today: LocalDate | undefined) {
  const router = useRouter();
  const snackbar = useSnackbar();
  const completeMutation = useCompleteChore();
  const undoMutation = useUndoCompletion();
  const skipMutation = useSkipChore();
  const postponeMutation = usePostponeChore();
  const [sheetChore, setSheetChore] = useState<ChoreDto | null>(null);

  const complete = useCallback(
    (chore: ChoreDto, completedOn?: LocalDate) => {
      completeMutation.mutate(
        { id: chore.id, ...(completedOn ? { completedOn } : {}) },
        {
          onSuccess: (res) => {
            if (res.alreadyCompleted) {
              snackbar({ message: `${chore.title} was already marked done.` });
              return;
            }
            haptics.success();
            const when = completedOn && today ? ` ${formatRelative(completedOn, today).toLowerCase()}` : "";
            snackbar({
              message: `${chore.title} done${when}. Next ${formatShort(res.chore.nextDueDate, today)}.`,
              actionLabel: "Undo",
              onAction: () => {
                if (res.completion) undoMutation.mutate({ completionId: res.completion.id, choreId: chore.id });
              },
            });
          },
          onError: (err) => snackbar({ message: errorMessage(err) }),
        },
      );
    },
    [completeMutation, undoMutation, snackbar, today],
  );

  const postpone = useCallback(
    (chore: ChoreDto, days: number) =>
      postponeMutation.mutate(
        { id: chore.id, days },
        {
          onSuccess: (res) => snackbar({ message: `${chore.title} moved to ${formatShort(res.chore.nextDueDate, today)}.` }),
          onError: (err) => snackbar({ message: errorMessage(err) }),
        },
      ),
    [postponeMutation, snackbar, today],
  );

  const sheet =
    sheetChore && today ? (
      <ActionSheet
        visible
        title={sheetChore.title}
        subtitle={describeInterval(sheetChore.interval)}
        onClose={() => setSheetChore(null)}
        actions={[
          { label: "Done yesterday", icon: "check", onPress: () => complete(sheetChore, addDays(today, -1)) },
          {
            label: "Done on…",
            icon: "calendar-outline",
            onPress: async () => {
              const date = await pickDate({ initial: addDays(today, -1), max: today });
              if (date) complete(sheetChore, date);
            },
          },
          {
            label: "Skip this time",
            icon: "skip-next-outline",
            onPress: () =>
              skipMutation.mutate(
                { id: sheetChore.id },
                {
                  onSuccess: (res) =>
                    snackbar({ message: `Skipped. Next ${formatShort(res.chore.nextDueDate, today)}.` }),
                  onError: (err) => snackbar({ message: errorMessage(err) }),
                },
              ),
          },
          { label: "Postpone a day", icon: "clock-outline", onPress: () => postpone(sheetChore, 1) },
          { label: "Postpone 3 days", icon: "clock-outline", onPress: () => postpone(sheetChore, 3) },
          { label: "Postpone a week", icon: "clock-outline", onPress: () => postpone(sheetChore, 7) },
          {
            label: "Edit",
            icon: "dots-horizontal",
            tone: "muted",
            onPress: () => router.push({ pathname: "/chore/[id]", params: { id: sheetChore.id } }),
          },
        ]}
      />
    ) : null;

  const openSheet = useCallback((chore: ChoreDto) => {
    haptics.select();
    setSheetChore(chore);
  }, []);

  return { complete, openSheet, sheet };
}
