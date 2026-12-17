import { Modal, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, radius, space } from "../theme";
import { Divider, Icon, Text, type IconName } from "./ui";

export interface SheetAction {
  label: string;
  icon: IconName;
  onPress: () => void;
  tone?: "default" | "muted";
}

/** Bottom sheet opened by long-pressing a chore. */
export function ActionSheet({
  visible,
  title,
  subtitle,
  actions,
  onClose,
}: {
  visible: boolean;
  title: string;
  subtitle?: string;
  actions: SheetAction[];
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Close" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + space.md }]}>
        <View style={styles.handle} />
        <View style={styles.header}>
          <Text variant="title" numberOfLines={1}>
            {title}
          </Text>
          {subtitle && <Text variant="meta">{subtitle}</Text>}
        </View>
        <Divider />
        {actions.map((a) => (
          <Pressable
            key={a.label}
            onPress={() => {
              onClose();
              a.onPress();
            }}
            style={({ pressed }) => [styles.action, pressed && { backgroundColor: colors.surfaceRaised }]}
          >
            <Icon name={a.icon} size={20} color={a.tone === "muted" ? colors.textMuted : colors.text} />
            <Text variant="bodyRegular" style={a.tone === "muted" && { color: colors.textMuted }}>
              {a.label}
            </Text>
          </Pressable>
        ))}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)" },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    paddingTop: space.sm,
  },
  handle: {
    alignSelf: "center",
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    marginBottom: space.sm,
  },
  header: { paddingHorizontal: space.xl, paddingVertical: space.md, gap: 2 },
  action: { flexDirection: "row", alignItems: "center", gap: space.lg, paddingHorizontal: space.xl, height: 54 },
});
