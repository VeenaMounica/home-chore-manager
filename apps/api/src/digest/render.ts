/** Renders the morning digest email and push. Pure: chores in, subject/html/text out. */
import { describeInterval, dueStatus, groupByDue, type Interval, type LocalDate } from "@homechore/core";

export interface DigestChore {
  title: string;
  nextDueDate: LocalDate;
  interval: Interval;
}

export interface DigestEmail {
  subject: string;
  html: string;
  text: string;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function longDate(date: LocalDate): string {
  const d = new Date(`${date}T00:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

export const shortDate = (date: LocalDate) => longDate(date).replace(/^(\w{3})\w*,/, "$1");

export const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
export const COLORS = { overdue: "#B5675A", today: "#A8894B", done: "#6E8F74", text: "#1C1D1F", muted: "#7A7C80", faint: "#9A9CA1", line: "#E7E5E1" };

/** One list row: a bold line plus a muted detail line (both already HTML). */
export const rowHtml = (main: string, detail: string) => `
          <tr>
            <td style="padding:12px 0;border-bottom:1px solid ${COLORS.line};${FONT}">
              <div style="font-size:16px;font-weight:600;color:${COLORS.text};">${main}</div>
              <div style="font-size:13px;color:${COLORS.muted};margin-top:2px;">${detail}</div>
            </td>
          </tr>`;

/** A titled section; `body` is HTML (usually rows). */
export const sectionHtml = (title: string, body: string) => `
            <tr>
              <td style="padding:20px 28px 0;${FONT}">
                <div style="font-size:11px;font-weight:600;letter-spacing:1.2px;text-transform:uppercase;color:${COLORS.faint};">${escapeHtml(title)}</div>
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${body}</table>
              </td>
            </tr>`;

/** The card layout shared by every email. */
export function emailShell(opts: { householdName: string; today: LocalDate; heading: string; sections: string[]; footer: string }) {
  return `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#F4F3F0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F3F0;">
      <tr>
        <td align="center" style="padding:32px 16px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#FFFFFF;border-radius:14px;">
            <tr>
              <td style="padding:28px 28px 8px;${FONT}">
                <div style="font-size:13px;color:${COLORS.muted};">${escapeHtml(opts.householdName)} · ${longDate(opts.today)}</div>
                <div style="font-size:24px;font-weight:600;color:${COLORS.text};margin-top:6px;">${escapeHtml(opts.heading)}</div>
              </td>
            </tr>${opts.sections.join("")}
            <tr>
              <td style="padding:24px 28px 28px;font-size:13px;color:${COLORS.faint};${FONT}">${escapeHtml(opts.footer)}</td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

function lateLabel(nextDueDate: LocalDate, today: LocalDate): string {
  const s = dueStatus(nextDueDate, today);
  return s.kind === "overdue" ? `${plural(s.daysOverdue, "day")} overdue` : "Due today";
}

function dailySubject(overdue: number, total: number) {
  return overdue > 0 ? `${plural(total, "chore")} to do today (${overdue} overdue)` : `${plural(total, "chore")} to do today`;
}

/** Returns null when nothing is due, so no email gets sent. */
export function renderDigest(chores: readonly DigestChore[], today: LocalDate, householdName: string): DigestEmail | null {
  const { overdue, today: dueToday } = groupByDue(chores, today);
  const total = overdue.length + dueToday.length;
  if (total === 0) return null;

  const subject = dailySubject(overdue.length, total);
  const sections = [
    { title: "Overdue", color: COLORS.overdue, items: overdue },
    { title: "Today", color: COLORS.today, items: dueToday },
  ].filter((s) => s.items.length > 0);

  const text = [
    `${householdName} · ${longDate(today)}`,
    "",
    ...sections.flatMap((s) => [
      s.title.toUpperCase(),
      ...s.items.map((c) => `- ${c.title} (${lateLabel(c.nextDueDate, today)}, ${describeInterval(c.interval).toLowerCase()})`),
      "",
    ]),
    "Tick them off in the HomeChore app.",
  ].join("\n");

  const html = emailShell({
    householdName,
    today,
    heading: subject,
    sections: sections.map((s) =>
      sectionHtml(
        s.title,
        s.items
          .map((c) =>
            rowHtml(
              escapeHtml(c.title),
              `<span style="color:${s.color};">${lateLabel(c.nextDueDate, today)}</span> &nbsp;·&nbsp; ${describeInterval(c.interval)}`,
            ),
          )
          .join(""),
      ),
    ),
    footer: "Tick them off in the HomeChore app.",
  });

  return { subject, html, text };
}

export interface PushContent {
  title: string;
  body: string;
}

const PUSH_BODY_MAX = 160;

/** The morning push: same subject as the email, chore names (overdue first) as the body. */
export function renderPush(chores: readonly DigestChore[], today: LocalDate): PushContent | null {
  const { overdue, today: dueToday } = groupByDue(chores, today);
  const items = [...overdue, ...dueToday];
  if (items.length === 0) return null;

  let body = "";
  for (const [i, c] of items.entries()) {
    const next = body ? `${body}, ${c.title}` : c.title;
    const rest = items.length - i - 1;
    if (next.length > PUSH_BODY_MAX - (rest > 0 ? 12 : 0)) {
      body = `${body} +${items.length - i} more`;
      break;
    }
    body = next;
  }
  return { title: dailySubject(overdue.length, items.length), body };
}
