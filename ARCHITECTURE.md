# Architecture

Tagalingo is a single Next.js 16 (App Router) application backed by Postgres. There is no
separate API service: pages are React Server Components that read from Prisma, and every
mutation is a server action.

```
Browser ──► proxy.ts (session cookie check) ──► Server Components (pages) ──► src/server/* ──► Prisma ──► Postgres
   │                                                                              ▲
   └── client components (lesson player, studio controls) ──► server actions ─────┘
                                                              src/app/actions/*
```

## Module boundaries

| Path                            | Responsibility                                                                                                                       | May import                                                         |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `src/lib/game/*`                | Pure game rules: grading, hearts, streaks, friend streaks, gems, shop, quests, monthly challenge, league, path, XP, stories. No I/O. | `lib/grammar` (pure, for grading), `lib/content` (story types)     |
| `src/lib/content/*`             | Exercise and story schemas + lint, course loader, generators (Claude/stub), client-safe views, story glosses, file⇄DB persistence    | `lib/game`, `lib/grammar`, `lib/color`, `lib/random`, Prisma types |
| `src/lib/social/*`              | Pure social rules: usernames, the abuse blocklist, the activity feed. No I/O.                                                        | nothing app-specific (feed reads the achievement catalogue)        |
| `src/lib/explain/*`             | Pure "Explain my answer": word diff, verb-form contrast, function-word glosses, facts and the rule-based text; the Claude writer     | `lib/game` (grading), `lib/grammar`, `lib/content` types           |
| `src/lib/reminders/*`           | Daily reminders: due rule, copy, subscription check (SSRF guard), VAPID env; the sender run (takes Prisma) and web-push adapter      | `lib/game` (streaks), Prisma types, `web-push` (adapter)           |
| `src/lib/email/*`               | Account emails: transport choice from the env (`config`), the message copy (text plus simple HTML), the banner cookie. No I/O.       | nothing app-specific                                               |
| `src/lib/grammar/*`             | Pure grammar engine: verb morphology, word analysis, vocabulary and drill checks, the `verbs.json` file format, chat tokeniser       | `lib/content` (course types, helpers)                              |
| `src/lib/color.ts`, `random.ts` | Pure helpers: WCAG contrast and accessible avatar colours; seeded shuffles. No I/O.                                                  | nothing app-specific                                               |
| `src/lib/db.ts`, `env.ts`       | Lazy Prisma client, validated env with dev defaults                                                                                  | —                                                                  |
| `src/server/*`                  | Use-cases that combine rules with the database (`server-only`): lessons, path, grammar progress, learner stats, leaderboard, studio  | `lib/*`                                                            |
| `src/app/actions/*`             | Server actions: validate input, re-check the session/role, call `src/server`, revalidate paths                                       | `server/*`, `lib/*`                                                |
| `src/app/**/page.tsx`           | Server-rendered screens                                                                                                              | `server/*`, components                                             |
| `src/components/*`              | Shared UI (Tala mascot, icons, buttons, stats widgets, navigation)                                                                   | `lib/*` types, `lib/color`                                         |
| `prisma/`, `scripts/`           | Schema, migrations, seed, content CLIs (plain Node; construct their own Prisma client)                                               | `lib/*`                                                            |

The rules in `src/lib/game` are deliberately pure functions with unit tests; everything that
touches the database is covered by integration tests (`*.int.test.ts`) and Playwright.

## Data model

