import { MaterialCommunityIcons } from "@expo/vector-icons";
import type { ComponentProps, ReactNode } from "react";
import {
  ActivityIndicator,
  Pressable,
  Text as RNText,
  TextInput,
  View,
  StyleSheet,
  type TextInputProps,
  type TextProps,
  type ViewStyle,
} from "react-native";
import { colors, fonts, radius, space, type as typeScale } from "../theme";

type Variant = keyof typeof typeScale;

export function Text({ variant = "bodyRegular", style, ...rest }: TextProps & { variant?: Variant }) {
  return <RNText {...rest} style={[typeScale[variant] as object, style]} />;
}

export type IconName = ComponentProps<typeof MaterialCommunityIcons>["name"];

export function Icon({ name, size = 20, color = colors.textMuted }: { name: IconName; size?: number; color?: string }) {
  return <MaterialCommunityIcons name={name} size={size} color={color} />;
}

export function IconButton({
  icon,
  onPress,
  label,
  color = colors.text,
}: {
  icon: IconName;
  onPress: () => void;
  label: string;
  color?: string;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={10}
      style={({ pressed }) => [styles.iconButton, pressed && { backgroundColor: colors.surfaceRaised }]}
    >
      <Icon name={icon} size={22} color={color} />
    </Pressable>
  );
}

export function Button({
  title,
  onPress,
  kind = "primary",
  loading,
  disabled,
  icon,
  style,
}: {
  title: string;
  onPress: () => void;
  kind?: "primary" | "secondary" | "ghost" | "danger";
  loading?: boolean;
  disabled?: boolean;
  icon?: IconName;
  style?: ViewStyle;
}) {
  const fg = kind === "primary" ? colors.bg : kind === "danger" ? colors.danger : colors.text;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      style={({ pressed }) => [
        styles.button,
        kind === "primary" && { backgroundColor: colors.text },
        kind === "secondary" && { backgroundColor: colors.surfaceRaised },
        kind === "danger" && { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.danger },
        (disabled || loading) && { opacity: 0.4 },
        pressed && { opacity: 0.75 },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg} />
      ) : (
        <View style={styles.row}>
          {icon && <Icon name={icon} size={18} color={fg} />}
          <RNText numberOfLines={1} style={[styles.buttonText, { color: fg }]}>{title}</RNText>
        </View>
      )}
    </Pressable>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <View style={{ gap: space.sm }}>
      <Text variant="section">{label}</Text>
      {children}
      {hint && <Text variant="meta">{hint}</Text>}
    </View>
  );
}

export function TextField(props: TextInputProps) {
  return (
    <TextInput
      placeholderTextColor={colors.textFaint}
      selectionColor={colors.today}
      cursorColor={colors.text}
      {...props}
      style={[styles.input, props.style]}
    />
  );
}

export function Chip({
  label,
  selected,
  onPress,
  icon,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  icon?: IconName;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={({ pressed }) => [styles.chip, selected && styles.chipSelected, pressed && { opacity: 0.75 }]}
    >
      {icon && <Icon name={icon} size={16} color={selected ? colors.bg : colors.textMuted} />}
      <RNText style={[styles.chipText, selected && { color: colors.bg }]}>{label}</RNText>
    </Pressable>
  );
}

export function Divider() {
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.border }} />;
}

export function Centered({ children }: { children: ReactNode }) {
  return <View style={styles.centered}>{children}</View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: space.sm },
  iconButton: { width: 40, height: 40, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  button: {
    height: 50,
    borderRadius: radius.md,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.lg,
  },
  buttonText: { fontFamily: fonts.semibold, fontSize: 16 },
  input: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    color: colors.text,
    fontFamily: fonts.regular,
    fontSize: 16,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    minHeight: 50,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    height: 36,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  chipSelected: { backgroundColor: colors.text, borderColor: colors.text },
  chipText: { fontFamily: fonts.medium, fontSize: 14, color: colors.textMuted },
  centered: { flex: 1, alignItems: "center", justifyContent: "center", padding: space.xxl, gap: space.md },
});
