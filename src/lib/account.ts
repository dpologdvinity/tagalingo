/** Rules for deleting an account that need no database. */

/** The word a learner may type instead of their email to confirm deleting their account. */
export const DELETE_CONFIRMATION_WORD = "DELETE";

/** True when `typed` is the confirmation word, or the account's email (ignoring case and padding). */
export function confirmsDeletion(typed: string, email: string): boolean {
  const t = typed.trim();
  return t === DELETE_CONFIRMATION_WORD || (t !== "" && t.toLowerCase() === email.trim().toLowerCase());
}
