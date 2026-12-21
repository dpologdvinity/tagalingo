/** Skill page: tips, grammar, flashcards, conversations and practice links. */
import type { Metadata, Route } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ConversationList } from "@/components/conversation-list";
import { LockIcon } from "@/components/icons";
import { PatternEntry } from "@/components/pattern-entry";
import { SpeakButton } from "@/components/speak-button";
import { ButtonLink, Card } from "@/components/ui";
import { VerbTableView } from "@/components/verb-sheet";
import { getSkillPage } from "@/server/course";
import { requireUser } from "@/server/session";
import { Flashcards } from "./flashcards";

export const metadata: Metadata = { title: "Skill" };

export default async function SkillPage({ params }: PageProps<"/skills/[slug]">) {
  const { slug } = await params;
  const user = await requireUser();
  const skill = await getSkillPage(user.id, slug);
  if (!skill) notFound();
  const playable = skill.state === "active" || skill.state === "complete";

  return (
    <div className="space-y-6">
      <Link href="/learn" className="font-bold text-lagoon hover:underline">
        Back to the path
      </Link>
      <header className="flex items-center gap-4">
        <span aria-hidden className="text-5xl">
          {skill.emoji}
        </span>
        <div>
          <h1 className="font-display text-4xl">{skill.title}</h1>
          <p className="text-ink-soft">
            {skill.description}. {skill.unitTitle}, {skill.completedLessons} of {skill.totalLessons} lessons done.
          </p>
        </div>
      </header>

      <div className="flex flex-wrap gap-3">
        {playable && skill.nextLessonId && (
          <ButtonLink href={`/lesson/${skill.nextLessonId}` as Route}>
            {skill.state === "complete" ? "Replay a lesson" : skill.completedLessons > 0 ? "Continue" : "Start lesson"}
          </ButtonLink>
        )}
        {skill.completedLessons > 0 && (
          <ButtonLink href={`/practice?skill=${skill.id}` as Route} variant="secondary">
            Practise this skill
          </ButtonLink>
        )}
        {skill.dialogues.length > 0 && (
          <ButtonLink href="#conversations" variant="secondary">
            Listen to conversations
          </ButtonLink>
        )}
      </div>

      {skill.tips.length > 0 && (
        <Card>
          <h2 className="mb-3 font-display text-2xl">Tips</h2>
          <ul className="space-y-3">
            {skill.tips.map((tip) => (
              <li key={tip} className="flex gap-3">
                <span aria-hidden className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full bg-mango" />
                <p className="leading-relaxed">{tip}</p>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {(skill.patterns.length > 0 || skill.verbTables.length > 0) && (
        <Card className="space-y-5">
          <h2 className="font-display text-2xl">Grammar</h2>
          {skill.patterns.map((p) =>
            p.card ? (
              <PatternEntry key={p.slug} slug={p.slug} title={p.title} card={p.card} label={p.label} headingLevel={3} />
            ) : (
              <p key={p.slug} className="text-ink-soft">
                <LockIcon size={18} className="mr-2 inline-block align-text-bottom" />
                <strong>{p.title}</strong> — finish the lesson to unlock it
              </p>
            ),
          )}
          {skill.verbTables.map((table) => (
            <section key={`${table.root}/${table.affix}`} aria-label={`${table.root} verb table`}>
              <VerbTableView table={table} />
            </section>
          ))}
        </Card>
      )}

      <Card>
        <h2 className="mb-3 font-display text-2xl">Words ({skill.words.length})</h2>
        <Flashcards words={skill.words} />
        <details className="mt-4">
          <summary className="cursor-pointer font-bold text-lagoon">Show all words</summary>
          <ul className="mt-3 divide-y divide-line">
            {skill.words.map((w) => (
              <li key={w.tl} className="flex items-center gap-3 py-2">
                <SpeakButton text={w.tl} size="sm" />
                <span aria-hidden className="w-7 text-xl">
                  {w.pic}
                </span>
                <strong lang="tl">{w.tl}</strong>
                <span className="text-ink-soft">{w.en}</span>
              </li>
            ))}
          </ul>
        </details>
      </Card>

      {skill.dialogues.length === 0 && skill.completedLessons === 0 && (
        <p className="rounded-3xl border-2 border-dashed border-line p-5 text-ink-soft">
          Finish a lesson here to unlock its conversation for listening and reading practice.
        </p>
      )}
      {skill.dialogues.length > 0 && (
        <Card>
          <h2 id="conversations" className="scroll-mt-24 font-display text-2xl">
            Conversations
          </h2>
          <p className="mb-4 mt-1 text-ink-soft">
            Listen first, then try to explain what happened before opening the transcript.
          </p>
          <ConversationList dialogues={skill.dialogues} />
        </Card>
      )}
    </div>
  );
}
