import { describe, expect, it } from "vitest";
import {
  emailChangeEmail,
  emailChangeRequestedNotice,
  emailChangedNotice,
  passwordResetEmail,
  redactEmail,
  verifyEmail,
} from "./messages";

const link = "https://tagalingo.fly.dev/reset-password?token=abc.def";

describe("account emails", () => {
  it("carry the app name, the link in both parts and nothing that tracks", () => {
    for (const message of [
      passwordResetEmail({ to: "maria@example.com", name: "Maria", link }),
      verifyEmail({ to: "maria@example.com", name: "Maria", link }),
      emailChangeEmail({ to: "new@example.com", name: "Maria", link }),
    ]) {
      expect(message.subject).toContain("Tagalingo");
      expect(message.text).toContain(link);
      expect(message.html).toContain(`href="${link}"`);
      // The link is also written out, for clients that strip anchors.
      expect(message.html.split(link)).toHaveLength(3);
      expect(message.html).not.toMatch(/<img|<script|<link|url\(/i);
      expect(message.html).toContain('<html lang="en">');
    }
  });

  it("say how long a link lasts", () => {
    expect(passwordResetEmail({ to: "a@b.co", name: "A", link }).text).toContain("1 hour");
    expect(verifyEmail({ to: "a@b.co", name: "A", link }).text).toContain("24 hours");
  });

  it("escape the learner's name in HTML", () => {
    const { html, text } = verifyEmail({ to: "a@b.co", name: `<b>"Jo" & co</b>`, link });
    expect(html).toContain("&lt;b&gt;&quot;Jo&quot; &amp; co&lt;/b&gt;");
    expect(html).not.toContain("<b>");
    expect(text).toContain(`<b>"Jo" & co</b>`);
  });

  it("tell the old address about an email change without a link that acts on the account", () => {
    const notice = emailChangedNotice({
      to: "old@example.com",
      name: "Maria",
      newEmail: "new@example.com",
      appUrl: "https://tagalingo.fly.dev",
    });
    expect(notice.to).toBe("old@example.com");
    expect(notice.text).toContain("n***@example.com");
    expect(notice.text).not.toContain("new@example.com");
    expect(notice.text).toContain("https://tagalingo.fly.dev/privacy");
    expect(notice.text).not.toContain("token");
  });
});

describe("emailChangeRequestedNotice", () => {
  it("warns the current address as soon as a change is asked for, pointing to a reset, with no token", () => {
    const notice = emailChangeRequestedNotice({
      to: "old@example.com",
      name: "Maria",
      newEmail: "new@example.com",
      appUrl: "https://tagalingo.fly.dev",
    });
    expect(notice.to).toBe("old@example.com");
    expect(notice.subject).toBe("Someone asked to change your Tagalingo email");
    expect(notice.text).toContain("n***@example.com");
    expect(notice.text).not.toContain("new@example.com");
    expect(notice.text).toContain("https://tagalingo.fly.dev/forgot-password");
    expect(notice.text).toMatch(/reset your password.*cancels/i);
    expect(notice.text).not.toContain("token");
  });
});

describe("redactEmail", () => {
  it("keeps the first letter and the domain", () => {
    expect(redactEmail("maria@example.com")).toBe("m***@example.com");
    expect(redactEmail("x@y.z")).toBe("x***@y.z");
    expect(redactEmail("no-at-sign")).toBe("***");
  });
});
