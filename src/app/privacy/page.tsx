/**
 * Privacy policy (draft). Every statement here was checked against the code: the schema in
 * prisma/schema.prisma, src/auth.ts, src/app/actions/chat.ts, src/app/actions/account.ts, src/server/account.ts,
 * src/server/export.ts, src/app/api/tts/route.ts, public/sw.js and src/lib/speech. Update it in the same change that alters what is stored or sent.
 */
import type { Metadata } from "next";
import { LegalPage, Section } from "@/components/legal-page";

export const metadata: Metadata = { title: "Privacy policy" };

const list = "list-disc space-y-1 pl-6";

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy policy">
      <p>
        Tagalingo is a small independent project for learning Tagalog. This page says what we keep about you, why, who
        else sees it, and how to get it removed.
      </p>

      <Section title="What we collect">
        <ul className={list}>
          <li>
            <strong>Account:</strong> your name (whatever you enter, up to 40 characters), your email address and a
            password. We store only a salted bcrypt hash of the password, never the password itself.
          </li>
          <li>
            <strong>Settings:</strong> your daily XP goal, your timezone, whether sound effects play, your colour theme
            (light, dark or match your device) and whether your profile is private. Your browser tells us the timezone
            when you sign up, so streaks count days where you live.
          </li>
          <li>
            <strong>Learning record:</strong> lessons started and finished, each answer you gave and whether it was
            right, XP, hearts, streak, gems and what you spent them on, your spaced-review and grammar progress, and the
            days you were active.
          </li>
          <li>
            <strong>Leaderboard:</strong> your name, avatar colour and this week’s XP are visible to other signed-in
            learners in the weekly league. Your email is never shown to them.
          </li>
          <li>
            <strong>Username and public profile:</strong> every account has a username (made from your name when you
            sign up; you can change it). Any signed-in learner can open your profile and see your name, username, the
            month you joined, your streak, total XP, league tier, a few achievements, and who follows you and whom you
            follow. Followers also see in their activity feed when you unlock an achievement or are promoted in the
            league. Your email, timezone and settings are never shown. Turn on <strong>Private profile</strong> in your
            settings to show only your name and username on your profile, and to be left out of search, follower lists,
            friends leagues and activity feeds. Your name and weekly XP still appear in the weekly league you are in. We
            keep who follows whom, and any report a learner sends about a profile (who sent it, which profile and the
            reason they chose), so we can look into abuse.
          </li>
          <li>
            <strong>Chat with Tala:</strong> the conversation stays in your browser. We do not save it. Each message is
            processed to produce a reply (see “Who else handles it”).
          </li>
          <li>
            <strong>Technical data:</strong> to slow down password guessing and sign-up abuse we keep counters per IP
            address (log-in and sign-up attempts) and per email address (log-in attempts, including emails typed by
            someone else). Each counter is deleted automatically about a day after its last use. Our hosting provider’s
            ordinary server logs may also include IP addresses.
          </li>
        </ul>
        <p>
          If you install Tagalingo as an app or visit it in a supporting browser, the browser keeps a small offline page
          and the app’s own script and style files on your device so the app loads faster and can tell you when you are
          offline. That copy holds no personal data, and pages with your progress are never stored there.
        </p>
        <p>
          We do not run advertising or analytics scripts, and we do not sell your data. We never receive audio from your
          microphone: if your browser offers speech recognition, it handles the audio itself. In speaking exercises we
          store the text your browser recognised, as your answer; dictated chat messages are handled like typed ones.
        </p>
      </Section>

      <Section title="Cookies">
        <p>
          We set only the cookies that keep you signed in and protect the login form (the Auth.js session, CSRF and
          callback cookies). The session cookie lasts up to 30 days. We use no tracking or advertising cookies, so there
          is no cookie banner.
        </p>
      </Section>

      <Section title="Why we use it">
        <p>
          To run the app: sign you in, save your progress, keep your streak, rank the weekly league, let learners find
          and follow each other, protect the service from abuse and fix problems. We do not use your data for anything
          else.
        </p>
      </Section>

      <Section title="Who else handles it">
        <ul className={list}>
          <li>
            <strong>Our hosting and database provider (Fly.io)</strong> runs the app and stores the database. These
            providers, Anthropic and Google may process data in countries other than your own.
          </li>
          <li>
            <strong>Anthropic (only if the Tala chat tutor or Claude explanations are switched on):</strong> your chat
            messages and name are sent to Anthropic’s Claude to write each reply. When you press Explain, the exercise
            and your answer (never your name or email) are sent to write the explanation. The explanation is saved, so
            the same answer isn’t sent again; it may quote your answer, and anyone who gives that same answer can be
            shown it. Don’t share anything private in chat.
          </li>
          <li>
            <strong>Google Cloud Text-to-Speech (only if server audio is switched on):</strong> the text to be spoken is
            sent to Google to make the audio: lesson phrases, and Tala’s chat replies when you press play. A reply can
            contain your name or repeat what you wrote. Your email and password are never sent. Without it, your
            browser’s own voices are used.
          </li>
          <li>
            <strong>Your browser’s speech recognition:</strong> when you use a speaking exercise and your browser
            supports it, your browser (for example Chrome, through Google) may send your voice to its own service. That
            is between you and your browser; it does not pass through us.
          </li>
        </ul>
        <p>
          The demo account is shared: its name and progress are visible to anyone else who uses it. Don’t put personal
          information in it.
        </p>
        <p>We do not share your data with anyone else, except where the law requires it.</p>
      </Section>

      <Section title="How long we keep it">
        <p>
          We keep your account and learning record until you delete the account. Rate-limit counters are deleted about a
          day after last use, or sooner when you delete your account. Saved Claude explanations of your answers are
          deleted about 90 days after they were last written, or sooner when you delete your account.
        </p>
      </Section>

      <Section title="Deleting your account and your rights">
        <p>
          <strong>Delete it yourself:</strong> on your profile page, open “Delete account” under “Your data”, type
          DELETE (or your email) and confirm. We then permanently delete your account and everything linked to it: your
          name, email, password hash, settings, learning record, answers, XP, gems, achievements, streaks, league
          places, who you follow and who follows you, saved explanations of your answers, and the rate-limit counters
          kept for your email address. It cannot be undone and you are signed out straight away. Two things stay,
          without your name: a report you sent about another profile (we keep the report so we can act on it, but it no
          longer says who sent it), and the course content you reviewed or generated. Counters kept per IP address
          expire by themselves about a day after last use, and our hosting provider’s own server logs follow its
          retention.
        </p>
        <p>
          <strong>Get a copy:</strong> on the same page, “Download my data” gives you one JSON file with your profile,
          settings, learning record, answers, saved explanations of your answers, XP and gem history, achievements,
          league history, the reports you sent and the public profiles you follow and who follow you. Followers and
          people you follow who have private profiles are counted but not named.
        </p>
        <p>
          You can also edit your name, username, goal, timezone and theme yourself on your profile page. To ask for a
          correction we cannot make there, email [contact email].
        </p>
      </Section>

      <Section title="Children">
        <p>
          Tagalingo is not directed at children under 13, and we do not knowingly collect their data. If you think a
          child has signed up, email us and we will remove the account.
        </p>
      </Section>

      <Section title="Changes">
        <p>
          If we change this policy in a way that matters, we will update the date above and, where we can, tell you in
          the app.
        </p>
      </Section>

      <Section title="Contact">
        <p>Questions or requests: [contact email].</p>
      </Section>
    </LegalPage>
  );
}
