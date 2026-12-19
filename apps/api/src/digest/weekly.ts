/**
 * The weekly recap: what got handled in the last 7 days and by whom, what's
 * coming up in the next 7, and any schedule that doesn't match real life.
 */
import { describeInterval, dueStatus, type LocalDate } from "@homechore/core";
import type { MemberCount, RhythmSuggestion } from "../stats";
import {
  COLORS,
  emailShell,
  escapeHtml,
  plural,
  rowHtml,
  sectionHtml,
  shortDate,
  type DigestChore,
  type DigestEmail,
} from "./render";

export interface WeeklyInput {
  householdName: string;
  today: LocalDate;
  handled: number;
  onTime: number;
  byMember: MemberCount[];
  /** Chores done in the last 7 days with how many times, most first. */
  done: { title: string; times: number }[];
  /** Overdue chores and chores due in the next 7 days, soonest first. */
  ahead: DigestChore[];
  suggestions: RhythmSuggestion[];
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

function aheadLabel(c: DigestChore, today: LocalDate) {
  const s = dueStatus(c.nextDueDate, today);
  if (s.kind === "overdue") return { label: `${plural(s.daysOverdue, "day")} overdue`, color: COLORS.overdue };
  if (s.kind === "due_today") return { label: "Today", color: COLORS.today };
  return { label: shortDate(c.nextDueDate), color: COLORS.muted };
}

/** Returns null for a quiet week with nothing handled and nothing coming up. */
export function renderWeekly(input: WeeklyInput): DigestEmail | null {
  const { today, handled, onTime, byMember, done, ahead, suggestions } = input;
  if (handled === 0 && ahead.length === 0) return null;
  const open = ahead.filter((c) => c.nextDueDate <= today);
  const coming = ahead.filter((c) => c.nextDueDate > today);

  const subject =
    handled > 0
      ? `Your week: ${plural(handled, "chore")} handled`
      : `The week ahead: ${plural(ahead.length, "chore")}`;

  const shared = byMember.filter((m) => m.count > 0);
  const summary =
    handled > 0
      ? [
          `${plural(handled, "chore")} handled, ${onTime} on time.`,
          shared.length > 1 ? `Shared: ${shared.map((m) => `${m.displayName ?? "Someone"} ${m.count}`).join(", ")}.` : "",
        ]
          .filter(Boolean)
          .join(" ")
      : "A quiet week. Nothing was ticked off.";

  const text = [
    `${input.householdName} · week to ${shortDate(today)}`,
    "",
    summary,
    "",
    ...(done.length ? ["DONE", ...done.map((d) => `- ${d.title}${d.times > 1 ? ` ×${d.times}` : ""}`), ""] : []),
    ...(open.length ? ["STILL OPEN", ...open.map((c) => `- ${c.title} (${aheadLabel(c, today).label.toLowerCase()})`), ""] : []),
    ...(coming.length ? ["COMING UP", ...coming.map((c) => `- ${aheadLabel(c, today).label}: ${c.title}`), ""] : []),
    ...(suggestions.length
      ? [
          "WORTH ADJUSTING",
          ...suggestions.map(
            (s) => `- ${s.title}: done about every ${plural(Math.round(s.typicalDays), "day")}, set to ${lower(describeInterval(s.interval))}.`,
          ),
          "",
        ]
      : []),
    "Adjust anything in the HomeChore app.",
  ].join("\n");

  const sections = [
    sectionHtml("Last 7 days", rowHtml(escapeHtml(summary), "Each one is something nobody had to keep in their head.")),
  ];
  if (done.length) {
    sections.push(
      sectionHtml(
        "Done",
        done.map((d) => rowHtml(escapeHtml(d.title), d.times > 1 ? `${d.times} times` : "Once")).join(""),
      ),
    );
  }
  const aheadRows = (items: DigestChore[]) =>
    items
      .map((c) => {
        const a = aheadLabel(c, today);
        return rowHtml(escapeHtml(c.title), `<span style="color:${a.color};">${a.label}</span> &nbsp;·&nbsp; ${describeInterval(c.interval)}`);
      })
      .join("");
  if (open.length) sections.push(sectionHtml("Still open", aheadRows(open)));
  if (coming.length) sections.push(sectionHtml("Coming up", aheadRows(coming)));
  if (suggestions.length) {
    sections.push(
      sectionHtml(
        "Worth adjusting",
        suggestions
          .map((s) =>
            rowHtml(
              escapeHtml(s.title),
              `Done about every ${plural(Math.round(s.typicalDays), "day")}, set to ${lower(describeInterval(s.interval))}. Try ${lower(describeInterval(s.suggested))}.`,
            ),
          )
          .join(""),
      ),
    );
  }

  const html = emailShell({
    householdName: input.householdName,
    today,
    heading: subject,
    sections,
    footer: "Adjust anything in the HomeChore app.",
  });
  return { subject, html, text };
}
