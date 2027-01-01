/**
 * Auth.js route handlers (sign-in callbacks, session endpoint, CSRF).
 *
 * The session endpoint is checked against the database first: the JWT alone would keep returning the learner's name
 * and email for a session that a password reset ended (or for a deleted account), since the stored `sessionVersion`
 * is only compared in `getCurrentUser`. Such a session gets `null`, which is what Auth.js sends when signed out.
 */
import type { NextRequest } from "next/server";
import { handlers } from "@/auth";
import { getCurrentUser } from "@/server/session";

export async function GET(request: NextRequest): Promise<Response> {
  if (request.nextUrl.pathname.endsWith("/session") && !(await getCurrentUser())) return Response.json(null);
  return handlers.GET(request);
}

export const { POST } = handlers;
