"use client";
/**
 * The skill path, drawn as a jeepney route: each unit opens with a painted route placard and its
 * skills are stops along a winding road. Tapping an open stop shows its lessons and a start button.
 * A finished unit offers its checkpoint and a Legendary run; once passed at Legendary, its stops turn
 * deep gold with a crown (white-on-deep-gold passes 4.5:1) and its placard says so.
 */
import type { Route } from "next";
import Link from "next/link";
import { useState } from "react";
import type { PathView } from "@/server/course";
import { CheckIcon, CrownIcon, LockIcon, StarIcon, TrophyIcon } from "@/components/icons";
import { buttonClass } from "@/components/ui";
import { CHECKPOINT_GEMS } from "@/lib/game/gems";
import { LEGENDARY_MAX_MISTAKES, LEGENDARY_XP } from "@/lib/game/legendary";

type Unit = PathView["units"][number];
type Skill = Unit["skills"][number];

/** Horizontal offsets (px) that make the road wind left and right. */
const WIND = [0, 56, 84, 56, 0, -56, -84, -56];
const ROW = 120;
const NODE = 76;

function RoutePlacard({ unit }: { unit: Unit }) {
  const started = unit.skills.some((s) => s.playedLessons > 0);
  // A darker wash (not a lighter one) keeps the white link text readable on every unit colour.
  const link = "rounded-xl bg-black/20 px-3 py-1.5 text-sm font-bold hover:bg-black/30";
  return (
    <header className="overflow-hidden rounded-3xl text-white shadow-press" style={{ background: unit.color }}>
      <div className="px-5 pb-4 pt-4">
        <p className="font-bold">Unit {unit.order}</p>
        <h2 className="font-display text-3xl leading-tight">{unit.title}</h2>
        <p className="mt-1 max-w-sm">{unit.subtitle}</p>
        {(unit.order === 1 ||
          started ||
          unit.jump ||
          unit.checkpoint === "crowned" ||
          unit.legendary === "legendary") && (
          <div className="mt-3 flex flex-wrap gap-2">
            {unit.legendary === "legendary" && (
              <span className="inline-flex items-center gap-1.5 rounded-xl bg-black/20 px-3 py-1.5 text-sm font-bold">
                <CrownIcon size={16} /> Legendary
              </span>
            )}
            {unit.checkpoint === "crowned" && (
              <span className="inline-flex items-center gap-1.5 rounded-xl bg-black/20 px-3 py-1.5 text-sm font-bold">
                <TrophyIcon size={16} /> Unit crowned
              </span>
            )}
            {unit.jump && (
              <Link href={`/test-out/${unit.id}` as Route} className={link}>
                Jump here?
              </Link>
            )}
            {unit.order === 1 && (
              <Link href="/guide" className={link}>
                Hear the sounds of Tagalog
              </Link>
            )}
            {started && (
              <Link href={`/practice?unit=${unit.id}` as Route} className={link}>
                Review this unit
              </Link>
            )}
          </div>
        )}
      </div>
      {/* Two-tone "chrome" stripe, a nod to hand-painted jeepney trim. */}
      <div aria-hidden className="flex h-3">
        <span className="flex-[3] bg-mango" />
        <span className="flex-1 bg-white/80" />
        <span className="flex-[2] bg-ink/25" />
      </div>
    </header>
  );
}

/** The checkpoint at the end of a unit: locked until its lessons are done, then a trophy to win. */
function Checkpoint({ unit }: { unit: Unit }) {
  if (unit.checkpoint === "unavailable") return null;
  const href = `/checkpoint/${unit.id}` as Route;
  if (unit.checkpoint === "locked")
    return (
      <p className="mx-auto flex max-w-sm items-center justify-center gap-2 rounded-2xl bg-seaglass px-4 py-3 text-center text-ink-soft">
        <LockIcon size={16} /> Unit checkpoint: finish every lesson in this unit to unlock it.
      </p>
    );
  const crowned = unit.checkpoint === "crowned";
  return (
    <section
      aria-label={`Unit ${unit.order} checkpoint`}
      className="mx-auto flex max-w-sm flex-col items-center gap-3 rounded-3xl border-2 border-mango bg-mango-soft p-5 text-center"
    >
      <span className="rounded-full bg-mango p-3 text-ink shadow-press-mango">
        <TrophyIcon size={32} />
      </span>
      <h3 className="font-display text-2xl">{crowned ? "Unit crowned" : "Unit checkpoint"}</h3>
      <p className="text-ink">
        {crowned
          ? "You passed this unit’s checkpoint."
          : `Pass it to crown this unit and earn ${CHECKPOINT_GEMS} gems.`}
      </p>
      <Link href={href} className={buttonClass(crowned ? "secondary" : "mango", "w-full")}>
        {crowned ? "Retake the checkpoint" : "Start the checkpoint"}
      </Link>
    </section>
  );
}

