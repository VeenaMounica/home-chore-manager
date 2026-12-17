import type { ChoreCategory, Interval } from "@homechore/core";

/** The starting chore list. Intervals marked "confirmed" were set by you; the rest are defaults you can edit in the app. */
export const SEED_CHORES: { title: string; category: ChoreCategory; interval: Interval }[] = [
  { title: "Bedsheets", category: "bedding", interval: { unit: "day", count: 15 } }, // confirmed
  { title: "Kids' bedsheets", category: "bedding", interval: { unit: "week", count: 1 } },
  { title: "Pillowcases", category: "bedding", interval: { unit: "week", count: 1 } },
  { title: "Duvets", category: "bedding", interval: { unit: "day", count: 15 } }, // confirmed
  { title: "Bath towels", category: "towels", interval: { unit: "day", count: 5 } }, // confirmed
  { title: "Hand towels", category: "towels", interval: { unit: "day", count: 3 } },
  { title: "Kitchen hand towel", category: "kitchen", interval: { unit: "day", count: 2 } },
  { title: "Sofa covers", category: "furniture", interval: { unit: "month", count: 1 } },
  { title: "Home appliance cleaning / maintenance", category: "appliance", interval: { unit: "month", count: 1 } },
  { title: "Hair oil", category: "personal_care", interval: { unit: "week", count: 1 } }, // confirmed: hair oil
];
