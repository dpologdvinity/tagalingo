/**
 * Unit tests for the reminder handlers in `public/sw.js`, run in a VM with a stand-in worker global: a push shows
 * the notification it describes, a malformed one still shows a generic reminder, and a click only ever opens a
 * same-origin page. (Playwright's headless Chromium has no notifications, so the e2e test can't reach these.)
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";

type Listener = (event: Record<string, unknown>) => void;

type FakeWindow = { url: string; navigate: ReturnType<typeof vi.fn>; focus?: ReturnType<typeof vi.fn> };

function loadWorker({ windows = [] as FakeWindow[] } = {}) {
  const listeners = new Map<string, Listener>();
  const showNotification = vi.fn(async () => undefined);
  const openWindow = vi.fn(async () => null);
  const self = {
    location: { href: "https://tagalingo.example/sw.js?v=1", origin: "https://tagalingo.example" },
    addEventListener: (type: string, fn: Listener) => listeners.set(type, fn),
    registration: { showNotification },
    clients: { matchAll: vi.fn(async () => windows), openWindow, claim: vi.fn() },
  };
  const source = readFileSync(path.resolve(__dirname, "../../public/sw.js"), "utf8");
  vm.runInNewContext(source, { self, URL, caches: {}, fetch: vi.fn(), Request, Response, Set, Promise });

  /** Dispatch `type` and wait for the work the handler passed to `waitUntil`. */
  async function dispatch(type: string, event: Record<string, unknown>) {
    let work: Promise<unknown> = Promise.resolve();
    listeners.get(type)!({ ...event, waitUntil: (p: Promise<unknown>) => (work = p) });
    await work;
  }
  return { dispatch, showNotification, openWindow };
}

const pushOf = (data: unknown) => ({
  data: {
    json: () => {
      if (typeof data === "string") throw new SyntaxError("not JSON");
      return data;
    },
  },
});

describe("service worker push", () => {
  it("shows the reminder it was sent", async () => {
    const sw = loadWorker();
    await sw.dispatch(
      "push",
      pushOf({ title: "Tara, mag-aral tayo!", body: "Let’s study!", url: "/learn", tag: "daily-reminder" }),
    );
    expect(sw.showNotification).toHaveBeenCalledWith("Tara, mag-aral tayo!", {
      body: "Let’s study!",
      icon: "/icons/icon-192.png",
      tag: "daily-reminder",
      data: { url: "/learn" },
    });
  });

  it("shows a generic reminder for a payload it can't read", async () => {
    const sw = loadWorker();
    await sw.dispatch("push", pushOf("garbage"));
    await sw.dispatch("push", { data: null });
    expect(sw.showNotification).toHaveBeenCalledTimes(2);
    expect(sw.showNotification).toHaveBeenLastCalledWith(
      "Tagalingo",
      expect.objectContaining({ data: { url: "/learn" } }),
    );
  });

  it("never keeps a link to another site", async () => {
    const sw = loadWorker();
    for (const url of ["https://evil.example/", "//evil.example/x", "/\\evil.example", "javascript:alert(1)", 42]) {
      await sw.dispatch("push", pushOf({ title: "t", body: "b", url }));
      expect(sw.showNotification).toHaveBeenLastCalledWith("t", expect.objectContaining({ data: { url: "/learn" } }));
    }
  });
});

describe("service worker notification click", () => {
  const click = (url: unknown) => ({ notification: { close: vi.fn(), data: { url } } });

  it("opens the reminder's page when no Tagalingo window is open", async () => {
    const sw = loadWorker();
    await sw.dispatch("notificationclick", click("/learn"));
    expect(sw.openWindow).toHaveBeenCalledWith("https://tagalingo.example/learn");
  });

  it("brings an open window to the reminder's page instead, focusing it first", async () => {
    const order: string[] = [];
    const focus = vi.fn(async () => void order.push("focus"));
    const navigate = vi.fn(async () => void order.push("navigate"));
    const sw = loadWorker({ windows: [{ url: "https://tagalingo.example/profile", navigate, focus }] });
    await sw.dispatch("notificationclick", click("/learn"));
    expect(navigate).toHaveBeenCalledWith("https://tagalingo.example/learn");
    // Focus first: the browser's permission to focus from a click is short-lived.
    expect(order).toEqual(["focus", "navigate"]);
    expect(sw.openWindow).not.toHaveBeenCalled();
  });

  it("only focuses a window already on the path or in a lesson, so a lesson in progress isn't lost", async () => {
    for (const url of ["https://tagalingo.example/learn", "https://tagalingo.example/lesson/abc"]) {
      const focus = vi.fn(async () => undefined);
      const navigate = vi.fn(async () => undefined);
      const other = { url: "https://tagalingo.example/profile", navigate: vi.fn(), focus: vi.fn() };
      const sw = loadWorker({ windows: [other, { url, navigate, focus }] });
      await sw.dispatch("notificationclick", click("/learn"));
      expect(focus).toHaveBeenCalled();
      expect(navigate).not.toHaveBeenCalled();
      expect(other.navigate).not.toHaveBeenCalled();
      expect(sw.openWindow).not.toHaveBeenCalled();
    }
  });

  it("opens a window when the open one can't be navigated, and stays on this site", async () => {
    const navigate = vi.fn(async () => {
      throw new TypeError("not controlled");
    });
    const sw = loadWorker({
      windows: [{ url: "https://tagalingo.example/", navigate, focus: vi.fn(async () => undefined) }],
    });
    await sw.dispatch("notificationclick", click("https://evil.example/"));
    expect(sw.openWindow).toHaveBeenCalledWith("https://tagalingo.example/learn");
  });
});
