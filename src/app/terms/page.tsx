/** Terms of use (draft). Plain-English summary of how Tagalingo may be used; see the privacy policy for data. */
import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage, Section } from "@/components/legal-page";

export const metadata: Metadata = { title: "Terms of use" };

const list = "list-disc space-y-1 pl-6";

export default function TermsPage() {
  return (
    <LegalPage title="Terms of use">
      <p>
        By creating an account or using Tagalingo you agree to these terms. If you don’t agree, please don’t use the
        service.
      </p>

      <Section title="The service">
        <p>
          Tagalingo is a free web app with short Tagalog lessons, practice, a weekly league and a chat partner. It is an
          independent project and may change, pause or stop at any time.
        </p>
      </Section>

      <Section title="Your account">
        <ul className={list}>
          <li>
            Give a real email address and keep your password to yourself. You are responsible for what happens under
            your account.
          </li>
          <li>You must be at least 13 years old.</li>
          <li>One person per account. The shared demo account is for trying the app and may be reset at any time.</li>
        </ul>
      </Section>

      <Section title="Acceptable use">
        <p>Please don’t:</p>
        <ul className={list}>
          <li>use a name, or chat messages, that are abusive, hateful or illegal;</li>
          <li>try to break into the service, other accounts or the database, or overload the service;</li>
          <li>use scripts to cheat the league or to get lessons, audio or chat replies at scale;</li>
          <li>copy the course content in bulk.</li>
        </ul>
        <p>We may remove names or content, limit use, or suspend accounts that break these rules.</p>
      </Section>

      <Section title="What you write">
        <p>
          Your name and the messages you type to Tala are yours. You let us process them only to run the service, as
          described in the{" "}
          <Link href="/privacy" className="font-bold text-lagoon-fg underline">
            privacy policy
          </Link>
          . Your name is shown to other learners in the weekly league.
        </p>
      </Section>

      <Section title="Mistakes in the content">
        <p>
          Lessons are reviewed, but some were drafted with the help of AI, and Tala, the chat tutor, is an AI. Either
          can be wrong or unnatural, and Tala’s corrections are suggestions. For anything important, such as legal,
          medical or official documents, check with a fluent speaker.
        </p>
      </Section>

      <Section title="No warranty">
        <p>
          Tagalingo is provided “as is” and “as available”, without promises that it will be accurate, uninterrupted or
          error-free, or that your streak, XP or gems will be kept.
        </p>
      </Section>

      <Section title="Limit of liability">
        <p>
          To the extent the law allows, we are not liable for indirect or consequential losses, or for lost progress,
          arising from your use of the service. Nothing here limits liability that cannot legally be limited.
        </p>
      </Section>

      <Section title="Ending things">
        <p>
          You can stop using Tagalingo at any time and delete your account yourself from your profile page (see the
          privacy policy). We can suspend or close accounts that break these terms or if we shut the service down.
        </p>
      </Section>

      <Section title="Changes and law">
        <p>
          We may update these terms and will change the date above when we do. Continuing to use Tagalingo means you
          accept the new version. These terms are governed by the laws of [jurisdiction].
        </p>
      </Section>

      <Section title="Contact">
        <p>[contact email]</p>
      </Section>
    </LegalPage>
  );
}
