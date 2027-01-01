import { describe, expect, it } from "vitest";
import { emailFromEnv } from "./config";

const KEY = "re_test_0123456789abcdef";
const resend = { EMAIL_PROVIDER: "resend", RESEND_API_KEY: KEY, EMAIL_FROM: "Tagalingo <hello@tagalingo.app>" };

describe("emailFromEnv in development", () => {
  it("uses the console transport by default and prints links, with a localhost base URL", () => {
    const { config, warnings } = emailFromEnv({}, false);
    expect(warnings).toEqual([]);
    expect(config).toMatchObject({ provider: "console", deliverable: true, logLinks: true });
    expect(config.appUrl).toBe("http://localhost:3000");
    expect(emailFromEnv({ PORT: "3300" }, false).config.appUrl).toBe("http://localhost:3300");
  });
});

describe("emailFromEnv in production", () => {
  it("is off, quietly, when no provider is set", () => {
    const { config, warnings } = emailFromEnv({}, true);
    expect(warnings).toEqual([]);
    expect(config).toMatchObject({ provider: "none", deliverable: false, logLinks: false });
  });

  it("sends through Resend with a key and a sender, linking to the Fly app unless APP_URL says otherwise", () => {
    const fly = emailFromEnv({ ...resend, FLY_APP_NAME: "tagalingo" }, true);
    expect(fly.warnings).toEqual([]);
    expect(fly.config).toMatchObject({
      provider: "resend",
      deliverable: true,
      resendApiKey: KEY,
      from: "Tagalingo <hello@tagalingo.app>",
      appUrl: "https://tagalingo.fly.dev",
    });
    const custom = emailFromEnv(
      { ...resend, FLY_APP_NAME: "tagalingo", APP_URL: "https://learn.example.org/x?y" },
      true,
    );
    expect(custom.config.appUrl).toBe("https://learn.example.org");
  });

  it("turns email off, naming the variable but never its value, when Resend is half configured", () => {
    for (const [patch, name] of [
      [{ RESEND_API_KEY: undefined }, "RESEND_API_KEY"],
      [{ EMAIL_FROM: undefined }, "EMAIL_FROM"],
      [{ EMAIL_FROM: "not an address" }, "EMAIL_FROM"],
    ] as const) {
      const { config, warnings } = emailFromEnv({ ...resend, FLY_APP_NAME: "tagalingo", ...patch }, true);
      expect(config).toMatchObject({ provider: "none", deliverable: false });
      expect(warnings).toHaveLength(1);
      expect(warnings[0]!.startsWith(`${name}:`)).toBe(true);
      expect(warnings[0]).not.toContain(KEY);
    }
  });

  it("needs a base URL for links: never the request's Host header, which a client could forge", () => {
    const { config, warnings } = emailFromEnv(resend, true);
    expect(config.provider).toBe("none");
    expect(warnings).toEqual(["APP_URL: required for account emails in production; account emails are off"]);
    const bad = emailFromEnv({ ...resend, FLY_APP_NAME: "tagalingo", APP_URL: "javascript:alert(1)" }, true);
    expect(bad.warnings).toEqual(["APP_URL: expected an http(s) URL; ignoring it"]);
    expect(bad.config.appUrl).toBe("https://tagalingo.fly.dev");
  });

  it("allows the console transport but never logs links in production, so it delivers nothing", () => {
    const { config } = emailFromEnv({ EMAIL_PROVIDER: "console" }, true);
    expect(config).toMatchObject({ provider: "console", deliverable: false, logLinks: false });
  });

  it("accepts the test outbox for e2e, linking to localhost, but never on a deployed app", () => {
    const ci = emailFromEnv(
      { EMAIL_PROVIDER: "test", EMAIL_OUTBOX_FILE: "/tmp/outbox.jsonl", PORT: "3300", E2E: "true" },
      true,
    );
    expect(ci.warnings).toEqual([]);
    expect(ci.config).toMatchObject({
      provider: "test",
      deliverable: true,
      outboxFile: "/tmp/outbox.jsonl",
      appUrl: "http://localhost:3300",
    });
    // A production build anywhere else needs the e2e flag too: the outbox file would hold working reset links.
    const anyHost = emailFromEnv({ EMAIL_PROVIDER: "test", EMAIL_OUTBOX_FILE: "/tmp/outbox.jsonl" }, true);
    expect(anyHost.config.provider).toBe("none");
    expect(anyHost.warnings).toEqual([
      'EMAIL_PROVIDER: "test" needs E2E=true in a production build; account emails are off',
    ]);
    expect(emailFromEnv({ EMAIL_PROVIDER: "test" }, false).config.provider).toBe("test");
    const deployed = emailFromEnv({ EMAIL_PROVIDER: "test", FLY_APP_NAME: "tagalingo", E2E: "true" }, true);
    expect(deployed.config.provider).toBe("none");
    expect(deployed.warnings).toEqual(['EMAIL_PROVIDER: "test" is ignored on a deployed app; account emails are off']);
  });

  it("warns about an unknown provider and falls back to the default", () => {
    const { config, warnings } = emailFromEnv({ EMAIL_PROVIDER: "sendgrid" }, true);
    expect(config.provider).toBe("none");
    expect(warnings).toEqual(['EMAIL_PROVIDER: expected "resend", "console" or "test"; ignoring it']);
    expect(emailFromEnv({ EMAIL_PROVIDER: "Resend", ...{ RESEND_API_KEY: KEY } }, false).config.provider).toBe("none");
  });
});
