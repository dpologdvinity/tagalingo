/** The error screen shows a reference but never the error's message or stack. */
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import RootError from "@/app/error";
import AppError from "@/app/(app)/error";
import GlobalError from "@/app/global-error";

const secret = new Error("connect ECONNREFUSED db.internal:5432 password=hunter2") as Error & { digest?: string };
secret.digest = "1234567890";

describe.each([
  ["root error boundary", RootError],
  ["app error boundary", AppError],
  ["global error boundary", GlobalError],
])("%s", (_name, Boundary) => {
  const html = renderToStaticMarkup(createElement(Boundary, { error: secret, retry: vi.fn() }));

  it("offers a retry and shows the digest as a reference", () => {
    expect(html).toContain("Try again");
    expect(html).toContain("Reference: 1234567890");
  });

  it("leaks neither the message nor the stack", () => {
    expect(html).not.toContain("ECONNREFUSED");
    expect(html).not.toContain("hunter2");
  });
});

it("omits the reference when there is no digest", () => {
  const html = renderToStaticMarkup(createElement(RootError, { error: new Error("x"), retry: vi.fn() }));
  expect(html).not.toContain("Reference:");
});
