/** Settings pieces for signing in other devices and people. */
import { useState } from "react";
import { Platform, Pressable, Share, StyleSheet, View } from "react-native";
import { useDevices, useInvite, usePairCode, useRemoveDevice } from "../api/hooks";
import type { Invite, JoinCode, Member } from "../api/types";
import { colors, radius, space } from "../theme";
import { useSnackbar } from "./Snackbar";
import { Button, Divider, Field, Icon, Text, TextField } from "./ui";

const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const day = (iso: string) => new Date(iso).toLocaleDateString([], { day: "numeric", month: "short" });

function CodeCard({ code, children }: { code: string; children?: React.ReactNode }) {
  return (
    <View style={styles.codeCard}>
      <Text variant="display" selectable style={styles.code}>
        {code}
      </Text>
      {children}
    </View>
  );
}

/** "Sign in another device": shows a 10-minute code for yourself. */
export function PairDevice() {
  const pair = usePairCode();
  const snackbar = useSnackbar();
  const [code, setCode] = useState<JoinCode | null>(null);

  return (
    <Field
      label="Sign in another device"
      hint={
        code
          ? `On the other device, open HomeChore, choose "I have a code" and enter this. Works once, until ${time(code.expiresAt)}.`
          : "For a new phone or a browser. No email needed."
      }
    >
      {code && <CodeCard code={code.code} />}
      <Button
        title={code ? "New code" : "Show a code"}
        kind="secondary"
        icon="cellphone-key"
        loading={pair.isPending}
        onPress={() => pair.mutate(undefined, { onSuccess: setCode, onError: (e) => snackbar({ message: e.message }) })}
      />
    </Field>
  );
}

/** Devices signed in as you, with sign-out for the others. */
export function Devices() {
  const { data } = useDevices();
  const remove = useRemoveDevice();
  const snackbar = useSnackbar();
  if (!data) return null;

  return (
    <Field label="Your devices" hint="Remove one if it's lost or you no longer use it.">
      <View style={styles.list}>
        {data.devices.map((d, i) => (
          <View key={d.id}>
            {i > 0 && <Divider />}
            <View style={styles.row}>
              <Icon name={d.label === "Web browser" ? "monitor" : "cellphone"} />
              <View style={{ flex: 1 }}>
                <Text variant="bodyRegular">{d.label ?? "Device"}</Text>
                <Text variant="meta">
                  {d.current ? "This device" : d.lastUsedAt ? `Last used ${day(d.lastUsedAt)}` : `Added ${day(d.createdAt)}`}
                </Text>
              </View>
              {!d.current && (
                <Pressable
                  onPress={() =>
                    remove.mutate(d.id, {
                      onSuccess: () => snackbar({ message: `${d.label ?? "Device"} signed out.` }),
                      onError: (e) => snackbar({ message: e.message }),
                    })
                  }
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`Sign out ${d.label ?? "device"}`}
                >
                  <Icon name="close" size={18} color={colors.textFaint} />
                </Pressable>
              )}
            </View>
          </View>
        ))}
      </View>
    </Field>
  );
}

async function shareInvite(invite: Invite, householdName: string) {
  const message = `Join ${householdName} on HomeChore: ${invite.link}\nOr enter this code in the app: ${invite.code}`;
  if (Platform.OS === "web") {
    const nav = globalThis.navigator as (Navigator & { share?: Navigator["share"] }) | undefined;
    if (nav?.share) {
      await nav.share({ text: message }).catch(() => undefined);
      return "shared";
    }
    await nav?.clipboard?.writeText(message);
    return "copied";
  }
  await Share.share({ message });
  return "shared";
}

/** Shows an invite's code and link, with a share button. */
function InviteResult({ invite, householdName, onDone }: { invite: Invite; householdName: string; onDone: () => void }) {
  const snackbar = useSnackbar();
  const who = invite.member.displayName ?? invite.member.email;
  return (
    <View style={{ gap: space.md }}>
      <CodeCard code={invite.code}>
        <Text variant="meta" style={{ textAlign: "center" }}>
          For {who}. Works once, for 7 days.{invite.emailed ? " Also sent by email." : ""}
        </Text>
      </CodeCard>
      <Text variant="meta" selectable>
        {invite.link}
      </Text>
      <View style={styles.buttons}>
        <Button
          title="Share"
          icon="share-variant-outline"
          style={{ flex: 1 }}
          onPress={() =>
            void shareInvite(invite, householdName).then((r) => r === "copied" && snackbar({ message: "Copied. Paste it in a message." }))
          }
        />
        <Button title="Done" kind="secondary" style={{ flex: 1 }} onPress={onDone} />
      </View>
    </View>
  );
}

/** Owner only: sign in another member's device, or add a new person. */
export function Invites({
  members,
  meId,
  isOwner,
  householdName,
}: {
  members: Member[];
  meId: string;
  isOwner: boolean;
  householdName: string;
}) {
  const invite = useInvite();
  const snackbar = useSnackbar();
  const [result, setResult] = useState<Invite | null>(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const others = members.filter((m) => m.id !== meId);

  const send = (body: { userId: string } | { email: string; displayName: string }) =>
    invite.mutate(body, {
      onSuccess: (r) => {
        setResult(r);
        setAdding(false);
        setName("");
        setEmail("");
      },
      onError: (e) => snackbar({ message: e.message }),
    });

  if (!isOwner) return null;

  if (result) {
    return (
      <Field label="Invite">
        <InviteResult invite={result} householdName={householdName} onDone={() => setResult(null)} />
      </Field>
    );
  }

  return (
    <Field
      label="Invite"
      hint="An invite is a code and a link. Share it however you like: emails only reach your own address until a domain is set up."
    >
      <View style={{ gap: space.sm }}>
        {others.map((m) => (
          <Button
            key={m.id}
            title={`Sign in ${m.displayName ?? m.email}`}
            kind="secondary"
            icon="account-key-outline"
            loading={invite.isPending && invite.variables && "userId" in invite.variables && invite.variables.userId === m.id}
            onPress={() => send({ userId: m.id })}
          />
        ))}
        {!adding && <Button title="Add a person" kind="ghost" icon="account-plus-outline" onPress={() => setAdding(true)} />}
        {adding && (
          <View style={{ gap: space.md }}>
            <TextField value={name} onChangeText={setName} placeholder="Name" maxLength={60} />
            <TextField
              value={email}
              onChangeText={setEmail}
              placeholder="Email"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
            />
            <View style={styles.buttons}>
              <Button title="Cancel" kind="ghost" style={{ flex: 1 }} onPress={() => setAdding(false)} />
              <Button
                title="Invite"
                style={{ flex: 1 }}
                disabled={!name.trim() || !email.includes("@")}
                loading={invite.isPending}
                onPress={() => send({ email: email.trim(), displayName: name.trim() })}
              />
            </View>
          </View>
        )}
      </View>
    </Field>
  );
}

const styles = StyleSheet.create({
  codeCard: {
    alignItems: "center",
    gap: space.sm,
    paddingVertical: space.xl,
    paddingHorizontal: space.lg,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  code: { fontSize: 34, letterSpacing: 4, fontVariant: ["tabular-nums"] },
  list: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  row: { flexDirection: "row", alignItems: "center", gap: space.md, padding: space.lg },
  buttons: { flexDirection: "row", gap: space.md },
});
