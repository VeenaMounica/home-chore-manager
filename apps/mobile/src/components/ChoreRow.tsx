import { describeDueStatus, describeInterval } from "@homechore/core";
import { memo } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import type { ChoreDto } from "../api/types";
import { colors, iconFor, space, statusColor } from "../theme";
import { CompleteRing } from "./CompleteRing";
import { Icon, Text } from "./ui";

interface Props {
  chore: ChoreDto;
  onPress: (chore: ChoreDto) => void;
  onLongPress: (chore: ChoreDto) => void;
  onComplete: (chore: ChoreDto) => void;
}

export const ChoreRow = memo(function ChoreRow({ chore, onPress, onLongPress, onComplete }: Props) {
  const accent = statusColor(chore.status, chore.isActive);
  const dueLabel = chore.isActive ? describeDueStatus(chore.status) : "Paused";

  return (
    <Pressable
      onPress={() => onPress(chore)}
      onLongPress={() => onLongPress(chore)}
      delayLongPress={350}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surface }]}
      accessibilityHint="Long-press for more options"
    >
      <View style={styles.iconWrap}>
        <Icon name={iconFor(chore.category)} size={20} color={chore.isActive ? colors.textMuted : colors.textFaint} />
        <View style={[styles.dot, { backgroundColor: accent }]} />
      </View>
      <View style={styles.body}>
        <Text variant="body" numberOfLines={1} style={!chore.isActive && { color: colors.textFaint }}>
          {chore.title}
        </Text>
        <Text variant="meta" numberOfLines={1}>
          <Text variant="meta" style={{ color: accent }}>
            {dueLabel}
          </Text>
          {"  ·  "}
          {describeInterval(chore.interval)}
        </Text>
      </View>
      {chore.isActive && <CompleteRing label={chore.title} onComplete={() => onComplete(chore)} />}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 68,
    paddingHorizontal: space.xl,
    gap: space.lg,
  },
  iconWrap: { width: 28, alignItems: "center" },
  dot: { position: "absolute", right: -2, top: -2, width: 6, height: 6, borderRadius: 3 },
  body: { flex: 1, gap: 3 },
});
