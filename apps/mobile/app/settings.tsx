import { isValidTimeZone } from "@homechore/core";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useMe, useUpdateHousehold } from "../src/api/hooks";
import { useSnackbar } from "../src/components/Snackbar";
import { Button, Centered, Divider, Field, Icon, Text, TextField } from "../src/components/ui";
import { useSession } from "../src/session";
import { colors, radius, space } from "../src/theme";

const pad = (h: number) => `${String(h).padStart(2, "0")}:00`;

export default function SettingsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const snackbar = useSnackbar();
  const { session, disconnect } = useSession();
  const { data: me, isPending } = useMe();
  const update = useUpdateHousehold();
  const [name, setName] = useState("");
  const [timezone, setTimezone] = useState("");

  useEffect(() => {
    if (me) {
      setName(me.household.name);
      setTimezone(me.household.timezone);
    }
  }, [me]);

  if (isPending || !me) {
    return (
      <Centered>
        <ActivityIndicator color={colors.textMuted} />
      </Centered>
    );
  }

  const h = me.household;
  const tzValid = isValidTimeZone(timezone.trim());
  const dirty = name.trim() !== h.name || timezone.trim() !== h.timezone;
  const setHour = (digestHour: number) => update.mutate({ digestHour: (digestHour + 24) % 24 });

  return (
    <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xxxl }]}>
      <Field label="Household">
        <TextField value={name} onChangeText={setName} maxLength={80} />
      </Field>

      <Field label="Timezone" hint={tzValid ? "Decides when 'today' starts." : "Use an IANA name like Europe/Berlin."}>
        <TextField value={timezone} onChangeText={setTimezone} autoCapitalize="none" autoCorrect={false} />
      </Field>

      {dirty && (
        <Button
          title="Save"
          kind="secondary"
          disabled={!tzValid || !name.trim()}
          loading={update.isPending}
          onPress={() =>
            update.mutate(
              { name: name.trim(), timezone: timezone.trim() },
              { onSuccess: () => snackbar({ message: "Saved." }), onError: (e) => snackbar({ message: e.message }) },
            )
          }
        />
      )}

      <Field label="Morning email" hint="A digest of what's due, sent once a day (from milestone 5).">
        <View style={styles.stepper}>
          <Pressable onPress={() => setHour(h.digestHour - 1)} hitSlop={8} style={styles.stepButton} accessibilityLabel="Earlier">
            <Icon name="chevron-left" size={22} color={colors.text} />
          </Pressable>
          <Text variant="title" style={{ fontVariant: ["tabular-nums"] }}>
            {pad(h.digestHour)}
          </Text>
          <Pressable onPress={() => setHour(h.digestHour + 1)} hitSlop={8} style={styles.stepButton} accessibilityLabel="Later">
            <Icon name="chevron-right" size={22} color={colors.text} />
          </Pressable>
        </View>
      </Field>

      <Field label="Members">
        <View style={styles.list}>
          {h.members.map((m, i) => (
            <View key={m.id}>
              {i > 0 && <Divider />}
              <View style={styles.member}>
                <Icon name="account-outline" />
                <View style={{ flex: 1 }}>
                  <Text variant="bodyRegular">
                    {m.displayName ?? m.email}
                    {m.id === me.user.id ? "  (you)" : ""}
                  </Text>
                  <Text variant="meta">{m.email}</Text>
                </View>
                <Text variant="meta">{m.role}</Text>
              </View>
            </View>
          ))}
        </View>
      </Field>

      <Field label="This phone" hint={session?.baseUrl}>
        <Button
          title="Disconnect"
          kind="danger"
          icon="link-variant"
          onPress={async () => {
            await disconnect();
            router.replace("/connect");
          }}
        />
      </Field>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.xl, gap: space.xxl },
  stepper: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    paddingHorizontal: space.sm,
    height: 56,
  },
  stepButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  list: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  member: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.lg },
});
