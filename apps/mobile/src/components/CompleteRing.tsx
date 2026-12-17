import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useRef } from "react";
import { Animated, Easing, Pressable, StyleSheet } from "react-native";
import { haptics } from "../lib/haptics";
import { colors } from "../theme";

const SIZE = 30;

/** The one-tap "done" control: fills sage with a check, then calls onComplete. */
export function CompleteRing({ onComplete, label }: { onComplete: () => void; label: string }) {
  const progress = useRef(new Animated.Value(0)).current;
  const busy = useRef(false);

  const press = () => {
    if (busy.current) return;
    busy.current = true;
    haptics.tap();
    Animated.timing(progress, {
      toValue: 1,
      duration: 160,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start(() => {
      onComplete();
      // The row usually moves to another section; reset in case it stays.
      setTimeout(() => {
        progress.setValue(0);
        busy.current = false;
      }, 400);
    });
  };

  return (
    <Pressable
      onPress={press}
      hitSlop={14}
      accessibilityRole="button"
      accessibilityLabel={`Mark ${label} done`}
      style={styles.ring}
    >
      <Animated.View style={[styles.fill, { opacity: progress, transform: [{ scale: progress }] }]}>
        <MaterialCommunityIcons name="check" size={18} color={colors.bg} />
      </Animated.View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  ring: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    borderWidth: 1.5,
    borderColor: colors.textFaint,
    alignItems: "center",
    justifyContent: "center",
  },
  fill: {
    position: "absolute",
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    backgroundColor: colors.done,
    alignItems: "center",
    justifyContent: "center",
  },
});
