/**
 * Auth.js (v5) setup: email + password via the Credentials provider, JWT sessions.
 *
 * Passwords are hashed with bcrypt. A demo account (seeded) lets anyone try the app with one
 * click from the login page. The credential check and its rate limiting live in
 * `server/credentials.ts`.
 */
import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { authConfig } from "./auth.config";
import { authorizeCredentials } from "@/server/credentials";
import { requestClientIp } from "@/server/client-ip";

export const { handlers, auth, signIn, signOut } = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      credentials: { email: { label: "Email" }, password: { label: "Password", type: "password" } },
      async authorize(raw) {
        return authorizeCredentials(raw, await requestClientIp());
      },
    }),
  ],
});
