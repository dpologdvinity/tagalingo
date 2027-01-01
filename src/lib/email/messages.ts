/**
 * The account emails Tagalingo sends, as plain text plus simple HTML (pure, so the copy is unit-tested).
 *
 * Each message carries the app name and at most one link, written out in full as well as linked, for clients
 * that strip anchors. There are no images, remote styles or tracking parameters: nothing in an email reports
 * back when it is opened. The HTML is a single inline-styled block that reads fine with styles off.
 */

export type EmailMessage = { to: string; subject: string; text: string; html: string };

const APP = "Tagalingo";

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** `m***@example.com`: enough to recognise an address in a log or notice, not enough to harvest it. */
export function redactEmail(email: string): string {
  const at = email.lastIndexOf("@");
  if (at < 1) return "***";
  return `${email[0]}***${email.slice(at)}`;
}

type Parts = {
  to: string;
  subject: string;
  greeting: string;
  lines: string[];
  action?: { label: string; link: string };
};

function compose({ to, subject, greeting, lines, action }: Parts): EmailMessage {
  const footer = `— ${APP}, learn Tagalog a little every day`;
  const text = [
    greeting,
    "",
    ...lines.flatMap((l) => [l, ""]),
    ...(action ? [`${action.label}:`, action.link, ""] : []),
    footer,
  ].join("\n");
  const p = (inner: string) => `<p style="margin:0 0 16px">${inner}</p>`;
  const button = action
    ? p(
        `<a href="${escapeHtml(action.link)}" style="display:inline-block;padding:12px 20px;border-radius:12px;background:#0b6e6e;color:#ffffff;font-weight:bold;text-decoration:none">${escapeHtml(action.label)}</a>`,
      ) + p(`Or paste this link into your browser:<br>${escapeHtml(action.link)}`)
    : "";
  const html = [
    '<!doctype html><html lang="en"><head><meta charset="utf-8">',
    `<meta name="viewport" content="width=device-width"><title>${escapeHtml(subject)}</title></head>`,
    '<body style="margin:0;padding:24px;font-family:system-ui,sans-serif;font-size:16px;line-height:1.5;color:#1f2937;background:#ffffff">',
    '<div style="max-width:32rem">',
    p(escapeHtml(greeting)),
    ...lines.map((l) => p(escapeHtml(l))),
    button,
    `<p style="margin:24px 0 0;color:#4b5563">${escapeHtml(footer)}</p>`,
    "</div></body></html>",
  ].join("");
  return { to, subject, text, html };
}

type LinkEmail = { to: string; name: string; link: string };

export function passwordResetEmail({ to, name, link }: LinkEmail): EmailMessage {
  return compose({
    to,
    subject: `Reset your ${APP} password`,
    greeting: `Kumusta, ${name}!`,
    lines: [
      `Someone asked to reset the password for your ${APP} account. If it was you, choose a new password with the link below. It works once, for 1 hour.`,
      "If it wasn't you, ignore this email: your password stays the same.",
    ],
    action: { label: "Choose a new password", link },
  });
}

export function verifyEmail({ to, name, link }: LinkEmail): EmailMessage {
  return compose({
    to,
    subject: `Confirm your email for ${APP}`,
    greeting: `Kumusta, ${name}!`,
    lines: [
      `Confirm this is your email address, so you can get back into ${APP} if you ever forget your password. The link works for 24 hours.`,
      `If you didn't make a ${APP} account, ignore this email.`,
    ],
    action: { label: "Confirm my email", link },
  });
}

export function emailChangeEmail({ to, name, link }: LinkEmail): EmailMessage {
  return compose({
    to,
    subject: `Confirm your new email for ${APP}`,
    greeting: `Kumusta, ${name}!`,
    lines: [
      `You asked to use this address for your ${APP} account. Confirm it with the link below and it becomes the address you log in with. The link works for 24 hours.`,
      "If you didn't ask for this, ignore this email: nothing changes.",
    ],
    action: { label: "Confirm my new email", link },
  });
}

/** Sent to the old address once a change goes through, so a takeover can't happen silently. */
export function emailChangedNotice({
  to,
  name,
  newEmail,
  appUrl,
}: {
  to: string;
  name: string;
  newEmail: string;
  appUrl: string;
}): EmailMessage {
  return compose({
    to,
    subject: `Your ${APP} email was changed`,
    greeting: `Kumusta, ${name}!`,
    lines: [
      `The email address for your ${APP} account was just changed to ${redactEmail(newEmail)}. You now log in with that address.`,
      `If you didn't do this, someone may have your password. Contact us through ${appUrl}/privacy and we will help you get your account back.`,
    ],
  });
}

/**
 * Sent to the current address the moment a change is asked for. It carries no link that acts on the account: the
 * way to stop the change is a password reset, which also revokes the pending change link.
 */
export function emailChangeRequestedNotice({
  to,
  name,
  newEmail,
  appUrl,
}: {
  to: string;
  name: string;
  newEmail: string;
  appUrl: string;
}): EmailMessage {
  return compose({
    to,
    subject: `Someone asked to change your ${APP} email`,
    greeting: `Kumusta, ${name}!`,
    lines: [
      `Someone logged in to your ${APP} account asked to change its email address to ${redactEmail(newEmail)}. Nothing changes unless that address confirms it.`,
      `If it was you, there's nothing to do. If it wasn't, reset your password from ${appUrl}/forgot-password right away: that cancels the change and logs everyone out.`,
    ],
  });
}
