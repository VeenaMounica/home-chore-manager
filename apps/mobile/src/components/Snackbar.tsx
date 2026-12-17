import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, fonts, radius, space } from "../theme";
import { Text } from "./ui";

interface SnackOptions {
  message: string;
  actionLabel?: string;
  onAction?: () => void;
  durationMs?: number;
}

const SnackbarContext = createContext<((opts: SnackOptions) => void) | null>(null);

export function SnackbarProvider({ children }: { children: ReactNode }) {
  const [snack, setSnack] = useState<(SnackOptions & { key: number }) | null>(null);
  const opacity = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const insets = useSafeAreaInsets();

  const hide = useCallback(() => {
    Animated.timing(opacity, { toValue: 0, duration: 150, useNativeDriver: true }).start(() => setSnack(null));
  }, [opacity]);

  const show = useCallback(
    (opts: SnackOptions) => {
      if (timer.current) clearTimeout(timer.current);
      setSnack({ ...opts, key: Date.now() });
      Animated.timing(opacity, { toValue: 1, duration: 150, useNativeDriver: true }).start();
      timer.current = setTimeout(hide, opts.durationMs ?? 5000);
    },
    [opacity, hide],
  );

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  return (
    <SnackbarContext.Provider value={show}>
      {children}
      {snack && (
        <Animated.View
          pointerEvents="box-none"
          style={[styles.wrap, { bottom: insets.bottom + space.lg, opacity }]}
        >
          <View style={styles.snack}>
            <Text variant="bodyRegular" style={styles.message} numberOfLines={2}>
              {snack.message}
            </Text>
            {snack.actionLabel && (
              <Pressable
                hitSlop={10}
                onPress={() => {
                  snack.onAction?.();
                  hide();
                }}
              >
                <Text style={styles.action}>{snack.actionLabel}</Text>
              </Pressable>
            )}
          </View>
        </Animated.View>
      )}
    </SnackbarContext.Provider>
  );
}

export function useSnackbar() {
  const ctx = useContext(SnackbarContext);
  if (!ctx) throw new Error("useSnackbar must be used inside SnackbarProvider");
  return ctx;
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: space.lg, right: space.lg },
  snack: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.lg,
    backgroundColor: colors.surfaceRaised,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  message: { flex: 1, fontSize: 15 },
  action: { fontFamily: fonts.semibold, fontSize: 15, color: colors.today },
});
