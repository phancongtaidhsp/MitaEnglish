import type { EmailMessage } from "./send";

/**
 * Pure builders for the two emails VocabFlow sends. `link` is built by the server and trusted.
 * They contain no text chosen at sign-up (not even the name): the account may have been created by
 * someone squatting the address, and that text must not reach the address's real owner.
 */

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function html(paragraphs: string[], button: { label: string; link: string }, footer: string): string {
  const p = (t: string) => `<p style="margin:0 0 16px">${escapeHtml(t)}</p>`;
  return [
    `<div style="font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#1f2328;max-width:520px">`,
    p("Hi,"),
    ...paragraphs.map(p),
    `<p style="margin:0 0 16px"><a href="${escapeHtml(button.link)}" style="display:inline-block;background:#2563eb;color:#ffffff;text-decoration:none;padding:10px 16px;border-radius:8px;font-weight:600">${escapeHtml(button.label)}</a></p>`,
    `<p style="margin:0 0 16px;font-size:13px;color:#57606a">If the button does not work, copy this address into your browser:<br><span style="word-break:break-all">${escapeHtml(button.link)}</span></p>`,
    `<p style="margin:0;font-size:13px;color:#57606a">${escapeHtml(footer)}</p>`,
    `</div>`,
  ].join("\n");
}

export function verifyEmailMessage(to: string, link: string): EmailMessage {
  const intro =
    "Please confirm that this is your email address for VocabFlow. You need to be signed in to your account when you open the link.";
  const footer = "The link works for 24 hours. If you did not create a VocabFlow account, ignore this email and do not open the link.";
  return {
    to,
    subject: "Confirm your VocabFlow email address",
    text: `Hi,\n\n${intro}\n\nOpen this link to confirm it:\n${link}\n\n${footer}`,
    html: html([intro], { label: "Confirm email address", link }, footer),
  };
}

export function resetPasswordMessage(to: string, link: string): EmailMessage {
  const intro = "Someone asked to reset the password of your VocabFlow account.";
  const footer = "The link works for 1 hour and only once. If you did not ask for this, ignore this email: your password stays the same.";
  return {
    to,
    subject: "Reset your VocabFlow password",
    text: `Hi,\n\n${intro}\n\nOpen this link to choose a new password:\n${link}\n\n${footer}`,
    html: html([intro], { label: "Choose a new password", link }, footer),
  };
}
