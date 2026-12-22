import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ApiRequestError, publicRequest } from "../src/api/client";
import { Button, Chip, Field, Icon, Text, TextField } from "../src/components/ui";
import { deviceLabel } from "../src/lib/device";
import { DEFAULT_API_URL, useSession } from "../src/session";
import { colors, space } from "../src/theme";

type Mode = "email" | "code" | "token";

const message = (err: unknown) =>
  err instanceof ApiRequestError && err.code === "invalid_code"
    ? "That code is wrong or has expired."
    : err instanceof ApiRequestError && err.isUnauthorized
      ? "That token isn't valid."
      : err instanceof Error
        ? err.message
        : String(err);

/** Formats a join code as you type: "abcdefgh" → "ABCD-EFGH". */
const formatJoin = (s: string) => {
  const raw = s.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  return raw.length > 4 ? `${raw.slice(0, 4)}-${raw.slice(4)}` : raw;
};

/** Sign in with an email code, a code from a signed-in device or an invite, or (advanced) a token. */
export default function ConnectScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { connect } = useSession();
  const params = useLocalSearchParams<{ code?: string }>();

  const [mode, setMode] = useState<Mode>(params.code ? "code" : "email");
  const [baseUrl, setBaseUrl] = useState(DEFAULT_API_URL);
  const [email, setEmail] = useState("");
  const [emailCode, setEmailCode] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [joinCode, setJoinCode] = useState(params.code ? formatJoin(params.code) : "");
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [advanced, setAdvanced] = useState(!DEFAULT_API_URL);

  useEffect(() => {
    if (params.code) {
      setMode("code");
      setJoinCode(formatJoin(params.code));
    }
  }, [params.code]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  };

  const finish = async (t: string) => {
    await connect(baseUrl, t);
    router.replace("/");
  };

  const sendEmail = () =>
    run(async () => {
      await publicRequest(baseUrl, "POST", "/api/auth/email/start", { email: email.trim() });
      setSentTo(email.trim());
      setEmailCode("");
    });

  const verifyEmail = () =>
    run(async () => {
      const res = await publicRequest<{ token: string }>(baseUrl, "POST", "/api/auth/email/verify", {
        email: sentTo,
        code: emailCode.trim(),
        deviceLabel: deviceLabel(),
      });
      await finish(res.token);
    });

  const redeem = () =>
    run(async () => {
      const res = await publicRequest<{ token: string }>(baseUrl, "POST", "/api/auth/redeem", {
        code: joinCode,
        deviceLabel: deviceLabel(),
      });
      await finish(res.token);
    });

  const switchMode = (m: Mode) => {
    setMode(m);
    setError(null);
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + space.xxxl, paddingBottom: insets.bottom + space.xl }]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={{ gap: space.sm }}>
          <Text variant="display">HomeChore</Text>
          <Text variant="meta" style={styles.lede}>
            {params.code ? "You've been invited. Tap Join to sign in." : "Sign in to your household."}
          </Text>
        </View>

        <View style={styles.modes}>
          <Chip label="Email" icon="email-outline" selected={mode === "email"} onPress={() => switchMode("email")} />
          <Chip label="I have a code" icon="key-outline" selected={mode === "code"} onPress={() => switchMode("code")} />
        </View>

        {mode === "email" && !sentTo && (
          <>
            <Field label="Email">
              <TextField
                value={email}
                onChangeText={setEmail}
                placeholder="you@example.com"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                autoComplete="email"
                onSubmitEditing={sendEmail}
              />
            </Field>
            <Button title="Email me a code" onPress={sendEmail} loading={busy} disabled={!email.includes("@") || !baseUrl} />
          </>
        )}

        {mode === "email" && sentTo && (
          <>
            <Field
              label="Code"
              hint={`If ${sentTo} is in a household, a 6-digit code is on its way. It works for 10 minutes.`}
            >
              <TextField
                value={emailCode}
                onChangeText={(s) => setEmailCode(s.replace(/\D/g, "").slice(0, 6))}
                placeholder="123456"
                keyboardType="number-pad"
                autoComplete="one-time-code"
                textContentType="oneTimeCode"
                style={styles.codeInput}
                onSubmitEditing={verifyEmail}
              />
            </Field>
            <Button title="Sign in" onPress={verifyEmail} loading={busy} disabled={emailCode.length !== 6} />
            <View style={styles.row}>
              <Button title="Use another email" kind="ghost" onPress={() => setSentTo(null)} />
              <Button title="Send again" kind="ghost" onPress={sendEmail} disabled={busy} />
            </View>
            <Text variant="meta">
              No email? Open HomeChore on a phone that's already signed in, go to Settings and tap "Sign in another device",
              then use "I have a code".
            </Text>
          </>
        )}

        {mode === "code" && (
          <>
            <Field label="Code" hint="From an invite, or from Settings on a device that's already signed in.">
              <TextField
                value={joinCode}
                onChangeText={(s) => setJoinCode(formatJoin(s))}
                placeholder="ABCD-EFGH"
                autoCapitalize="characters"
                autoCorrect={false}
                style={styles.codeInput}
                onSubmitEditing={redeem}
              />
            </Field>
            <Button title="Join" onPress={redeem} loading={busy} disabled={joinCode.length !== 9 || !baseUrl} />
          </>
        )}

        {mode === "token" && (
          <>
            <Field label="Token" hint="A personal token from the admin script.">
              <TextField
                value={token}
                onChangeText={setToken}
                placeholder="hc_…"
                autoCapitalize="none"
                autoCorrect={false}
                secureTextEntry
              />
            </Field>
            <Button
              title="Connect"
              onPress={() => run(() => finish(token.trim()))}
              loading={busy}
              disabled={!baseUrl.trim() || !token.trim()}
            />
          </>
        )}

        {error && (
          <Text variant="meta" style={{ color: colors.overdue }}>
            {error}
          </Text>
        )}

        <View style={{ gap: space.lg }}>
          <Pressable onPress={() => setAdvanced((a) => !a)} style={styles.advanced} accessibilityRole="button">
            <Text variant="label">Advanced</Text>
            <Icon name={advanced ? "chevron-down" : "chevron-right"} size={16} color={colors.textFaint} />
          </Pressable>
          {advanced && (
            <>
              <Field label="Server">
                <TextField
                  value={baseUrl}
                  onChangeText={setBaseUrl}
                  placeholder="https://homechore-api.<you>.workers.dev"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                />
              </Field>
              {mode !== "token" && <Button title="Use a token instead" kind="ghost" onPress={() => switchMode("token")} />}
            </>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.xl, gap: space.xxl },
  lede: { fontSize: 15, lineHeight: 22 },
  modes: { flexDirection: "row", gap: space.sm },
  row: { flexDirection: "row", justifyContent: "space-between" },
  codeInput: { fontSize: 22, letterSpacing: 4, fontVariant: ["tabular-nums"] },
  advanced: { flexDirection: "row", alignItems: "center", gap: space.xs },
});