/** A finished unit's Legendary run: replay it with no hints and few mistakes; passing turns its stops gold. */
function Legendary({ unit }: { unit: Unit }) {
  if (unit.legendary !== "ready" && unit.legendary !== "legendary") return null;
  const passed = unit.legendary === "legendary";
  return (
    <section
      aria-label={`Unit ${unit.order} Legendary`}
      className="mx-auto flex max-w-sm flex-col items-center gap-3 rounded-3xl border-2 border-mango-deep bg-surface p-5 text-center"
    >
      <span className="rounded-full bg-mango-deep p-3 text-white shadow-press-mango">
        <CrownIcon size={32} />
      </span>
      <h3 className="font-display text-2xl">{passed ? "Legendary unit" : "Go Legendary"}</h3>
      <p className="text-ink">
        {passed
          ? "You passed this unit at Legendary. Play it again whenever you like."
          : `Replay the whole unit with no hints and up to ${LEGENDARY_MAX_MISTAKES} mistakes. Pass for ${LEGENDARY_XP} XP and a gold path.`}
      </p>
      <Link href={`/legendary/${unit.id}` as Route} className={buttonClass(passed ? "secondary" : "primary", "w-full")}>
        {passed ? "Play Legendary again" : "Start Legendary"}
      </Link>
    </section>
  );
}

function Road({ count }: { count: number }) {
  const width = 320;
  const cx = width / 2;
  const points = Array.from({ length: count }, (_, i) => ({ x: cx + WIND[i % WIND.length], y: i * ROW + NODE / 2 }));
  const d = points.reduce((acc, p, i) => {
    if (i === 0) return `M ${p.x} ${p.y}`;
    const prev = points[i - 1];
    const midY = (prev.y + p.y) / 2;
    return `${acc} C ${prev.x} ${midY}, ${p.x} ${midY}, ${p.x} ${p.y}`;
  }, "");
  return (
    <svg
      aria-hidden
      className="pointer-events-none absolute left-1/2 top-0 -translate-x-1/2"
      width={width}
      height={(count - 1) * ROW + NODE}
    >
      <path d={d} stroke="var(--color-line)" strokeWidth="22" fill="none" strokeLinecap="round" />
      <path d={d} stroke="white" strokeWidth="3" strokeDasharray="10 12" fill="none" strokeLinecap="round" />
    </svg>
  );
}

function nodeStyle(state: Skill["state"], legendary: boolean) {
  if (legendary) return "bg-mango-deep text-white shadow-press-mango ring-4 ring-mango";
  switch (state) {
    case "complete":
      return "bg-mango text-ink-on-fill shadow-press-mango";
    case "active":
      return "bg-lagoon-bright text-white shadow-press-lagoon ring-8 ring-lagoon-bright/20";
    case "coming_soon":
      return "border-4 border-dashed border-line bg-surface text-ink-soft";
    default:
      return "bg-line text-ink-soft shadow-press";
  }
}

function stateLabel(skill: Skill, legendary = false) {
  if (legendary) return "Legendary";
  switch (skill.state) {
    case "complete":
      return "Complete";
    case "active":
      return `Lesson ${Math.min(skill.completedLessons + 1, skill.totalLessons)} of ${skill.totalLessons}`;
    case "coming_soon":
      return "In review: lessons coming soon";
    default:
      return "Locked: finish the stop before this one";
  }
}

