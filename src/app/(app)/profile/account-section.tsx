/**
 * Account section of the profile page: download a copy of your data, or delete the account.
 * The export is a plain link to a route handler; deletion is a two-step form (a disclosure, then a typed confirmation).
 */
import { DeleteAccountForm } from "./delete-account-form";

export function AccountSection({ email, isDemo }: { email: string; isDemo: boolean }) {
  return (
    <section aria-labelledby="account-heading" className="rounded-3xl border-2 border-line bg-surface p-5">
      <h2 id="account-heading" className="mb-4 font-display text-2xl">
        Your data
      </h2>
      <div className="space-y-5">
        <div>
          <p className="mb-2 text-ink-soft">
            Download everything we keep about you (profile, settings, answers, XP, gems, achievements, follows) as one
            JSON file.
          </p>
          {/* A download, not a page: a normal link, so no client-side navigation is tried. */}
          <a
            href="/api/export"
            download
            className="inline-block font-bold text-lagoon-fg underline underline-offset-2 hover:no-underline"
          >
            Download my data
          </a>
        </div>
        <DeleteAccountForm email={email} isDemo={isDemo} />
      </div>
    </section>
  );
}
