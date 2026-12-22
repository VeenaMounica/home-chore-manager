/** Emails for sign-in codes and invites. Same card layout as the digests. */
import type { LocalDate } from "@homechore/core";
import { COLORS, FONT, emailShell, escapeHtml, rowHtml, sectionHtml, type DigestEmail } from "../digest/render";

const codeBlock = (code: string) => `
            <tr>
              <td style="padding:20px 28px 0;${FONT}">
                <div style="font-size:32px;font-weight:600;letter-spacing:6px;color:${COLORS.text};font-variant-numeric:tabular-nums;">${escapeHtml(code)}</div>
              </td>
            </tr>`;

export function signInCodeEmail(code: string, householdName: string, today: LocalDate): DigestEmail {
  const subject = `Your HomeChore code: ${code}`;
  return {
    subject,
    text: [`Your HomeChore sign-in code is ${code}.`, "", "It works for 10 minutes. If you didn't ask for it, ignore this email."].join("\n"),
    html: emailShell({
      householdName,
      today,
      heading: "Your sign-in code",
      sections: [codeBlock(code), sectionHtml("", rowHtml("Works for 10 minutes", "If you didn't ask for it, you can ignore this email."))],
      footer: "HomeChore",
    }),
  };
}

export function inviteEmail(opts: {
  code: string;
  link: string;
  inviterName: string;
  householdName: string;
  today: LocalDate;
}): DigestEmail {
  const { code, link, inviterName, householdName, today } = opts;
  const subject = `${inviterName} invited you to ${householdName} on HomeChore`;
  return {
    subject,
    text: [
      `${inviterName} invited you to share household chores in HomeChore.`,
      "",
      `Open ${link}`,
      `or enter this code in the app: ${code}`,
      "",
      "The invite works for 7 days.",
    ].join("\n"),
    html: emailShell({
      householdName,
      today,
      heading: `${inviterName} invited you`,
      sections: [
        sectionHtml(
          "Join the household",
          rowHtml(
            `<a href="${escapeHtml(link)}" style="color:${COLORS.text};">Open HomeChore</a>`,
            "Or enter this code in the app:",
          ),
        ),
        codeBlock(code),
      ],
      footer: "The invite works for 7 days.",
    }),
  };
}
