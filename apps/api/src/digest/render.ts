/** Renders the morning digest email. Pure: chores in, subject/html/text out. */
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

function longDate(date: LocalDate): string {
  const d = new Date(`${date}T00:00:00Z`);
  return `${WEEKDAYS[d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function lateLabel(nextDueDate: LocalDate, today: LocalDate): string {
  const s = dueStatus(nextDueDate, today);
  return s.kind === "overdue" ? `${plural(s.daysOverdue, "day")} overdue` : "Due today";
}

/** Returns null when nothing is due, so no email gets sent. */
export function renderDigest(chores: readonly DigestChore[], today: LocalDate, householdName: string): DigestEmail | null {
  const { overdue, today: dueToday } = groupByDue(chores, today);
  const total = overdue.length + dueToday.length;
  if (total === 0) return null;

  const subject =
    overdue.length > 0
      ? `${plural(total, "chore")} to do today (${overdue.length} overdue)`
      : `${plural(total, "chore")} to do today`;

  const sections = [
    { title: "Overdue", color: "#B5675A", items: overdue },
    { title: "Today", color: "#A8894B", items: dueToday },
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

  const font = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;";
  const rows = (items: DigestChore[], color: string) =>
    items
      .map(
        (c) => `
          <tr>
            <td style="padding:12px 0;border-bottom:1px solid #E7E5E1;${font}">
              <div style="font-size:16px;font-weight:600;color:#1C1D1F;">${escapeHtml(c.title)}</div>
              <div style="font-size:13px;color:#7A7C80;margin-top:2px;">
                <span style="color:${color};">${lateLabel(c.nextDueDate, today)}</span> &nbsp;·&nbsp; ${describeInterval(c.interval)}
              </div>
            </td>
          </tr>`,
      )
      .join("");

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:0;background:#F4F3F0;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F4F3F0;">
      <tr>
        <td align="center" style="padding:32px 16px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#FFFFFF;border-radius:14px;">
            <tr>
              <td style="padding:28px 28px 8px;${font}">
                <div style="font-size:13px;color:#7A7C80;">${escapeHtml(householdName)} · ${longDate(today)}</div>
                <div style="font-size:24px;font-weight:600;color:#1C1D1F;margin-top:6px;">${escapeHtml(subject)}</div>
              </td>
            </tr>
            ${sections
              .map(
                (s) => `
            <tr>
              <td style="padding:20px 28px 0;${font}">
                <div style="font-size:11px;font-weight:600;letter-spacing:1.2px;text-transform:uppercase;color:#9A9CA1;">${s.title}</div>
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${rows(s.items, s.color)}</table>
              </td>
            </tr>`,
              )
              .join("")}
            <tr>
              <td style="padding:24px 28px 28px;font-size:13px;color:#9A9CA1;${font}">Tick them off in the HomeChore app.</td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

  return { subject, html, text };
}