function Stop({
  skill,
  index,
  open,
  onToggle,
  legendary,
}: {
  skill: Skill;
  index: number;
  open: boolean;
  onToggle: () => void;
  /** The stop is complete and its unit was passed at Legendary. */
  legendary: boolean;
}) {
  const offset = WIND[index % WIND.length];
  const playable = skill.state === "active" || skill.state === "complete";
  return (
    <li className="relative flex flex-col items-center" style={{ height: open ? undefined : ROW, minHeight: ROW }}>
      <div style={{ transform: `translateX(${offset}px)` }} className="relative flex flex-col items-center">
        {skill.state === "active" && !open && (
          // Sits beside the node, on the side facing the centre of the road, so it never covers a label.
          <span
            className={`absolute whitespace-nowrap rounded-xl border-2 border-line bg-surface px-3 py-1 font-display text-lagoon-fg ${
              offset > 0 ? "right-full mr-3" : "left-full ml-3"
            }`}
            style={{ top: NODE / 2 - 18 }}
          >
            Tara na!
          </span>
        )}
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          aria-label={`${skill.title}: ${stateLabel(skill, legendary)}`}
          className={`relative flex items-center justify-center rounded-full text-3xl transition-transform active:translate-y-[3px] ${nodeStyle(skill.state, legendary)}`}
          style={{ width: NODE, height: NODE }}
        >
          <span aria-hidden className={skill.state === "locked" ? "opacity-40 grayscale" : ""}>
            {skill.emoji}
          </span>
          {skill.state === "complete" && (
            <span className="absolute -bottom-1 -right-1 rounded-full bg-surface p-0.5 text-mango-fg">
              {legendary ? <CrownIcon size={22} /> : <StarIcon size={22} />}
            </span>
          )}
          {skill.state === "locked" && (
            <span className="absolute -bottom-1 -right-1 rounded-full bg-surface p-1 text-ink-soft">
              <LockIcon size={16} />
            </span>
          )}
        </button>
        <span className="mt-2 font-bold">{skill.title}</span>
      </div>

      {open && (
        <div className="relative z-10 mt-3 mb-6 w-full max-w-sm rounded-3xl border-2 border-line bg-surface p-5 shadow-press">
          <h3 className="font-display text-2xl">
            {skill.emoji} {skill.title}
          </h3>
          <p className="text-ink-soft">{skill.description}</p>
          {skill.patterns.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-bold text-ink-soft">Grammar</span>
              <ul aria-label="Grammar patterns" className="flex flex-wrap gap-1.5">
                {skill.patterns.map((title) => (
                  <li
                    key={title}
                    className="rounded-full border-2 border-mango bg-mango-soft px-2.5 py-0.5 text-sm font-bold text-mango-fg"
                  >
                    {title}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <ol className="my-4 space-y-1.5">
            {skill.lessons.map((l, i) => (
              <li key={l.id} className="flex items-center gap-2">
                <span
                  className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${
                    l.state === "complete"
                      ? "bg-mango text-ink-on-fill"
                      : l.state === "active"
                        ? "bg-lagoon-bright text-white"
                        : "bg-line text-ink-soft"
                  }`}
                >
                  {l.state === "complete" ? <CheckIcon size={14} /> : i + 1}
                </span>
                <span className={l.state === "locked" ? "text-ink-soft" : "font-bold"}>{l.title}</span>
              </li>
            ))}
          </ol>
          {playable && skill.nextLessonId ? (
            <Link href={`/lesson/${skill.nextLessonId}`} className={buttonClass("primary", "w-full")}>
              {skill.state === "complete"
                ? "Replay a lesson"
                : skill.completedLessons > 0
                  ? "Continue"
                  : "Start lesson"}
            </Link>
          ) : (
            <p className="rounded-2xl bg-seaglass px-4 py-3 text-ink-soft">{stateLabel(skill)}</p>
          )}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Link href={`/skills/${skill.slug}`} className={buttonClass("secondary", "px-3 text-sm")}>
              Tips &amp; words
            </Link>
            {skill.playedLessons > 0 ? (
              <Link href={`/practice?skill=${skill.id}` as Route} className={buttonClass("secondary", "px-3 text-sm")}>
                Practise
              </Link>
            ) : (
              <span className={buttonClass("secondary", "px-3 text-sm opacity-50")} aria-disabled>
                Practise
              </span>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

export function SkillPath({ path }: { path: PathView }) {
  const firstActive = path.units.flatMap((u) => u.skills).find((s) => s.state === "active")?.id ?? null;
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <div className="space-y-10">
      {path.units.map((unit) => (
        <section key={unit.id} aria-labelledby={`unit-${unit.id}`} className="space-y-10">
          <div id={`unit-${unit.id}`}>
            <RoutePlacard unit={unit} />
          </div>
          <div className="relative pt-8">
            <Road count={unit.skills.length} />
            <ol className="relative">
              {unit.skills.map((skill, i) => (
                <Stop
                  key={skill.id}
                  skill={skill}
                  index={i}
                  open={openId === skill.id}
                  onToggle={() => setOpenId((cur) => (cur === skill.id ? null : skill.id))}
                  // A unit that gained lessons after its pass shows those stops as usual until they're done.
                  legendary={unit.legendary === "legendary" && skill.state === "complete"}
                />
              ))}
            </ol>
          </div>
          <Checkpoint unit={unit} />
          <Legendary unit={unit} />
        </section>
      ))}
      {firstActive === null && path.units.length > 0 && (
        <p className="text-center text-ink-soft">
          You’ve reached the end of the road for now. New stops are in review.
        </p>
      )}
    </div>
  );
}
