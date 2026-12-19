import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, useFonts } from "@expo-google-fonts/inter";
import { QueryClient, QueryClientProvider, focusManager } from "@tanstack/react-query";
import { DarkTheme, SplashScreen, Stack, ThemeProvider } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as SystemUI from "expo-system-ui";
import { useEffect, useState } from "react";
import { AppState, Platform, UIManager } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { SnackbarProvider } from "../src/components/Snackbar";
import { refreshPush } from "../src/push";
import { SessionProvider, useSession } from "../src/session";
import { colors, fonts } from "../src/theme";

void SplashScreen.preventAutoHideAsync();
void SystemUI.setBackgroundColorAsync(colors.bg);
if (Platform.OS === "android") UIManager.setLayoutAnimationEnabledExperimental?.(true);

// Refetch when the app comes back to the foreground.
focusManager.setEventListener((setFocused) => {
  const sub = AppState.addEventListener("change", (state) => setFocused(state === "active"));
  return () => sub.remove();
});

const theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: colors.bg,
    card: colors.bg,
    text: colors.text,
    border: colors.border,
    primary: colors.text,
  },
};

/** Keeps this phone's push registration fresh (tokens rotate; the server drops dead ones). */
function PushRefresher() {
  const { session } = useSession();
  useEffect(() => {
    if (session) void refreshPush(session);
  }, [session]);
  return null;
}

export default function RootLayout() {
  const [queryClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } }),
  );
  const [fontsLoaded, fontError] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold });

  useEffect(() => {
    if (fontsLoaded || fontError) void SplashScreen.hideAsync();
  }, [fontsLoaded, fontError]);
  if (!fontsLoaded && !fontError) return null;

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          <ThemeProvider value={theme}>
            <SnackbarProvider>
              <StatusBar style="light" />
              <PushRefresher />
              <Stack
                screenOptions={{
                  headerStyle: { backgroundColor: colors.bg },
                  headerTintColor: colors.text,
                  headerTitleStyle: { fontFamily: fonts.semibold, fontSize: 17 },
                  headerShadowVisible: false,
                  contentStyle: { backgroundColor: colors.bg },
                  animation: "fade_from_bottom",
                }}
              >
                <Stack.Screen name="index" options={{ headerShown: false }} />
                <Stack.Screen name="connect" options={{ headerShown: false }} />
                <Stack.Screen name="chore/new" options={{ title: "New chore", presentation: "modal" }} />
                <Stack.Screen name="chore/[id]" options={{ title: "" }} />
                <Stack.Screen name="settings" options={{ title: "Settings" }} />
                <Stack.Screen name="insights" options={{ title: "Insights" }} />
              </Stack>
            </SnackbarProvider>
          </ThemeProvider>
        </SessionProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
