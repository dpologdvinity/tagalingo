/**
 * Augments Auth.js types with what we store in the JWT: the user id, and the `sessionVersion` the session signed in
 * with (`sv`), which `server/session.ts` compares with the stored one so a password reset ends older sessions.
 */
import type { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    user: { id: string } & DefaultSession["user"];
    sv?: number;
  }

  interface User {
    sv?: number;
  }
}

declare module "@auth/core/jwt" {
  interface JWT {
    uid?: string;
    sv?: number;
  }
}
