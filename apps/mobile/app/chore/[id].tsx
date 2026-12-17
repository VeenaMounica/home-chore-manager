import { addDays, describeDueStatus } from "@homechore/core";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { ActivityIndicator, Alert, Platform, Pressable, StyleSheet, View } from "react-native";
import { useChore, useDeleteChore, useHistory, useUndoCompletion, useUpdateChore } from "../../src/api/hooks";
import type { ChoreDto, CompletionDto } from "../../src/api/types";
import { ChoreForm } from "../../src/components/ChoreForm";
import { useSnackbar } from "../../src/components/Snackbar";
import { Button, Centered, Divider, Field, Text } from "../../src/components/ui";
import { useChoreActions } from "../../src/components/useChoreActions";
import { formatRelative, formatShort, pickDate } from "../../src/lib/dates";
import { colors, radius, space, statusColor } from "../../src/theme";

function confirm(title: string, message: string, destructiveLabel: string): Promise<boolean> {
  if (Platform.OS === "web") return Promise.resolve(globalThis.confirm?.(`${title}\n\n${message}`) ?? false);
  return new Promise((resolve) =>
    Alert.alert(title, message, [
      { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
      { text: destructiveLabel, style: "destructive", onPress: () => resolve(true) },
    ]),
  );
}

export default function ChoreScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: chore, today, isPending } = useChore(id);

  if (isPending) {
    return (
      <Centered>
        <ActivityIndicator color={colors.textMuted} />
      </Centered>
    );
  }
  if (!chore || !today) {
    return (
      <Centered>
        <Text variant="meta">This chore no longer exists.</Text>
      </Centered>
    );
  }
  return <ChoreDetail chore={chore} today={today} />;
}

function ChoreDetail({ chore, today }: { chore: ChoreDto; today: string }) {
  const router = useRouter();
  const snackbar = useSnackbar();
  const update = useUpdateChore();
  const remove = useDeleteChore();
  const { complete, sheet } = useChoreActions(today);
  const accent = statusColor(chore.status, chore.isActive);

  const changeDueDate = async () => {
    const date = await pickDate({ initial: chore.nextDueDate, min: addDays(today, -365) });
    if (date) update.mutate({ id: chore.id, patch: { nextDueDate: date } });
  };

  return (
    <>
      <Stack.Screen options={{ title: chore.title }} />
      <ChoreForm
        key={chore.id}
        initial={{ title: chore.title, category: chore.category, notes: chore.notes, interval: chore.interval }}
        submitLabel="Save changes"
        submitting={update.isPending}
        onSubmit={(values) =>
          update.mutate(
            { id: chore.id, patch: values },
            {
              onSuccess: () => snackbar({ message: "Saved." }),
              onError: (err) => snackbar({ message: err.message }),
            },
          )
        }
        footer={
          <View style={{ gap: space.xxl }}>
            <History choreId={chore.id} today={today} />
            <Button
              title="Delete chore"
              kind="danger"
              icon="trash-can-outline"
              loading={remove.isPending}
              onPress={async () => {
                const ok = await confirm("Delete chore?", `"${chore.title}" and its history will be removed.`, "Delete");
                if (ok) remove.mutate({ id: chore.id }, { onSuccess: () => (router.canGoBack() ? router.back() : router.replace("/")) });
              }}
            />
          </View>
        }
        header={
          <View style={styles.card}>
            <View style={styles.cardRow}>
              <View style={{ gap: 4, flex: 1 }}>
                <Text variant="section">Next due</Text>
                <Text variant="title">{formatRelative(chore.nextDueDate, today)}</Text>
                <Text variant="meta" style={{ color: accent }}>
                  {chore.isActive ? describeDueStatus(chore.status) : "Paused"}
                  {chore.lastCompletedOn ? `  ·  last done ${formatShort(chore.lastCompletedOn, today)}` : ""}
                </Text>
              </View>
              <Pressable onPress={changeDueDate} hitSlop={8}>
                <Text variant="label" style={{ color: colors.today }}>
                  Change
                </Text>
              </Pressable>
            </View>
            <View style={styles.cardActions}>
              <Button title="Mark done" icon="check" onPress={() => complete(chore)} style={{ flex: 1 }} disabled={!chore.isActive} />
              <Button
                title={chore.isActive ? "Pause" : "Resume"}
                kind="secondary"
                icon={chore.isActive ? "pause" : "play"}
                onPress={() => update.mutate({ id: chore.id, patch: { isActive: !chore.isActive } })}
                style={{ flex: 1 }}
              />
            </View>
          </View>
        }
      />
      {sheet}
    </>
  );
}

function History({ choreId, today }: { choreId: string; today: string }) {
  const { data, isPending } = useHistory(choreId);
  const undo = useUndoCompletion();

  const removeEntry = async (c: CompletionDto) => {
    const ok = await confirm("Remove this entry?", `Done ${formatShort(c.completedOn, today)}.`, "Remove");
    if (ok) undo.mutate({ completionId: c.id, choreId });
  };

  return (
    <Field label="History">
      {isPending ? (
        <ActivityIndicator color={colors.textMuted} />
      ) : !data?.completions.length ? (
        <Text variant="meta">Not done yet.</Text>
      ) : (
        <View style={styles.history}>
          {data.completions.map((c, i) => {
            const late = Math.round(
              (Date.parse(c.completedOn) - Date.parse(c.dueDate)) / 86_400_000,
            );
            return (
              <View key={c.id}>
                {i > 0 && <Divider />}
                <Pressable onLongPress={() => removeEntry(c)} style={styles.historyRow}>
                  <Text variant="bodyRegular" style={{ flex: 1 }}>
                    {formatRelative(c.completedOn, today)}
                  </Text>
                  <Text variant="meta">
                    {late > 0 ? `${late}d late` : late < 0 ? `${-late}d early` : "on time"}
                    {c.completedByName ? `  ·  ${c.completedByName}` : ""}
                  </Text>
                </Pressable>
              </View>
            );
          })}
        </View>
      )}
      {!!data?.completions.length && <Text variant="meta">Long-press an entry to remove it.</Text>}
    </Field>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: space.lg,
    gap: space.lg,
  },
  cardRow: { flexDirection: "row", alignItems: "flex-start" },
  cardActions: { flexDirection: "row", gap: space.md },
  history: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  historyRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: space.lg, height: 50 },
});
