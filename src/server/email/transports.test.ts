import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EmailMessage } from "@/lib/email/messages";
import { createConsoleTransport } from "./console";
import { createResendTransport } from "./resend";
import { clearTestOutbox, createTestTransport, testOutbox } from "./test-outbox";

const link = "http://localhost:3000/reset-password?token=sel.secret";
const message: EmailMessage = {
  to: "maria@example.com",
  subject: "Reset your Tagalingo password",
  text: `Choose a new password:\n${link}`,
  html: `<a href="${link}">Choose</a>`,
};

describe("console transport", () => {
  it("prints the whole message, link included, in development", async () => {
    const log = { info: vi.fn() };
    await createConsoleTransport({ logLinks: true, log }).send(message);
    expect(log.info.mock.calls.flat().join("\n")).toContain(link);
  });

  it("in production logs only a redacted summary: no link, no body, no full address", async () => {
    const log = { info: vi.fn() };
    await createConsoleTransport({ logLinks: false, log }).send(message);
    const logged = log.info.mock.calls.flat().join("\n");
    expect(logged).toContain("m***@example.com");
    expect(logged).toContain(message.subject);
    expect(logged).not.toMatch(/token|secret|maria@/);
  });
});

describe("test outbox", () => {
  let dir: string | undefined;
  afterEach(() => {
    clearTestOutbox();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("keeps sent messages in memory, newest last", async () => {
    const transport = createTestTransport({});
    await transport.send(message);
    await transport.send({ ...message, to: "jo@example.com" });
    expect(testOutbox().map((m) => m.to)).toEqual(["maria@example.com", "jo@example.com"]);
    clearTestOutbox();
    expect(testOutbox()).toEqual([]);
  });

  it("mirrors each message to a JSON-lines file for the e2e suite, which runs in another process", async () => {
    dir = mkdtempSync(path.join(tmpdir(), "outbox-"));
    const file = path.join(dir, "outbox.jsonl");
    await createTestTransport({ outboxFile: file }).send(message);
    const lines = readFileSync(file, "utf8").trim().split("\n");
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({ to: message.to, subject: message.subject, text: message.text });
  });
});

describe("Resend transport", () => {
  const config = { apiKey: "re_test_key", from: "Tagalingo <hello@tagalingo.app>" };

  it("posts the message to the Resend API with the key as a bearer token", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ id: "e1" }), { status: 200 }));
    await createResendTransport({ ...config, fetch }).send(message);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer re_test_key");
    expect(JSON.parse(String(init.body))).toEqual({
      from: config.from,
      to: [message.to],
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
  });

  it("throws on a failed request with the status only, never the key or the message", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ message: `echo ${link}` }), { status: 422 }));
    const error = await createResendTransport({ ...config, fetch })
      .send(message)
      .then(
        () => null,
        (e: unknown) => e as Error,
      );
    expect(error?.message).toBe("Resend answered 422");
    expect(error?.message).not.toMatch(/re_test_key|token/);
  });
});
