import { isValidTimeZone } from "@homechore/core";
import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Switch, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useMe, useTestPush, useUpdateHousehold, useUpdateMe } from "../src/api/hooks";
import { useSnackbar } from "../src/components/Snackbar";
import { Button, Centered, Chip, Divider, Field, Icon, Text, TextField } from "../src/components/ui";
import { Devices, Invites, PairDevice } from "../src/components/Account";
import { disablePush, enablePush, pushSupported, storedPushToken } from "../src/push";
import { useSession } from "../src/session";
import { colors, radius, space } from "../src/theme";

const pad = (h: number) => `${String(h).padStart(2, "0")}:00`;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default function SettingsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const snackbar = useSnackbar();
  const { session, signOut } = useSession();
  const { data: me, isPending } = useMe();
  const update = useUpdateHousehold();
  const updateMe = useUpdateMe();
  const testPush = useTestPush();
  const [pushOn, setPushOn] = useState<boolean | null>(null);
  const [pushBusy, setPushBusy] = useState(false);

  useEffect(() => {
    void storedPushToken().then((t) => setPushOn(!!t));
  }, []);

  const togglePush = async (on: boolean) => {
    if (!session) return;
    setPushBusy(true);
    try {
      if (on) await enablePush(session);
      else await disablePush(session);
      setPushOn(on);
      snackbar({ message: on ? "Morning notifications on for this phone." : "Morning notifications off." });
    } catch (e) {
      snackbar({ message: e instanceof Error ? e.message : String(e) });
    } finally {
      setPushBusy(false);
    }
  };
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

      <Field label="Morning" hint="When the reminder and the email go out, on days something is due.">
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

      <Field
        label="Reminders for you"
        hint={pushSupported ? undefined : "Phone notifications work in the Android app."}
      >
        <View style={styles.list}>
          {pushSupported && (
            <>
              <ToggleRow
                icon="bell-outline"
                title="Notification on this phone"
                detail="What's due, each morning."
                value={!!pushOn}
                disabled={pushOn === null || pushBusy}
                onChange={(v) => void togglePush(v)}
              />
              <Divider />
            </>
          )}
          <ToggleRow
            icon="email-outline"
            title="Morning email"
            detail={me.user.email}
            value={me.user.emailDigest}
            disabled={updateMe.isPending}
            onChange={(emailDigest) =>
              updateMe.mutate({ emailDigest }, { onError: (e) => snackbar({ message: e.message }) })
            }
          />
        </View>
        {pushSupported && pushOn && (
          <Button
            title="Send a test notification"
            kind="ghost"
            icon="send-outline"
            loading={testPush.isPending}
            onPress={() =>
              testPush.mutate(undefined, {
                onSuccess: (r) => snackbar({ message: `Sent to ${r.devices === 1 ? "this phone" : `${r.devices} phones`}.` }),
                onError: (e) => snackbar({ message: e.message }),
              })
            }
          />
        )}
      </Field>

      <Field label="Weekly recap" hint="An email with what got done and what's coming, at the morning hour.">
        <View style={styles.days}>
          <Chip label="Off" selected={h.weeklyDigestDow === null} onPress={() => update.mutate({ weeklyDigestDow: null })} />
          {DAYS.map((d, i) => (
            <Chip key={d} label={d} selected={h.weeklyDigestDow === i} onPress={() => update.mutate({ weeklyDigestDow: i })} />
          ))}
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
                {m.pushDevices > 0 && <Icon name="bell-outline" size={16} color={colors.textFaint} />}
                {!m.emailDigest && <Icon name="email-off-outline" size={16} color={colors.textFaint} />}
                <Text variant="meta">{m.role}</Text>
              </View>
            </View>
          ))}
        </View>
      </Field>

      <Invites members={h.members} meId={me.user.id} isOwner={me.user.role === "owner"} householdName={h.name} />

      <PairDevice />

      <Devices />

      <Field label="This device" hint={session?.baseUrl}>
        <Button
          title="Sign out"
          kind="danger"
          icon="logout"
          onPress={async () => {
            await signOut();
            router.replace("/connect");
          }}
        />
      </Field>
    </ScrollView>
  );
}

function ToggleRow({
  icon,
  title,
  detail,
  value,
  disabled,
  onChange,
}: {
  icon: React.ComponentProps<typeof Icon>["name"];
  title: string;
  detail?: string;
  value: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <View style={styles.member}>
      <Icon name={icon} />
      <View style={{ flex: 1 }}>
        <Text variant="bodyRegular">{title}</Text>
        {detail && <Text variant="meta">{detail}</Text>}
      </View>
      <Switch
        value={value}
        disabled={disabled}
        onValueChange={onChange}
        trackColor={{ false: colors.border, true: colors.done }}
        thumbColor={colors.text}
        accessibilityLabel={title}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  days: { flexDirection: "row", flexWrap: "wrap", gap: space.sm },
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
