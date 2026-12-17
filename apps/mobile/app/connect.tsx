import { useRouter } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Button, Field, Text, TextField } from "../src/components/ui";
import { DEFAULT_API_URL, useSession } from "../src/session";
import { colors, space } from "../src/theme";

/** First launch: paste the server URL and your personal token. */
export default function ConnectScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { connect } = useSession();
  const [baseUrl, setBaseUrl] = useState(DEFAULT_API_URL);
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await connect(baseUrl, token);
      router.replace("/");
    } catch (err) {
      setError(err instanceof Error && "status" in err && err.status === 401 ? "That token isn't valid." : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + space.xxxl, paddingBottom: insets.bottom + space.xl }]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={{ gap: space.sm }}>
          <Text variant="display">HomeChore</Text>
          <Text variant="meta" style={{ fontSize: 15, lineHeight: 22 }}>
            Connect this phone to your household. You get the token from the setup script.
          </Text>
        </View>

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

        <Field label="Token">
          <TextField
            value={token}
            onChangeText={setToken}
            placeholder="hc_…"
            autoCapitalize="none"
            autoCorrect={false}
            secureTextEntry
          />
        </Field>

        {error && <Text variant="meta" style={{ color: colors.overdue }}>{error}</Text>}

        <Button title="Connect" onPress={submit} loading={busy} disabled={!baseUrl.trim() || !token.trim()} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: space.xl, gap: space.xxl },
});