See `prisma/schema.prisma` (commented) and PLAN.md. In short: `Course → Unit → Skill → Lesson →
Exercise`, with `Word` rows hanging off `Skill`. Learner state is `User` (hearts, streak, goal),
`LessonAttempt` + `AttemptAnswer` (one play-through), `LessonProgress` (unlocks), `XpEvent`
(weekly XP and history) and `DailyActivity` (per-day XP for the goal ring and calendar, and
`goalMet`, stamped when the day's goal was reached). `MonthlyBadge` and `FriendStreak` are described under
[Monthly challenges and friend streaks](#monthly-challenges-and-friend-streaks).

Rewards add `User.gems` (a cached balance), `User.streakFreezes` and `User.streakBrokenOn`, plus
two tables: `GemTransaction` (the append-only ledger: amount, reason, an idempotency `sourceKey`
unique per learner, the local `day`, and `balanceAfter`) and `StreakFreezeUse` (one row per
frozen day, for the streak calendar and the notice). CHECK constraints in the migration keep
balances non-negative and ledger amounts non-zero.

`Exercise.payload` is JSON whose shape depends on `Exercise.type`; it is always validated by
`parseExercise` (zod) when written _and_ when read.

Grammar adds `GrammarPattern` (a course.yaml pattern: its card as JSON and the one lesson that
teaches it), `ExercisePattern` (which patterns an exercise drills), `PatternProgress` (a learner's
attempts, strength and `seenAt` per pattern), `VerbTable` (the forms of one root with one affix,
with a review status) and `CardFlag` (a reviewer's note on a card). `LessonAttempt.patternId`
scopes a practice attempt to one pattern. Deleting a pattern cascades to all of these, learners'
pattern-practice attempts included.

## Lesson lifecycle

1. `/lesson/[id]` (server) checks the lesson is unlocked (`buildPath`) and sends **answer-free**
   exercise views (`toClientExercise`) to the client player.
2. The player calls `startLessonAction` → a `LessonAttempt` row (refused with 0 hearts).
3. Each Check calls `answerAction` → `gradeAnswer` on the server, an `AttemptAnswer` row, and a
   heart lost on a wrong answer (match-pairs is exempt). At 0 hearts the attempt is `FAILED`.
4. `submitAnswer` and `completeAttempt` first lock the learner's `User` row
   (`SELECT … FOR UPDATE`), so concurrent requests from two tabs can't lose a heart update or
   double-award the first-time bonus.
5. Wrong exercises are re-queued client-side; when the queue empties the player calls
   `completeLessonAction`, which verifies every exercise that was live when the attempt started
   has a correct answer, flips the
   attempt `IN_PROGRESS → COMPLETED` with a compare-and-swap (no double XP), and in one
   transaction awards XP, updates the streak, `DailyActivity` and `LessonProgress`.

## Practice, audio and chat (v1.1)

- **Snapshots:** every `LessonAttempt` stores `exerciseIds`, exactly what was served, so only
  those can be answered and completion requires each of them. `kind` is `LESSON` or `PRACTICE`;
  practice attempts are scoped to a skill or a unit, never cost hearts, give 5–10 XP and win back
  a heart.
- **Audio:** `SpeechProvider` (`src/lib/speech/provider.ts`) uses Google Cloud TTS when
  `GOOGLE_TTS_API_KEY` is set and is served through `/api/tts` (signed-in only, ≤200 characters,
  cached in memory). Without it, the client falls back to a browser Filipino voice, then to
  showing the text.
- **Speech recognition:** the browser's Web Speech API (`fil-PH`). Transcripts are graded on the
  server by normalised similarity (≥ 0.75). Skipping is always allowed and costs nothing.
- **Chat:** `ChatTutor` (`src/lib/chat/tutor.ts`): `ClaudeTutor` (forced tool call → reply,
  translation, optional correction and hint) or the offline `StubTutor`. The conversation stays in
  the browser; the server action only sees the last 12 turns.
- **Word lookup:** see [Grammar engine](#grammar-engine-v12) below.
- **Content:** `course.yaml` also holds emoji pictures (flashcard decoration only), hand-written dialogues (with wrong
  replies) and tips. They're synced into `Word.pic`, `Skill.dialogues` and `Skill.tips`.

## Grammar engine (v1.2)

Grammar content is authored in `course.yaml`, drafted by rules, reviewed in the Studio and loaded
from files, like exercises. Verb tables are the one piece of data the rest depends on, so they get
their own review step.

| Module                                           | Responsibility                                                                                                                                   |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `lib/grammar/morphology.ts`                      | Draft the aspect forms of a root + affix from rules (15 affixes). Irregulars are `forms` overrides in `course.yaml`, fixed by review.            |
| `lib/grammar/analyse.ts`                         | `analyse`: which verb forms could a typed word be, against approved tables. `diffFromRule`: which cells a reviewer changed from the rules.       |
| `lib/grammar/vocab-check.ts`                     | `grammarVocabIssues`: every Tagalog word in a card or drill must be a course word taught by then, a `FUNCTION_WORDS` entry, or an approved form. |
| `lib/grammar/drill-check.ts`                     | `verbDrillIssues`: conjugate, paradigm and find_root drills must still match the approved tables.                                                |
| `lib/grammar/verbs-file.ts`                      | The `content/<lang>/grammar/verbs.json` format and its loaders (`readVerbFile`, `loadApprovedVerbs`); no database needed.                        |
| `lib/grammar/tokenize.ts`, `forms-input.ts`      | Split chat text into words and gaps; convert verb-table cells to and from the Studio's one-line-per-form text.                                   |
| `lib/content/grammar-schema.ts`                  | Zod schemas for `grammar` patterns, `verbs` and the stored card; `clientCard` drops `mistakes`.                                                  |
| `lib/content/grammar-persist.ts`                 | `syncGrammar`, `draftVerbTables`, `exportVerbTables`, `importVerbTables`, `loadApprovedVerbTables`.                                              |
| `lib/content/generators/grammar-drills.ts`       | Stub-only drills from pattern ingredients and approved tables; each passes `checkDrill` and is tagged with its pattern.                          |
| `lib/game/strength.ts`                           | Pure pattern strength: an EWMA of first answers, decayed on read (21-day half-life), and its label.                                              |
| `server/grammar.ts`                              | Unlock state, strength, the cards an attempt shows, weakest patterns, `lookupWords`.                                                             |
| `server/lessons.ts`                              | Grading context (approved tables, pattern `mistakes`), `PatternProgress` updates, `seenAt`, pattern and weak-grammar practice scopes.            |
| `server/studio.ts`                               | Verb-table review (`saveVerbTable`, `reviewVerbTable`), card flags, pattern tags, and `verbDrillIssues` as exercise warnings.                    |
| `components/player/steps.ts`, `grammar-card.tsx` | The player's step queue with cards interleaved; the card and the "?" chip. `grammar-exercises.tsx` holds the four new drill inputs.              |
| `components/verb-sheet.tsx`, `pattern-entry.tsx` | Verb tables, the tap-a-word sheet and tappable text; a pattern's card with strength and a practise link (grammar and skill pages).               |

### Data flows

```
course.yaml grammar ──syncGrammar──► GrammarPattern (card JSON, teaching lesson)
course.yaml verbs   ──grammar:draft──► VerbTable (DRAFT) ──/studio/verbs──► APPROVED ──content:export──► grammar/verbs.json
grammar/verbs.json  ──seed: importVerbTables──► VerbTable (APPROVED)
VerbTable (APPROVED) ──► stub generator (--grammar-only or Generate drafts) ──► DRAFT drills + ExercisePattern tags
```

- **Seed and sync.** `syncCourseStructure` mirrors `course.yaml`, ending with `syncGrammar`
  (patterns that disappear from it are deleted, with their progress, tags, flags and
  pattern-practice attempts).
  The seed then runs `importVerbTables`, which rejects any cell that differs from the rules unless
  the row lists it as `irregular`, so an unreviewed typo can't ship.
- **Live content loads.** `content:load` validates the release files, then merges course metadata,
  verbs and exercises in one Serializable transaction. Existing unit and skill positions and missing
  patterns are retained; grammar cards are upserted from `course.yaml`. The loader matches exercises
  by lesson, type and parsed payload, and makes each shipped lesson's `APPROVED` rows the file's
  list in the file's order (`planLessonLoad`, pure and unit-tested). It promotes exact drafts,
  restores exact `RETIRED` rows (reverting an edit), preserves rejections, and checks new verb
  drills against the database’s approved tables before making them available. An approved row
  the file no longer lists is retired (`RETIRED`), never deleted, because answers, review history
  and attempt snapshots (`LessonAttempt.exerciseIds`, which has no foreign key) point at it;
  grading by snapshot doesn't filter by status, so an in-progress attempt still finishes. A legacy
  attempt without a snapshot infers its set from `APPROVED` rows, so it stops requiring (and
  accepting) a retired row but can still complete. Every listed verb drill, kept ones too, is
  checked against the merged tables, so a `verbs.json` correction can't leave a stale drill live.
  A mismatch fails the load (and the deploy) with a message naming the verb table that differs,
  usually one changed in Studio, and the remedy: export it, or revert it in Studio. Verb
  tables are unique per root and affix, so an edited one is updated in place.
- **Release ownership.** Only rows the release owns are retired or updated: `releasedHash` is an
  md5 of the content `content:load` (or the seed) last loaded into the row, computed in SQL
  (`released.ts`), and the row is owned while its content still matches. A Studio edit changes the
  content and a Studio approval never had a hash, so neither is touched; the loader keeps them and
  reports a warning (exercises) or conflict (verb tables). The migration backfilled the hash for
  approved rows with no reviewer, which only the loader and the seed produced. Studio hides
  retired exercises and refuses to review, edit or re-tag them. Afterwards it deletes the stub-queue
  drafts that the release superseded: only in lessons that now have an approved exercise, only
  unreviewed `STUB` drafts nobody has answered, and the generation runs they leave empty.
- **Drills come only from approved tables.** `generateDraftsForLesson` loads the course's
  `APPROVED` tables and hands them to the stub, which skips a drill whose verb has none. Claude
  produces vocabulary drills only. `--grammar-only` adds just the tagged drills after the lesson's
  4th exercise and skips any whose type and payload already exist in the lesson, in any status.
- **Review safety nets.** `getSkillForReview` adds `verbDrillIssues` to each exercise's warnings, and
  editing or un-approving a table tells the reviewer how many approved drills use it.
  `course.test.ts` runs the same check, the vocabulary check and the irregular-marking check
  against the shipped files in CI.
- **Player.** `startAttempt` and `startPractice` return the cards of the tagged patterns
  (`attemptGrammar`; new only in a lesson that teaches the pattern the learner hasn't unlocked) and
  an `exercisePatterns` map. `steps.ts` inserts each new card before the first exercise tagged with
  it and turns on a "?" chip for patterns already shown. Cards are sent through `clientCard`, so a
  pattern's `mistakes` stay on the server.
- **Grading.** Verb drills grade strictly against the table forms; `explain` names the form a wrong
  word actually is, then to the exercise's or pattern's `mistakes`, then a per-option `why`, then
  the find_root hint. Answers never reach the client: the four new types have `toClientExercise` cases and
  leak tests.
- **Progress.** On the first real answer to an exercise in an attempt, `submitAnswer` updates
  `PatternProgress` for each linked pattern inside the learner lock; `completeAttempt` sets `seenAt`
  for the patterns the lesson teaches. A pattern is unlocked when `seenAt` is set or its lesson is
  completed.
- **Word lookup.** `lookupWords` analyses words against the approved tables, grouped by table.
  `knownVerbWordsAction` returns lookup markers in one batch per visible card or chat reply. `TagalogText`
  renders recognised words as buttons and plain text for the remaining words. The `VerbSheet`
  requests a full approved table through `lookupWordAction` when a learner selects a word. This
  reference lookup is available in chat and grammar-card examples. Exercise payloads stay answer-free.

## Time-based rules

- **Hearts** are stored as `(hearts, heartsUpdatedAt)` and resolved lazily on read
  (`liveHearts`), so no cron job is needed.
- **Streaks** compare calendar days (`YYYY-MM-DD`) in the learner's IANA timezone.
- **Streak freezes** are settled lazily, like hearts. `getCurrentUser` (cached per request) calls
  `settleStreakFreezes`, which runs the pure `settleStreak` (`src/lib/game/streak.ts`): a gap is
  bridged only if held freezes cover every missed day, otherwise the streak is judged ended and
  `streakBrokenOn` stops a freeze bought later from bridging that gap. Settlement is idempotent.
  Every write path (`completeAttempt`, `claimQuest`, `buyShopItem`) settles again under the lock
  before it does anything else, so a failed read-path settlement is only an optimisation lost.
- **Quest days** are the learner's local day. `getDayActivity` (`src/server/quests.ts`) loads the
  rows of the last `QUEST_WINDOW_MS` (48 h; a local day never started more than 26 h ago) and
  `tallyDayActivity` buckets them by local day. Answers are read only for attempts started or
  completed inside that window, so a quest answer from an attempt left open for more than 48 hours
  counts again once that attempt completes (completion is then inside the window). Unclaimed
  quests expire at local midnight.
- **Daily reminders** are the one rule a clock has to drive, because the learner isn't there to trigger it: a
  GitHub Actions cron calls `POST /api/cron/reminders` every 15 minutes (see "Daily reminders" below).
- **League weeks** run Monday 00:00 UTC to Monday 00:00 UTC for everyone; weekly XP is a
  `groupBy` over `XpEvent.createdAt`. Tiered leagues build on them (see below).

## Rewards (v1.3)

Gems, daily quests and the shop. The design is in
[`docs/superpowers/specs/2026-12-26-rewards-design.md`](docs/superpowers/specs/2026-12-26-rewards-design.md).

| Module                                       | Responsibility                                                                                                                                                       |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/game/gems.ts`                       | The economy constants (`GEM_RULES`, `STREAK_MILESTONES`), `GemReason`, idempotency keys, and the pure credit calculation (`lessonGemCredits`, milestones, daily cap) |
| `src/lib/game/shop.ts`                       | Items, prices, `MAX_STREAK_FREEZES`, and `canBuy`                                                                                                                    |
| `src/lib/game/quests.ts`                     | The 11-quest pool, the stable per-day pick (`dailyQuests`), `tallyDayActivity` and `questProgress`                                                                   |
| `src/lib/game/streak.ts`, `streak-notice.ts` | `settleStreak` and the pure notice (`streakNoticeFor`) and its copy                                                                                                  |
| `src/server/lock.ts`                         | `lockLearner`: one `SELECT … FOR UPDATE` of the `User` row that lessons, gems, quests, the shop and settlement all take                                              |
| `src/server/gems.ts`                         | The only writer of `User.gems`: `creditGems` / `debitGems`, `getGemHistory`                                                                                          |
| `src/server/streak.ts`                       | `settleStreakInTx` (write paths) and `settleStreakFreezes` (read path)                                                                                               |
| `src/server/quests.ts`, `shop.ts`            | Quest views and claims; shop view and purchases. Actions in `src/app/actions/rewards.ts`                                                                             |

**The ledger invariant:** `User.gems` always equals the sum of the learner's `GemTransaction`
amounts, and each row's `balanceAfter` equals the running sum. It holds because
`creditGems` / `debitGems` are the only writers, callers hold `lockLearner` and pass a user read
after taking it, credits are inserted with `createMany({ skipDuplicates })` (a duplicate key is
skipped, never an error that aborts the transaction), the balance is written with a
compare-and-swap on the balance the rows were computed from, rows get strictly increasing
`createdAt` stamps so ledger order is write order, and the database CHECKs are the last line.
Lesson, perfect and quest credits are keyed per learner per day, milestones once ever, and a
purchase by its `requestId` (a reused id for a different item is refused). `expectLedgerConsistent`
in `src/test/ledger.ts` checks the invariant after every concurrency test.

Gem payloads (`LessonResult.gems`, `QuestView`, `ShopView`) carry only labels and numbers, never
answers.

## Achievements and celebrations (v1.4)

Tiered badges whose progress is derived from existing tables (no counters), plus the sounds and
confetti that celebrate them.

| Module                                            | Role                                                                                                                                                                       |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/game/achievements.ts`                    | The catalogue (`ACHIEVEMENTS`: key, Tagalog tagline, stat, tiers with thresholds and gems), `achievementProgress`, `reachedTiers` / `newlyReached`, `featuredAchievements` |
| `src/lib/game/celebrations.ts`                    | `celebrationFor(result)`: whether confetti bursts and which sounds play                                                                                                    |
| `src/lib/sound.ts`, `src/components/use-sound.ts` | Sounds as data (tones) and the `useSound(enabled)` hook that plays them with the Web Audio API after a user gesture                                                        |
| `src/components/confetti.tsx`                     | CSS-only confetti; hidden under `prefers-reduced-motion`                                                                                                                   |
| `src/server/achievement-stats.ts`                 | `loadAchievementStats(client, userId)`: a few aggregate queries. Takes the client as an argument (no `server-only`) so the seed can run it                                 |
| `src/server/achievements.ts`                      | `syncAchievementsInTx` / `syncAchievements` (record newly reached tiers, pay their gems) and `getAchievements` for the page and profile card                               |

`AchievementUnlock (userId, achievementKey, tier, unlockedAt)` records each tier once; the tier's gems
are one `ACHIEVEMENT` ledger row keyed `achievement:<key>:<tier>`. A sync runs under `lockLearner` at
the end of `completeAttempt` and `claimQuest` (so the result carries `achievements`); it is the only
writer, and the profile and `/achievements` are read-only (tiers reached but not yet recorded show as
pending, paid by the next completion or claim). Unlock rows use `createMany({ skipDuplicates })` and the ledger
skips a key it has seen, so racing completions pay each tier once. Stats are derived (streak from
`longestStreak`, quests from `QUEST` ledger rows, mastered patterns from decayed strength, words from
words whose introducing lesson is finished, Night Owl and Early Bird from `completedAt` in the learner's
timezone); an unlock is never revoked when a stat later falls. The first completion or claim back-fills every tier a
learner's history already earned, paying it all at once (at most the catalogue's 1,600 gems, once).
`User.soundEffects` (default on) is the "Sound effects" setting; answers are never part of any
achievement payload.

## Tiered leagues (v1.5)

Weekly cohorts of up to 30 learners in one of ten tiers.

| Module                           | Role                                                                                                                                                                                  |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/game/league.ts`         | Pure rules: tier ladder, week keys, `rankMembers` (XP, then who got there first), `zoneSizes`, `outcomeFor`, `zoneOf`, `rewardFor`, constants (`COHORT_SIZE`, `SETTLE_GRACE_MS`, ...) |
| `src/server/league.ts`           | `joinLeagueIfEarned`, `settleCohort` / `settleDueLeagues` (lazy settlement), `getLeagueView` (per request, cached), result card queries                                               |
| `src/components/league*.tsx`     | `TierBadge`, ranked rows, the result card                                                                                                                                             |
| `src/app/(app)/leaderboard/page` | Cohort table with zone headings; `?board=all` is the global board                                                                                                                     |

Tables: `LeagueCohort (week, tier, size, settledAt)`, `LeagueMembership (userId, week, tier, cohortId)`
and `LeagueResult (userId, week, rank, xp, outcome, fromTier, toTier, gems, seenAt)`; `User.leagueTier`
is the current tier and only a settlement changes it.

- **Reads are lock-free.** `getLeagueView` (cached per request) settles only when a cohort is due, and a
  seated learner, or one with no XP, costs plain reads and no transaction (an integration test spies on
  `$transaction` and the raw lock calls). A settlement error is logged and retried by the next request, never a 500. Because the shared layout does not re-render on soft navigation, the result card appears on the next full
  load, refresh or action; `/leaderboard` settles on its own.
- **Joins** run in their own transaction (after `completeAttempt` commits, and on every league view)
  under `pg_advisory_xact_lock(week, tier)`, then `lockLearner`. The advisory lock leaves one open cohort
  per tier and week, filled to 30 before another opens; a CHECK constraint backs the cap. The tier is read
  as a hint before locking and re-read after, so a settlement in between makes the join retry.
- **Settlement** is lazy: the app layout calls `settleDueLeagues` on every request, which settles each
  of the learner's unsettled cohorts whose week ended more than `SETTLE_GRACE_MS` ago. `settleCohort`
  locks the cohort row `FOR UPDATE` and checks `settledAt`, so two members settling at once, or the same
  call twice, do it once. It writes `LeagueResult`, moves tiers, pays the podium through the gem ledger
  (`LEAGUE` rows keyed `league:<week>:<rank>`) and syncs achievements for winners and promoted learners.
  It takes no advisory lock and only touches past weeks, so it cannot deadlock with joins.
- A learner joins a new week only once their earlier cohorts are settled; the weekly standing is always
  computed from `XpEvent` rows, never from a stored counter.

## Explain my answer

The feedback sheet's **Explain** (`components/player/explain-answer.tsx`, its panel loaded lazily) posts
`{ attemptId, exerciseId, requestId }` to `POST /api/explain`. It is a route handler, not a server action,
because Next.js runs server actions one at a time and a slow explanation would hold up the next Check.
`src/server/explain.ts` finds the learner's `AttemptAnswer` row with that request id: no row (not checked
yet, another learner's attempt, a different exercise) or a test attempt is a 404, so the accepted answer
never leaves the server before grading. It re-grades the stored answer, not anything the client sends.

| Module                          | Role                                                                                                                                                              |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lib/explain/diff.ts`           | Word diff against the closest accepted answer: an LCS anchors the right words; the rest are moved, swapped (related form, typo, or one-for-one), missing or extra |
| `lib/explain/verbs.ts`          | `contrastVerbs`: two forms of one root in the approved tables differ by affix, aspect or both, or the learner wrote the bare root                                 |
| `lib/explain/function-words.ts` | Glosses for ang, ng, sa, si/ni/kay, mga, ay, na, po, ba, hindi; the -ng/-g linker check                                                                           |
| `lib/explain/facts.ts`          | `gatherFacts` (task, answers, diff, verb contrasts, grading's note, pattern cards, course meanings) and `answerKey` (the normalised cache key)                    |
| `lib/explain/assemble.ts`       | The rule-based explanation: grading's note or the most specific point as the summary, up to four points, the pattern links and one card example                   |
| `lib/explain/claude.ts`         | `ClaudeWriter` (`claude-haiku-5-5`, forced tool, 8 s timeout, no retries, at most 80 words) grounded in the facts; `selectExplanationWriter` (`EXPLAINER`)        |

Every request spends the learner's `explain` bucket (`rate-limit-db.ts`). With a writer, the text is
cached in `AnswerExplanation` per exercise and SHA-256 of the answer key, alongside a hash of the
prompt, so an edited exercise or card is written afresh. Only a cache miss spends the `explainClaude`
bucket and the app-wide daily one (`explain-claude:all`, `EXPLAIN_CLAUDE_DAILY_MAX`, default 500: a ceiling
on spend however many accounts exist); a spent bucket, a timeout or an error returns the rule-based explanation. The route only takes
`application/json` (415 otherwise) and a body of at most 1 KB. When a content edit makes the stored
verdict and a re-grade disagree, the panel says the exercise changed instead of contradicting the sheet. A cached text can quote
the answer, so it belongs to the learner it was written for (`userId`, cascade): it is in their data export,
goes with their account, and rows older than 90 days (`explanation-cache.ts`) are deleted by the rate-limit
purge sweep. Pattern links point at `/grammar#<slug>`, where every entry carries its slug as an anchor.

## Words page

A word is **learned** when the lesson that introduces it is finished. `Word.lessonOrder` is the
first lesson of its skill that lists the word in `course.yaml` (set by the content import; null means
no lesson teaches it, so it is never learned). One rule, `learnedWords` in `src/lib/game/words.ts`, and
one read, `learnedWordRows` in `src/server/learned-words.ts`, serve both the Words page and the
Wordsmith achievement, so the two counts cannot drift. A content import must run after the
`word_lesson_order` migration to fill the column on an existing database.

Words have no answers of their own, so `src/server/words.ts` (`wordStates`) derives each learner's
standing from their exercise answers: the approved non-speaking exercises of finished lessons, and the
learner's `AttemptAnswer` rows for them (first answer per exercise per attempt). An exercise credits a
word when `testedText` (an exhaustive per-type function) contains it as a whole word or phrase: the
Tagalog being read or produced, with the right answer filled in, never distractors, wrong options or
English. It must be in the word's own skill, in the word's lesson or a later one. Text is normalised
once per exercise (`haystack`). The pure rules are in `src/lib/game/words.ts`: strength is a moving
average over the answers in time order (start 0.4, step 0.35, 30-day half-life), labelled new (no
answers), weak (< 0.5), good, or strong (>= 0.8 with at least three answers), plus the three sort
orders. `listWords` feeds the page and leaves exercise ids on the server; `weakestWords` feeds
`startPractice({ weakWords: true })`, which interleaves one exercise per weak word and tags the attempt
(`LessonAttempt.weakWords`), like `weakGrammar`. The list is a client component over one server read
(skills sent once, rows carry an index), showing 50 rows at a time; its props are not covered by the
JavaScript budget, so revisit server-side search if the course passes about 1,500 words. Verbs get their
infinitive from the approved verb tables so the existing verb sheet can look them up.

## Friends and public profiles (v1.6)

A follow graph, public profiles and a few boards built on it.

| Module                                      | Role                                                                                                                                                                    |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/social/username.ts`                | Pure: normalise (trim, drop "@", lowercase), validate (3 to 20 of `a-z0-9_`, reserved words, abuse check) and `suggestUsername`                                         |
| `src/lib/social/blocklist.ts`, `-data.ts`   | `containsBlocked`: folds look-alike digits, then checks whole words against both lists and the separator-free text against the strong list only (no "Scunthorpe")       |
| `src/lib/social/feed.ts`                    | Pure: `buildFeed` (14-day window, newest first, at most 3 per learner and 30 in all, stable order) and `describeEvent`                                                  |
| `src/server/social.ts`                      | Follow and unfollow, search, `getProfile`, followers and following, `getFriendsBoard`, `getFeed`, username checks, reports. The only place that decides what others see |
| `src/app/actions/social.ts`                 | `setFollowAction`, `reportProfileAction`: authenticate, call the server, revalidate                                                                                     |
| `src/app/(app)/u/[username]/…`, `…/friends` | Profile, followers and following lists, the Friends page (profile link, search, feed); `?board=friends` on `/leaderboard`                                               |

Tables: `User.username` (unique, nullable only for rows made outside the app, with a CHECK on its
format), `User.profilePrivate`, `Follow (followerId, followeeId, createdAt)` keyed by the pair, with a
CHECK against self-follow, and `ProfileReport (reporterId, reportedId, reason)`, one per pair. The
migration backfills a handle for every existing learner (name letters plus six hex digits of the id).

- **Privacy is one rule, applied in one file.** A private profile shows only name and username; search,
  both lists, follower counts, the friends board and the feed all filter `profilePrivate = false`, and the
  owner's own views are unaffected. Only `id`, `name`, `username` and `avatarHue` are ever selected for
  another learner. Following a private profile is refused, but unfollowing always works.
- **The friends board reuses the league week and `rankMembers`**, so it resets with the leagues and ties
  break the same way. XP comes from `XpEvent` through the same `weeklyXp` query; nothing is stored.
- **The feed has no event table.** It reads `AchievementUnlock` (a Wildfire unlock is the streak
  milestone) and `LeagueResult` rows that promoted the learner, for people the viewer follows.
- **Writes are rate-limited** per learner with the shared Postgres limiter (`follow` 60 an hour, counting
  unfollows too; `userSearch` 60 per ten minutes; `usernameChange` 5 a day, spent only when the handle
  really changes; `profileReport` 10 a day) and idempotent: `createMany({ skipDuplicates })` for follows.
- **Search escapes `%` and `_`** with raw SQL, since Prisma's `startsWith` does not and `_` is a legal
  username character. A unique-index error on the username is recognised by the index name in `meta`
  (`isUsernameTaken`), because the pg driver adapter does not fill `meta.target`.
- **Friendly** counts `Follow` rows by the learner. Following syncs achievements straight away under
  `lockLearner`; a failure there is logged and the follow stands.

## Monthly challenges and friend streaks

Both are built on `DailyActivity`, which now records `goalMet`: the day's XP reached the learner's daily
goal. `recordDailyActivity` (`src/server/activity.ts`) is its only writer, used by lesson and story completion and
speed rounds, and stamps it under the learner lock the moment it happens, so a goal changed later never
rewrites a past day. The migration backfilled it against each learner's current goal.

| Module                                          | Role                                                                                                                                         |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/game/monthly.ts`                       | Pure: `monthKey` (the local day's "YYYY-MM"), `daysLeftInMonth`, the four-challenge rotation (`monthlyChallenge`), `tallyMonth`, the targets |
| `src/lib/game/friend-streak.ts`                 | Pure: the day rule (`settleFriendStreak`), the start day, the waiting day for display, the cap of five                                       |
| `src/server/monthly.ts`                         | `syncMonthlyChallengeInTx` (pay once, record the badge), `getMonthlyChallenge` for `/learn`, `getMonthlyBadges` for profiles                 |
| `src/server/friend-streaks.ts`                  | Invite, accept, decline, end; lazy settlement on read; the friends screen and profile views                                                  |
| `src/app/(app)/learn/monthly-challenge.tsx`     | The challenge card                                                                                                                           |
| `src/app/(app)/friends/friend-streaks-card.tsx` | Streaks and invites on `/friends`; `src/components/friend-streak-buttons.tsx` holds the client buttons                                       |

- **A unit test guards the writer** (`src/server/activity-writer.test.ts`): a direct `DailyActivity` write
  anywhere else in `src/` fails it. A goal lowered in settings stamps today under the lock
  (`stampGoalIfReached`).
- **Monthly progress is derived, never counted.** XP, sessions and goal days are sums over the month's
  `DailyActivity` rows, and quests are `QUEST` ledger rows by their local `day`, both read with a
  `day` range on the `(userId, day)` indexes. Because a month is the prefix of a local day key, its
  boundaries follow the learner's timezone and DST needs no special case.
- **The challenge pays from `syncAchievementsInTx`**, which every reward path already calls under
  `lockLearner`; `syncMonthlyChallengeInTx` runs first in it. Once complete, a `MONTHLY_CHALLENGE` credit
  keyed `monthly:<yyyy-mm>` and a `MonthlyBadge (userId, month, challengeKey)` row are written together;
  a recorded badge short-circuits the check to one indexed read. `/learn` only reads.
- **Friend streak day rule.** Each friend keeps their own calendar. Day D counts once both reached their goal
  on their own date D; it is missed as soon as one friend's own D is over without it; until then the streak
  waits. Days count in order. A missed day deletes the row; before the first day has counted, a miss only
  moves the start. Freezes don't apply (a `StreakFreezeUse` day is not a goal day).
- **Settlement is lazy**, like streak freezes: `/friends` settles the viewer's active streaks, and invite and
  accept settle both learners' before counting slots. A profile view applies the rule in memory and never
  writes (the stored row is a cache of a function of goal days, which are only ever added, so settling late
  gives the same answer). The pure rule runs on an unlocked read first, and only a change takes
  both friends' learner locks, in id order, as league settlement does, then re-reads before writing. A
  failure is logged and the stored row shown. Invites and accepts take the same two locks, so the cap of
  five (active streaks plus invites sent) can't be raced.
- **One row per pair**: `FriendStreak (userAId < userBId, invitedById, status PENDING|ACTIVE, startDay,
length, lastDay)`, with CHECKs on the order (byte order, `COLLATE "C"`, matching the app's string
  comparison), the inviter and the length. Declining, ending, unfollowing either way and deleting either
  account all delete the row, so nothing lingers.
- **Privacy** follows `server/social`: only mutual follows can start one, a private profile can't be
  invited, and on a profile a friend whose own profile is private is shown only to the pair. Only the
  `Person` fields leave the module. Invites use the Postgres limiter (`friendStreakInvite`, 20 a day).

## Double XP and speed rounds

**Boost.** `User.xpBoostUntil` is the live window; `XpBoostGrant` (unique per learner and `sourceKey`:
`purchase:<requestId>` or `quests:<day>`) records every grant and is what Overdrive counts. The window
rules are pure (`src/lib/game/boost.ts`); `src/server/boost.ts` grants a window (`grantBoostInTx`) and
writes XP events (`recordXpEvents`). The window is judged at the instant XP is awarded: `completeAttempt`
and `finishRound` write the base `XpEvent` and, inside the window, a second `XpEvent` with reason
`boost` equal to the base. `totalXp`, `DailyActivity.xp`, the weekly league sum and the quest XP metric
all read those rows, so the bonus counts everywhere. Buying runs through `buyShopItem` like the other
items (CAS debit under `lockLearner`, `XP_BOOST` ledger reason) and is refused while a window runs;
`claimQuest` grants the free window when the third quest of the day is claimed (idempotent by day) and
extends a running window.

**Speed round.** `ChallengeRound` is written when a round starts (`startRound`: server `startedAt`, the
length in force) and finished once (`finishRound`, under the learner lock, compare-and-swap on
`finishedAt`; a repeat returns the stored result). `validateFinish` (`src/lib/game/challenge.ts`) rejects
a finish before the window could have ended or later than window plus grace, and caps the score at one
pair per 400 ms. Words are the learner's learned words (`learnedWordRows`), deduplicated so no two tiles
share text, and are public course data. The board (`challenge-board.ts`) is pure and the client component
only renders it and runs the clock; it sends the round id and its score and nothing else is trusted.
The length is `CHALLENGE_SECONDS` (server environment, so a client can't change it); the end-to-end
specs run with 10 and read the length from the screen. Personal best is the maximum `score` of finished
rounds, not a stored column. No quest was added for rounds: the quest metrics are derived from attempts,
XP rows and answers, and a rounds metric would be a new row type for little gain.

## Onboarding, placement and checkpoints (v1.7)

| Module                                                                        | Role                                                                                                                                                                 |
| ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/lib/game/assessment.ts`                                                  | Pure: the placement staircase (`nextLevel`, `placedUnits`, `placementLength`, `placementFinished`), pass mark, test size, spread-over-skills pick, lessons to unlock |
| `src/server/assessment.ts`                                                    | `startTest`, `answerTest`, `finishTest` for the three test kinds; writes placement progress, crowns and the bonus                                                    |
| `src/server/test-pools.ts`                                                    | Testable exercises per unit (the path needs it; kept out of `assessment.ts` to avoid an import cycle)                                                                |
| `src/app/actions/assessment.ts`, `src/app/actions/onboarding.ts`              | Authenticate, validate, call the server; never return a verdict                                                                                                      |
| `src/components/player/test-player.tsx`, `test-results.tsx`                   | One player for all three tests; `exercise-view.tsx` is the exercise switch shared with the lesson player                                                             |
| `src/app/onboarding`, `placement`, `checkpoint/[unitId]`, `test-out/[unitId]` | The screens (intro, then the player)                                                                                                                                 |

- **Tests are attempts.** `AttemptKind` gains `PLACEMENT`, `CHECKPOINT` and `TESTOUT`; `gradeInTx` grades
  them with the lesson machinery but skips hearts and pattern strength and takes one answer per question.
  `completeAttempt` refuses them: `finishTest` ends them, flipping IN_PROGRESS to COMPLETED once under
  `lockLearner`. Starting a test abandons an unfinished one of the same kind and unit.
- **Placed is not played.** `LessonProgress.source` separates the two. Everything that means "the learner
  learned this" (words, grammar unlocks, practice scopes, spaced review, profile and achievement counts, quests)
  reads `PLAYED` only or filters attempts to `LESSON` and `PRACTICE`; the path reads both.
- **Answers stay on the server.** A test sends one question at a time and `answerTest` returns only the next
  question: no verdict, no correct answer. Placement appends to `exerciseIds` as it goes, under the learner lock,
  and re-serves the pending question if asked twice.
- **The bonus pays once** through the gem ledger (`checkpoint:<unitId>`) and `UnitCrown` (`createMany
skipDuplicates`), in the transaction that flips the attempt, followed by an achievement sync.
- **Onboarding** is gated in `/learn` (`onboardedAt` null redirects to `/onboarding`); sign-up lands there directly.

## Stories

Short Tagalog stories with comprehension questions (`content/tagalog/stories/*.json`).

- **Content:** `parseStory` (`lib/content/story-schema.ts`) validates a file: speakers, then steps
  (`line`, `meaning`, `missing_word`, `order`, a final `match_speakers`), 8-14 lines and 4-6 questions.
  `storyVocabIssues` (`lib/grammar/vocab-check.ts`) allows only words taught up to the end of the story's
  unit; `checkShippedStories` (`lib/content/shipped.ts`) runs both for `content:check`, the unit suite and
  every loader.
- **Data:** `Story` (one row per slug: unit, position, titles), `StoryVersion` (the payload; one APPROVED
  version per story, enforced by a partial unique index; an edit retires it), `StoryAttempt` +
  `StoryAnswer` (one read, its graded answers and request ids, the stored result) and `StoryProgress` (per
  learner and story: reads, best first-try score, XP paid). Progress hangs off the story, not the version,
  so an edit never pays the first read again; nothing a load does deletes it.
- **Loading:** `mergeStories` (`lib/content/story-load.ts`) runs inside `loadLiveContent`'s transaction:
  metadata updated in place, an edited payload a new version with the old one RETIRED (or a retired one
  restored on a revert), a dropped story's version retired. Ownership works like exercises
  (`releasedHash` = md5 of the stored payload, `released.ts`): a served version changed outside a release
  is a conflict and kept. The seed and the integration setup call `importStories`.
- **Reading:** `server/stories.ts`. A story unlocks when its unit's first lesson has `LessonProgress`
  (played or placed). `startStory` creates the attempt and sends `toClientStory`
  (`lib/content/story-client-view.ts`): lines whole, questions as prompts and shuffled options, and the
  line a missing-word or order question is about held back (the text around the blank, or the English and
  shuffled tiles) until it is answered right. Glosses (`lib/content/story-glosses.ts`: the course
  glossary, verb-table analysis and short function-word meanings) come with the story for the words it
  shows. `answerStory` grades under `lockLearner` (`gradeStoryAnswer` in `lib/game/stories.ts`),
  idempotent by request id; wrong answers are retried and counted as mistakes, with no hearts.
  `completeStory` needs every question right, flips the attempt once and stores its result, and counts
  like a lesson: streak, `DailyActivity`, a `story` XpEvent (Double XP applies), streak-milestone gems,
  quests (through XP), friend streaks and the monthly challenge (through `recordDailyActivity`, which stamps `goalMet`) and achievements (Storyteller counts `StoryProgress` rows). `xpForStory`
  (`lib/game/xp.ts`) pays a first read what a first-time lesson pays (10 + 5 first read + 5 with no
  mistakes) and a replay the practice base (5).
- **Screens:** `/stories` (in the app frame) and `/stories/[slug]` (full screen, `components/story/*`),
  reusing the lesson player's `Options`, `WordBank` and results screen. New lines are announced by one
  polite live region; question feedback by one status region.

## Content pipeline

```
content/tagalog/course.yaml ─► ExerciseGenerator ─► DRAFT rows ─► /studio review ─► APPROVED ─► content:export ─► exercises/*.json ─► seed
                               (Claude | Stub)
```

- `ExerciseGenerator` is the only interface to a paid service. `ClaudeGenerator` forces a tool
  call whose JSON schema is derived from the zod schemas, then re-validates each item;
  `StubGenerator` builds every exercise type from the word list with ambiguity guards
  (no synonym distractors, different-POS fill-in-the-blank options, all synonyms accepted).
- For lessons that teach or use grammar patterns, `generateDraftsForLesson` passes the course's
  `APPROVED` verb tables to `StubGenerator`, which adds up to five grammar drills
  (`generators/grammar-drills.ts`) built from the patterns' drill ingredients and those tables.
  Each drill is tagged with its pattern (`ExercisePattern`) and must pass `checkDrill`: forms from
  an approved table, only words the lesson has taught, no answer in a hint. Failures are reported
  as `rejected`, never saved.
- `selectGenerator()` picks Claude when `ANTHROPIC_API_KEY` is set, otherwise the stub.
- Only `APPROVED` exercises are ever served. A lesson with none blocks the path ("in review").
  `RETIRED` exercises (replaced by a later release) are history: never served, reviewed or exported.

## Verification

Answer secrecy is checked at three levels, from the narrowest to the whole app: unit tests on
`toClientExercise`, integration tests on what `startAttempt` / `startPractice` return, and an
end-to-end test that records the real network responses while a lesson and a practice session
load (`e2e/answer-secrecy.spec.ts`). Shipped content is validated without a database by
`checkShippedContent` (`src/lib/content/shipped.ts`), using the same rules the seed import
applies. Accessibility (axe-core, WCAG 2.2 AA), page-weight budgets and schema drift are gated in
CI; see "Continuous integration" in README.md.

## Auth

Auth.js v5, Credentials provider (bcrypt hashes), JWT sessions. `auth.config.ts` is DB-free and
used by `proxy.ts` for a cheap redirect; pages and actions call `requireUser()` /
`requireReviewer()`, which re-load the user from the database (a deleted user is signed out).
Reviewer rights go through `canReview()`: the public demo account is never a reviewer in
production unless `DEMO_CAN_REVIEW=true`.

### Password reset, email verification and email change

- **Tokens** (`lib/account-token`, `server/account-tokens`, table `AccountToken`). A link carries
  `<selector>.<verifier>`: the selector (16 random bytes) is the row id, the verifier (32 random bytes) is the
  secret, and only its SHA-256 is stored, compared with `timingSafeEqual`. Kinds: `PASSWORD_RESET` (1 hour),
  `EMAIL_VERIFY` and `EMAIL_CHANGE` (24 hours). Issuing deletes the learner's earlier token of that kind (under the
  learner's row lock) and sweeps expired ones. Use deletes the row in the same transaction as the change, and only
  the transaction whose delete removed it may act, so a link works once even under concurrent clicks. Reset and
  verify tokens are bound to the address they were sent to; an email change kills them, and a password reset
  revokes every token the learner has, so a change link asked for by whoever had the old password dies with it
  (the old address is warned when a change is requested). The Auth.js
  `VerificationToken` model was not used: it stores the token itself and has no kinds or per-learner replacement.
- **Sessions are JWTs**, so a reset can't delete them. Instead `User.sessionVersion` is copied into the JWT at
  sign-in (`sv`, via `authorizeCredentials` and the `jwt` callback) and `getCurrentUser` treats a mismatch as
  signed out; a reset increments it. Older JWTs without `sv` count as version 0, the column default. The proxy
  still lets such a cookie through to the page, which then redirects to `/login`. After a reset the learner is
  sent to `/login?reset=1` rather than signed in, so the browser's password manager sees the new password
  entered and saves it.
- **No enumeration.** Forgot-password validates, applies the per-address and per-IP limits, and returns one
  message; the lookup, token and send run in `after()` (`server/after-response`), so response time doesn't depend
  on the address either. An unknown address still makes a token. Email change does the same for an address
  another account holds. The shared demo account never gets mail.
- **Transports** (`server/email/*`): `EmailTransport.send` with `console` (dev prints the link; production logs
  only a redacted recipient and subject), `test` (in-memory outbox, mirrored to `EMAIL_OUTBOX_FILE` for e2e;
  refused on Fly) and Resend (plain `fetch`, errors carry the status only). `emailDeliverable()` gates the
  verify banner and the email card's actions. Links are built from `APP_URL` / `FLY_APP_NAME`, never the
  Host header.
- **Pages.** `/forgot-password`, `/reset-password` and `/verify-email` are public. The token pages check a link
  on load without using it (so mail scanners can't confirm an address) and send `Referrer-Policy: no-referrer`
  plus `Cache-Control: no-store` (`lib/security-headers`).

## Hardening (launch readiness)

- **Rate limiting.** `lib/rate-limit.ts` holds the pure rules (`RATE_LIMITS`, `decide`, the client-IP
  parser); `server/rate-limit-db.ts` `consume()` applies them with one atomic upsert (`INSERT … ON CONFLICT DO UPDATE`) on the `RateLimitBucket` table, so concurrent requests cannot slip past a limit and every
  server instance shares the count. Log-in is limited in `authorize` (10 / 15 min per email, 30 / 15 min
  per IP; a successful login clears the email's bucket), sign-up per IP (5 / hour) and "Generate
  drafts" per reviewer (20 / hour). A limited login shows the same copy whether or not the email
  exists. Expired buckets are deleted by a background purge on consume (at most once a minute per process) once idle for a day (one DELETE on the `updatedAt` index; the privacy policy relies on this), so there is no cron
  job. The client IP (`clientIp`) is `Fly-Client-IP` when `FLY_APP_NAME` is set, since the edge sets it and `x-forwarded-for` is client-written there; elsewhere it falls back to `x-forwarded-for` / `x-real-ip`, which a client can forge. IPv6 addresses are keyed by their /64. It only keys a bucket and is never trusted for anything else. **Check once after the first Fly deploy** that a request carrying a forged `Fly-Client-IP` header is keyed by your real IP (`SELECT key FROM "RateLimitBucket" WHERE key LIKE 'login:ip:%'`). The demo account skips the per-email bucket (its password is public, so ten bad attempts would otherwise lock it for everyone) but keeps the IP one. Trade-offs: an attacker can lock one real account for 15 minutes with ten bad passwords, and a shared NAT gets 30 logins per 15 minutes because successes count against the IP. `server/rate-limit.ts` is a different, per-instance
  token bucket that guards chat and text-to-speech spend.
- **Environment validation.** `lib/env.ts` parses every variable the app reads with zod. In
  production `DATABASE_URL` and an `AUTH_SECRET` of at least 32 characters are required.
  `instrumentation.ts` runs `checkEnvAtBoot()` when the server starts: in production a fatal problem is
  logged as a list of variable names (never values) and the process exits with code 1, so the platform
  sees a failed start instead of a server that answers 500 everywhere (outside production it throws).
  Env warnings are logged once per process. Only `DATABASE_URL` and `AUTH_SECRET` are fatal; a bad optional value (for example `DEMO_CAN_REVIEW=maybe`) logs a warning and falls back to its default, so a typo in an optional secret cannot take the app down.
- **Health route.** `GET /api/health` is public and uncached: `200 {"status":"ok","db":"ok","version"}`
  after a `SELECT 1` (2 s timeout), else `503 {"status":"error","db":"down"}`. `proxy.ts` skips `/api`.
- **Security headers.** `lib/security-headers.ts`, applied in `next.config.ts`: `nosniff`, a strict
  referrer policy, `X-Frame-Options: DENY` with CSP `frame-ancestors 'none'`, a Permissions-Policy
  that allows only the microphone (speech exercises) for our own origin, and HSTS in production.
  There is no script CSP on purpose: Next.js inlines hydration scripts, so a useful policy needs
  per-request nonces, which is a project of its own.

- **Error boundaries and 404s.** `app/error.tsx` and `app/(app)/error.tsx` (the latter keeps the
  navigation around the message) share `components/error-screen.tsx`; `app/global-error.tsx` replaces
  the root layout when that itself fails, so it carries inline styles. They log with `console.error`
  and show only `error.digest` as "Reference: …", never the message or stack. `app/not-found.tsx` and
  `app/(app)/not-found.tsx` share `components/not-found-screen.tsx`, which links to `/learn` when the
  JWT has a user (no database read) and to `/` otherwise. Unknown URLs are redirected to `/login` by
  the proxy when signed out, so the 404 is only seen signed in. The lesson player catches action
  failures and shows them in-page with a link back to the path; a network failure mid-action (a
  rejected promise in an event handler) does not reach an error boundary.
- **Legal pages.** `/privacy` and `/terms` are public (`PUBLIC_PATHS` in `auth.config.ts`), draft-bannered,
  and must be updated in the same change that alters what the app stores or sends to a third party.

## Settings and platform (theme, deletion, export, installable app)

- **Theme.** `User.theme` is `system | light | dark` (`lib/theme`). The root layout reads it through
  `server/theme` and renders `<html data-theme>`, so the first byte is already right and no cookie has to be
  kept in sync; signed-out pages and a failed lookup follow the device. `globals.css` holds the dark values
  twice (`:root[data-theme="dark"]` and the `prefers-color-scheme` block for `:root:not([data-theme])`);
  `lib/theme-css.test.ts` pins them equal and checks the palette's contrast. Brand text uses `text-*-fg`
  tokens and text on bright fills uses `text-ink-on-fill`; plain `bg-lagoon`/`border-lagoon` are fills that keep
  their hue in both themes. E2E axe scans run in both themes.
- **Delete account.** `deleteAccountAction` (confirmation: `DELETE` or the email, rate-limited, demo account
  refused) calls `server/account.deleteAccount`: one transaction that frees the open league cohort seat, deletes
  rate-limit buckets keyed by the email or id, and deletes the user; every owned table cascades. SET NULL
  relations: `ProfileReport.reporterId` (a report about someone else is kept), `Exercise`/`VerbTable.reviewedById`,
  `GenerationRun.requestedById`. **A new table that references `User` must pick cascade or SET NULL on purpose and
  be added to `server/account.int.test.ts`.**
- **Export.** `GET /api/export` (session only, rate-limited, `no-store`) returns `server/export.buildExport`
  for the session's learner. Private profiles in follow lists are counted, not named. Add new per-learner
  tables to it. Email verification (`emailVerified`, a pending change's address) is listed; link tokens and
  `sessionVersion` are not.
- **Installable app.** `app/manifest.ts`, icons generated by `npm run icons` from `public/icon.svg`, and
  `public/sw.js`, registered in production only. The worker handles GET navigations (network first; `/offline`
  when the network fails) and fingerprinted `/_next/static/` files; it never touches API, auth or POST requests.
  It also shows reminder pushes and opens `/learn` on a click (same-origin paths only); it stores nothing from
  them.
  `/sw.js` and `/offline` are public (`proxy.ts`, `auth.config.ts`).

## Daily reminders

Web push, so no email provider. `User.reminderMinutes` (minutes after local midnight, default 19:00) and
`User.lastReminderAt`, plus `PushSubscription` rows (one per browser: endpoint, the browser's `p256dh` and `auth`
keys, `lastSuccessAt`, `failureCount`; cascade-deleted with the user). Reminders are on while a learner has a
subscription; there is no separate flag, so "off" deletes every row.

- **Settings.** `profile/reminder-settings.tsx` checks support first (push API, service worker, permission) and
  explains instead of offering a switch that can't work. Turning on asks permission, subscribes through the worker
  with `VAPID_PUBLIC_KEY` (passed from the server, so the card is absent without keys) and calls
  `turnOnRemindersAction`. `server/reminders` validates the subscription (`lib/reminders/subscription`: https,
  default port, no credentials, host on the push-service allowlist), upserts it by endpoint (a browser belongs to
  whoever turned reminders on in it last), keeps the 10 newest per learner, and rate-limits every change.
- **When.** `lib/reminders/schedule.reminderDecision`: at or after the chosen local time, today's goal unmet, not
  already sent this local day, and at least 12 hours since the last one (a timezone change can start a new local
  day sooner). Wall-clock minutes make DST a non-issue: a skipped time is passed at the jump, a repeated hour is
  caught by the once-a-day rule. The copy is about today, so it must not arrive tomorrow: times stop at 23:00, a
  push's TTL is `min(4 h, time to local midnight)` (`reminderTtlSeconds`), and with under 10 minutes of the day left
  none is sent.
- **What.** `lib/reminders/copy.reminderMessage` previews `settleStreak` (nothing written) so freezes about to be
  spent on missed days don't count, then picks `start`, `goal`, `covered` (a freeze would save today) or `saver`
  (none would: it says so). Titles rotate through Tagalog lines by date; the body starts with the English meaning.
- **Sending.** `lib/reminders/run.sendDueReminders(prisma, send, now)` pre-filters learners with a subscription,
  then claims each due reminder in a transaction under the learner's row lock, deciding again on fresh data and
  stamping `lastReminderAt`, and only then pushes, outside the transaction. Overlapping runs therefore send at most
  one per learner per day; a crash after the claim loses that day's reminder rather than doubling it. 404/410
  deletes the subscription; other failures count, and the seventh in a row deletes it. The web-push adapter
  re-checks the endpoint before every POST.
- **Schedule.** `.github/workflows/reminders-cron.yml` POSTs to `app/api/cron/reminders` at :07, :22, :37 and :52,
  with `CRON_SECRET` as a bearer token (compared in constant time on SHA-256 digests, before any database work;
  404 while unset; 12 authorised runs an hour). The route runs `sendDueReminders` with the web-push sender. Chosen
  over an in-app interval (the app machine stops when idle, so it wouldn't be running) and over a Fly scheduled
  machine (pinned to an image, so stale after every deploy, and only hourly). The route ships with the app and the
  request wakes the machine. `npm run reminders:send` runs the same sender by hand.
- **Tests.** The pure rules have unit tests; the sender, settings, export and deletion run against Postgres with a
  fake push service; `e2e/reminders.spec.ts` stubs the browser's push API (headless Chromium has none), turns
  reminders on, runs the script with `--outbox` instead of a push service and checks the stored row and payload.
  `src/test/reminders-cron-workflow.test.ts` pins the workflow's schedule, permissions and secret handling.
  `src/test/service-worker.test.ts` runs the worker's push and click handlers in a VM.

## Technology choices

- **Next.js App Router + server actions** — one deployable, no hand-written API layer, and
  answers can be graded server-side without exposing them.
- **Postgres + Prisma 7** — relational data with real constraints (unique progress rows,
  transactions for XP); Prisma 7's driver adapter keeps the client lightweight.
- **Auth.js Credentials** — works offline with no provider accounts; OAuth can be added later.
- **Zod** — one schema per exercise type shared by generator, Studio, seed and grader.
- **Cache Components off** — every screen is per-learner; pages render dynamically and actions
  call `revalidatePath`.
