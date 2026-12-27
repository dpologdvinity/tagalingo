/** The route gate: legal pages must be reachable signed out, app pages must not. */
import { describe, expect, it } from "vitest";
import { authConfig } from "./auth.config";

const authorized = (pathname: string, signedIn: boolean) =>
  authConfig.callbacks.authorized({
    auth: signedIn ? ({ user: { id: "u1" } } as never) : null,
    request: { nextUrl: { pathname } } as never,
  });

describe("authorized", () => {
  it.each(["/", "/login", "/signup", "/privacy", "/terms"])("lets signed-out visitors see %s", (path) => {
    expect(authorized(path, false)).toBe(true);
  });

  it.each(["/learn", "/profile", "/privacy/x", "/anything-else"])("sends signed-out visitors away from %s", (path) => {
    expect(authorized(path, false)).toBe(false);
  });

  it("lets signed-in learners through", () => {
    expect(authorized("/learn", true)).toBe(true);
  });
});
