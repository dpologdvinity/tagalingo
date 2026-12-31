/** Forgot password: ask for a reset link. The answer is the same whether or not the address has an account. */
import type { Metadata } from "next";
import Link from "next/link";
import { ForgotPasswordForm } from "../account-email-forms";

export const metadata: Metadata = { title: "Forgot your password?" };

export default function ForgotPasswordPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-4xl text-ink">Forgot your password?</h1>
        <p className="mt-1 text-ink-soft">
          Enter the email you log in with and we’ll send you a link to choose a new one.
        </p>
      </div>
      <ForgotPasswordForm />
      <p className="text-center text-ink-soft">
        Remembered it?{" "}
        <Link href="/login" className="font-bold text-lagoon-fg underline-offset-4 hover:underline">
          Log in
        </Link>
      </p>
    </div>
  );
}
