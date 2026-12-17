import type { ChoreCategory, DueStatus } from "@homechore/core";
import type { ComponentProps } from "react";
import type { MaterialCommunityIcons } from "@expo/vector-icons";

export const colors = {
  bg: "#0E0F11",
  surface: "#16181B",
  surfaceRaised: "#1E2024",
  border: "#26292E",
  text: "#ECEAE6",
  textMuted: "#9A9CA1",
  textFaint: "#5F6268",
  overdue: "#C98A7E",
  today: "#CDB27A",
  upcoming: "#7E8C9A",
  done: "#8FAE94",
  danger: "#C98A7E",
} as const;

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 20, xxl: 28, xxxl: 40 } as const;
export const radius = { sm: 8, md: 12, lg: 18, pill: 999 } as const;

export const fonts = {
  regular: "Inter_400Regular",
  medium: "Inter_500Medium",
  semibold: "Inter_600SemiBold",
} as const;

export const type = {
  display: { fontFamily: fonts.semibold, fontSize: 28, letterSpacing: -0.4, color: colors.text },
  title: { fontFamily: fonts.semibold, fontSize: 20, letterSpacing: -0.2, color: colors.text },
  section: { fontFamily: fonts.semibold, fontSize: 12, letterSpacing: 1.2, textTransform: "uppercase", color: colors.textFaint },
  body: { fontFamily: fonts.medium, fontSize: 17, color: colors.text },
  bodyRegular: { fontFamily: fonts.regular, fontSize: 16, color: colors.text },
  meta: { fontFamily: fonts.regular, fontSize: 13, color: colors.textMuted, fontVariant: ["tabular-nums"] },
  label: { fontFamily: fonts.medium, fontSize: 14, color: colors.textMuted },
} as const;

export function statusColor(status: DueStatus, isActive = true): string {
  if (!isActive) return colors.textFaint;
  switch (status.kind) {
    case "overdue":
      return colors.overdue;
    case "due_today":
      return colors.today;
    case "upcoming":
      return colors.upcoming;
  }
}

type IconName = ComponentProps<typeof MaterialCommunityIcons>["name"];

export const categoryMeta: Record<ChoreCategory, { label: string; icon: IconName }> = {
  bedding: { label: "Bedding", icon: "bed-outline" },
  towels: { label: "Towels", icon: "hanger" },
  kitchen: { label: "Kitchen", icon: "silverware-fork-knife" },
  furniture: { label: "Furniture", icon: "sofa-outline" },
  appliance: { label: "Appliance", icon: "washing-machine" },
  personal_care: { label: "Personal care", icon: "water-outline" },
  cleaning: { label: "Cleaning", icon: "broom" },
  other: { label: "Other", icon: "circle-outline" },
};

export const iconFor = (category: ChoreCategory | null): IconName =>
  category ? categoryMeta[category].icon : "circle-outline";
