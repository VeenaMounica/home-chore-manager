import { groupByDue } from "@homechore/core";
import { Redirect, useRouter } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, SectionList, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useChores } from "../src/api/hooks";
import type { ChoreDto } from "../src/api/types";
import { ChoreRow } from "../src/components/ChoreRow";
import { Button, Centered, Icon, IconButton, Text } from "../src/components/ui";
import { useChoreActions } from "../src/components/useChoreActions";
import { formatLong } from "../src/lib/dates";
import { useSession } from "../src/session";
import { colors, space } from "../src/theme";

type SectionKey = "overdue" | "today" | "upcoming" | "later" | "paused";
const TITLES: Record<SectionKey, string> = {
  overdue: "Overdue",
  today: "Today",
  upcoming: "Next two weeks",
  later: "Later",
  paused: "Paused",
};

export default function TodayScreen() {
  const { session } = useSession();
  if (session === undefined) return null;
  if (session === null) return <Redirect href="/connect" />;
  return <Today />;
}

function Today() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { data, isPending, isError, error, refetch, isRefetching } = useChores();
  const { complete, openSheet, sheet } = useChoreActions(data?.today);
  const [showLater, setShowLater] = useState(false);

  const sections = useMemo(() => {
    if (!data) return [];
    const active = data.chores.filter((c) => c.isActive);
    const g = groupByDue(active, data.today, 14);
    const paused = data.chores.filter((c) => !c.isActive);
    const all: { key: SectionKey; data: ChoreDto[]; count: number }[] = [
      { key: "overdue", data: g.overdue, count: g.overdue.length },
      { key: "today", data: g.today, count: g.today.length },
      { key: "upcoming", data: g.upcoming, count: g.upcoming.length },
      { key: "later", data: showLater ? g.later : [], count: g.later.length },
      { key: "paused", data: showLater ? paused : [], count: paused.length },
    ];
    return all.filter((s) => s.count > 0);
  }, [data, showLater]);

  const onPress = useCallback(
    (chore: ChoreDto) => router.push({ pathname: "/chore/[id]", params: { id: chore.id } }),
    [router],
  );
  const onComplete = useCallback((chore: ChoreDto) => complete(chore), [complete]);

  if (isPending) {
    return (
      <Centered>
        <ActivityIndicator color={colors.textMuted} />
      </Centered>
    );
  }
  if (isError) {
    return (
      <Centered>
        <Text variant="title">Couldn't load chores</Text>
        <Text variant="meta" style={{ textAlign: "center" }}>
          {error.message}
        </Text>
        <Button title="Try again" kind="secondary" onPress={() => void refetch()} />
      </Centered>
    );
  }

  const dueNow = sections.filter((s) => s.key === "overdue" || s.key === "today").reduce((n, s) => n + s.count, 0);
  const overdue = sections.find((s) => s.key === "overdue")?.count ?? 0;
  const summary =
    dueNow === 0
      ? "All caught up"
      : `${dueNow} to do${overdue ? `, ${overdue} overdue` : ""}`;

  return (
    <View style={{ flex: 1, paddingTop: insets.top }}>
      <SectionList
        sections={sections}
        keyExtractor={(c) => c.id}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={{ paddingBottom: insets.bottom + 96 }}
        refreshControl={
          <RefreshControl
            refreshing={isRefetching}
            onRefresh={() => void refetch()}
            tintColor={colors.textMuted}
            colors={[colors.text]}
            progressBackgroundColor={colors.surfaceRaised}
          />
        }
        ListHeaderComponent={
          <View style={styles.header}>
            <View style={{ flex: 1, gap: 4 }}>
              <Text variant="meta">{formatLong(data.today)}</Text>
              <Text variant="display">{summary}</Text>
            </View>
            <IconButton icon="chart-arc" label="Insights" color={colors.textMuted} onPress={() => router.push("/insights")} />
            <IconButton icon="cog-outline" label="Settings" color={colors.textMuted} onPress={() => router.push("/settings")} />
          </View>
        }
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text variant="meta">No chores yet. Add your first one.</Text>
          </View>
        }
        renderSectionHeader={({ section }) => {
          const collapsible = section.key === "later" || section.key === "paused";
          return (
            <Pressable
              disabled={!collapsible}
              onPress={() => setShowLater((v) => !v)}
              style={styles.sectionHeader}
              accessibilityRole={collapsible ? "button" : "header"}
            >
              <Text variant="section">
                {TITLES[section.key]}
                {"  "}
                <Text variant="section" style={{ color: colors.border }}>
                  {section.count}
                </Text>
              </Text>
              {collapsible && <Icon name={showLater ? "chevron-down" : "chevron-right"} size={16} color={colors.textFaint} />}
            </Pressable>
          );
        }}
        renderItem={({ item }) => (
          <ChoreRow chore={item} onPress={onPress} onLongPress={openSheet} onComplete={onComplete} />
        )}
      />

      <Pressable
        onPress={() => router.push("/chore/new")}
        accessibilityRole="button"
        accessibilityLabel="Add chore"
        style={({ pressed }) => [styles.fab, { bottom: insets.bottom + space.xl }, pressed && { opacity: 0.8 }]}
      >
        <Icon name="plus" size={26} color={colors.bg} />
      </Pressable>
      {sheet}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: "row",
    alignItems: "flex-start",
    paddingHorizontal: space.xl,
    paddingTop: space.xl,
    paddingBottom: space.md,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: space.xl,
    paddingTop: space.xxl,
    paddingBottom: space.sm,
  },
  empty: { padding: space.xl },
  fab: {
    position: "absolute",
    right: space.xl,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.text,
    alignItems: "center",
    justifyContent: "center",
  },
});
