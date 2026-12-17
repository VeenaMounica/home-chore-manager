import { addDays, dayOfWeek, type LocalDate } from "@homechore/core";
import { DateTimePickerAndroid } from "@react-native-community/datetimepicker";
import { Platform } from "react-native";

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Formatted by hand from the date string: no timezone conversion can shift the day.
const parts = (d: LocalDate) => ({ y: Number(d.slice(0, 4)), m: Number(d.slice(5, 7)), day: Number(d.slice(8, 10)) });

/** "Thursday, 17 Dec" */
export function formatLong(date: LocalDate): string {
  const { m, day } = parts(date);
  return `${WEEKDAYS[dayOfWeek(date)]}, ${day} ${MONTHS[m - 1]}`;
}

/** "17 Dec" (adds the year when it's not the current one) */
export function formatShort(date: LocalDate, today?: LocalDate): string {
  const { y, m, day } = parts(date);
  const sameYear = today ? today.slice(0, 4) === String(y) : true;
  return `${day} ${MONTHS[m - 1]}${sameYear ? "" : ` ${y}`}`;
}

/** "Today", "Yesterday", "Mon, 14 Dec" */
export function formatRelative(date: LocalDate, today: LocalDate): string {
  if (date === today) return "Today";
  if (date === addDays(today, -1)) return "Yesterday";
  if (date === addDays(today, 1)) return "Tomorrow";
  return `${WEEKDAYS[dayOfWeek(date)]!.slice(0, 3)}, ${formatShort(date, today)}`;
}

const toJsDate = (d: LocalDate) => {
  const { y, m, day } = parts(d);
  return new Date(y, m - 1, day, 12);
};
const fromJsDate = (d: Date): LocalDate =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Opens the native date picker (Android). Resolves to null if dismissed. */
export function pickDate(opts: { initial: LocalDate; min?: LocalDate; max?: LocalDate }): Promise<LocalDate | null> {
  if (Platform.OS === "web") {
    // Development fallback only; the app ships for Android.
    const value = globalThis.prompt?.("Date (YYYY-MM-DD)", opts.initial);
    return Promise.resolve(value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);
  }
  return new Promise((resolve) => {
    DateTimePickerAndroid.open({
      value: toJsDate(opts.initial),
      mode: "date",
      ...(opts.min ? { minimumDate: toJsDate(opts.min) } : {}),
      ...(opts.max ? { maximumDate: toJsDate(opts.max) } : {}),
      onChange: (event, date) => resolve(event.type === "set" && date ? fromJsDate(date) : null),
    });
  });
}
