import { describeInterval } from "@homechore/core";
import { useState } from "react";
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useStats, useUpdateChore } from "../src/api/hooks";
import type { RhythmSuggestion, StatsResponse } from "../src/api/types";
import { useSnackbar } from "../src/components/Snackbar";
import { Button, Centered, Chip, Field, Text } from "../src/components/ui";
import { colors, radius, space } from "../src/theme";

const WINDOWS = [7, 30, 90] as const;
type Window = (typeof WINDOWS)[number];
const windowLabel: Record<Window, string> = { 7: "Week", 30: "Month", 90: "3 months" };

/** Muted, distinct colours for each person's share. */
const SHARE_COLORS = [colors.done, colors.upcoming, colors.today, colors.overdue];

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export default function InsightsScreen() {
  const insets = useSafeAreaInsets();
  const [days, setDays] = useState<Window>(30);
  const { data, isPending, isRefetching, refetch, error } = useStats(days);

  return (
    <ScrollView
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xxxl }]}
      refreshControl={
        <RefreshControl
          refreshing={isRefetching}
          onRefresh={() => void refetch()}
          tintColor={colors.textMuted}
          colors={[colors.text]}
          progressBackgroundColor={colors.surfaceRaised}
        />
      }
    >
      <View style={styles.chips}>
        {WINDOWS.map((w) => (
          <Chip key={w} label={windowLabel[w]} selected={w === days} onPress={() => setDays(w)} />
        ))}
      </View>

      {isPending ? (
        <Centered>
          <ActivityIndicator color={colors.textMuted} />
        </Centered>
      ) : error || !data ? (
        <Text variant="meta">{error?.message ?? "Couldn't load insights."}</Text>
      ) : (
        <Body stats={data} />
      )}
    </ScrollView>
  );
}

function Body({ stats }: { stats: StatsResponse }) {
  const { handled, onTime, byMember, active, overdue, suggestions, days } = stats;
  const period = days === 7 ? "this week" : days === 30 ? "in the last 30 days" : "in the last 3 months";

  return (
    <>
      <View style={styles.hero}>
        <Text variant="display" style={styles.heroNumber}>
          {handled}
        </Text>
        <Text variant="bodyRegular" style={{ color: colors.textMuted }}>
          {handled === 0
            ? `Nothing ticked off ${period} yet. This fills in as you go.`
            : `${handled === 1 ? "thing" : "things"} handled ${period}. Nobody had to keep ${handled === 1 ? "it" : "them"} in their head.`}
        </Text>
      </View>

      <Card>
        <Text variant="section">Right now</Text>
        <Text variant="body">
          {active === 0
            ? "No chores yet."
            : overdue === 0
              ? "Everything is on track."
              : `${active - overdue} of ${active} on track`}
        </Text>
        {overdue > 0 && <Text variant="meta">{plural(overdue, "chore")} waiting. No rush, just pick one.</Text>}
      </Card>

      {handled > 0 && <Shared members={byMember} total={handled} />}

      {handled > 0 && (
        <Card>
          <Text variant="section">Timing</Text>
          <Text variant="body">
            {onTime} of {handled} done by their due date
          </Text>
          <Bar parts={[{ value: onTime, color: colors.done }, { value: handled - onTime, color: colors.border }]} />
          <Text variant="meta">Late is fine. The next one is counted from when it actually got done.</Text>
        </Card>
      )}

      {suggestions.length > 0 && (
        <Field label="Worth adjusting" hint="Matching the schedule to real life means fewer reminders for things that are fine.">
          <View style={{ gap: space.md }}>
            {suggestions.map((s) => (
              <Suggestion key={s.choreId} s={s} />
            ))}
          </View>
        </Field>
      )}
    </>
  );
}

function Shared({ members, total }: { members: StatsResponse["byMember"]; total: number }) {
  const counted = members.filter((m) => m.count > 0);
  return (
    <Card>
      <Text variant="section">Shared</Text>
      {members.length > 1 && (
        <Bar parts={members.map((m, i) => ({ value: m.count, color: SHARE_COLORS[i % SHARE_COLORS.length]! }))} />
      )}
      <View style={{ gap: space.sm }}>
        {members.map((m, i) => (
          <View key={m.userId} style={styles.legendRow}>
            <View style={[styles.dot, { backgroundColor: SHARE_COLORS[i % SHARE_COLORS.length] }]} />
            <Text variant="bodyRegular" style={{ flex: 1 }}>
              {m.displayName ?? "Someone"}
            </Text>
            <Text variant="meta">{m.count}</Text>
          </View>
        ))}
      </View>
      {counted.length < members.length && total > 0 && members.length > 1 && (
        <Text variant="meta">Ticking things off from either phone counts here.</Text>
      )}
    </Card>
  );
}

function Suggestion({ s }: { s: RhythmSuggestion }) {
  const update = useUpdateChore();
  const snackbar = useSnackbar();
  const next = lower(describeInterval(s.suggested));
  return (
    <Card>
      <Text variant="body">{s.title}</Text>
      <Text variant="meta">
        Done about every {plural(Math.round(s.typicalDays), "day")} · set to {lower(describeInterval(s.interval))}
      </Text>
      <Button
        title={`Switch to ${next}`}
        kind="secondary"
        loading={update.isPending}
        onPress={() =>
          update.mutate(
            { id: s.choreId, patch: { interval: s.suggested } },
            {
              onSuccess: () => snackbar({ message: `${s.title} is now ${next}.` }),
              onError: (e) => snackbar({ message: e.message }),
            },
          )
        }
      />
    </Card>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}

function Bar({ parts }: { parts: { value: number; color: string }[] }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  return (
    <View style={styles.bar}>
      {total > 0 &&
        parts.filter((p) => p.value > 0).map((p, i) => <View key={i} style={{ flex: p.value, backgroundColor: p.color }} />)}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.xl, gap: space.xl },
  chips: { flexDirection: "row", gap: space.sm },
  hero: { gap: space.sm, paddingVertical: space.md },
  heroNumber: { fontSize: 56, lineHeight: 62, letterSpacing: -1.5, fontVariant: ["tabular-nums"] },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: space.lg,
    gap: space.md,
  },
  bar: {
    flexDirection: "row",
    height: 8,
    borderRadius: radius.pill,
    overflow: "hidden",
    backgroundColor: colors.border,
    gap: 2,
  },
  legendRow: { flexDirection: "row", alignItems: "center", gap: space.md },
  dot: { width: 8, height: 8, borderRadius: radius.pill },
});
