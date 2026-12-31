import type { Metadata } from "next";
import Link from "next/link";
import { DemoButton, LoginForm } from "../auth-forms";

export const metadata: Metadata = { title: "Log in" };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  // A password reset ends every session and lands here, so the learner logs in with the new password.
  const { reset } = await searchParams;
  return (
    <div className="space-y-6">
      <h1 className="font-display text-4xl text-ink">Welcome back</h1>
      {reset === "1" && (
        <p
          role="status"
          className="rounded-2xl border-2 border-lagoon-bright bg-lagoon-soft px-4 py-3 font-bold text-ink"
        >
          Your password is changed. Log in with the new one.
        </p>
      )}
      <LoginForm />
      <div className="flex items-center gap-3 text-sm text-ink-soft">
        <span className="h-0.5 flex-1 bg-line" />
        or
        <span className="h-0.5 flex-1 bg-line" />
      </div>
      <DemoButton />
      <p className="text-center text-ink-soft">
        New here?{" "}
        <Link href="/signup" className="font-bold text-lagoon-fg underline-offset-4 hover:underline">
          Create an account
        </Link>
      </p>
    </div>
  );
}
