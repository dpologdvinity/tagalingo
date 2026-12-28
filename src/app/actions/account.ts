"use server";
/**
 * Delete-my-account server action. The learner confirms by typing DELETE or their email; the account and all
 * its rows are removed (see `server/account`), the session is ended and they land on the home page with a notice.
 */
import { signOut } from "@/auth";
import { confirmsDeletion } from "@/lib/account";
import { DEMO_ACCOUNT } from "@/lib/demo";
import { RATE_LIMITS, accountDeleteKey, limitMessage } from "@/lib/rate-limit";
import { deleteAccount } from "@/server/account";
import { consume } from "@/server/rate-limit-db";
import { getCurrentUser } from "@/server/session";

export type DeleteAccountState = { error?: string } | undefined;

export async function deleteAccountAction(_: DeleteAccountState, form: FormData): Promise<DeleteAccountState> {
  const user = await getCurrentUser();
  if (!user) return { error: "Your session has ended. Log in again." };
  // The demo account is shared by everyone who tries the app; deleting it would end the demo for all of them.
  if (user.email === DEMO_ACCOUNT.email) return { error: "The shared demo account can’t be deleted." };
  // Counted before the check, so a wrong confirmation uses up an attempt too.
  const limit = await consume(accountDeleteKey(user.id), RATE_LIMITS.accountDelete);
  if (!limit.allowed) return { error: limitMessage(limit.retryAfterSeconds) };
  if (!confirmsDeletion(String(form.get("confirm") ?? ""), user.email))
    return { error: "Type DELETE or your email address exactly to confirm." };
  await deleteAccount(user);
  // Ends the session cookie and redirects (it throws, so nothing after it runs).
  await signOut({ redirectTo: "/?deleted=1" });
}
