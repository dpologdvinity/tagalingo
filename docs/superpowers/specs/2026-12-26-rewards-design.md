# Rewards (gems, daily quests, shop) — design

**Date:** 2026-12-26 · **Status:** design delegated by the owner; written for owner review
**Version:** 1.3 (follows the [grammar engine](2026-11-11-grammar-engine-design.md), v1.2)

## Intent

Tagalingo's loop already has XP, a daily goal, hearts, a streak and a weekly league. What it
lacks is a reason to come back tomorrow beyond the streak number, and any protection for that
streak on a bad day. This version adds a small, honest economy: learners earn **gems** by
learning, spend them in a **shop** on **streak freezes** and **heart refills**, and get three
**daily quests** that point them at the parts of the course they would otherwise skip
(listening, grammar, a clean run).

The economy is deliberately closed. Every gem comes from learning activity the server already
records and grades, and the only things gems buy protect or speed up learning. Nothing can be
bought with money.

## Goals

- Gems as a per-learner currency, backed by an append-only ledger that the cached balance can
  never drift from.
- Gems for finishing lessons, for perfect lessons, for claiming daily quests and for streak
  milestones; none for activity that doesn't involve learning.
- Three daily quests per learner per local day, chosen deterministically and measured from data
  the app already stores, claimed explicitly for gems.
- A `/shop` page selling a streak freeze (hold at most two) and a heart refill.
- Streak freezes that are consumed lazily (no cron), shown on the streak calendar, and that
  never silently fail: when a freeze can't save a streak the learner is told why, and keeps it.
- The same quality gates as every screen: axe, a JavaScript budget, a screenshot.

## Non-goals

Real money, in-app purchases, ads, a gem leaderboard, changes to leagues, friends, push or email
reminders, gem gifting, double-XP boosts, cosmetics (outfits for Tala, themes), streak repair
(buying back a streak that has already ended), and a gem history export.

## Anti-goals

These are the failure modes the design is built to rule out. Each has a test in §9.

1. **Earning without learning.** No source pays without graded activity, and every source is
   bounded: per lesson per day, per day overall, per quest per day, once ever per milestone.
   Replaying one easy lesson pays once a day. Practice pays nothing directly.
2. **A negative balance, or a balance that drifts from the ledger.** All gem writes go through
   one server module, inside a transaction that holds the learner's row lock; the database also
   enforces `gems >= 0`.
3. **A freeze that silently fails to protect a streak.** A freeze is only ever consumed when it
   saves the streak. When the learner misses more days than they hold freezes, no freeze is
   used, the streak ends, and the learn page says so, including that the freezes are still theirs.

## Decisions taken in design

| Question                     | Decision                                                                                                                                              |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Balance storage              | Cached `User.gems`, updated in the same transaction as each ledger row; each row stores `balanceAfter`. The sum of the ledger is the source of truth. |
| Practice and spaced review   | **No gems directly.** They count toward quests (XP, sessions, listening, grammar) and streak milestones, so they earn through capped channels only.   |
| Lesson replays               | Pay at most once per lesson per local day, and all lesson gems together are capped per day.                                                           |
| Quest selection              | One quest from each of three tiers (easy, medium, hard), picked by hashing user id, day and tier.                                                     |
| Quest progress               | Derived on read from `XpEvent`, `LessonAttempt` and `AttemptAnswer`. No counters.                                                                     |
| Unclaimed quests             | Expire at local midnight. The results screen says when a quest is ready, so the claim is one tap away.                                                |
| Streak milestones            | Paid once ever per milestone, the first time `currentStreak` is at or above it at a completion.                                                       |
| When freezes are consumed    | On the learner's first request of a new day (any page or action), and again under the lock inside every write that touches streak, freezes or gems.   |
| Missed days > freezes held   | No freeze is consumed; the streak ends; the learner keeps the freezes and is told.                                                                    |
| Buying a freeze after a miss | Doesn't help: the miss was judged on the first request of the day, before the purchase. Freezes protect future days only.                             |
| Shop entry point             | The gem counter in the header links to `/shop`. No new nav item (the mobile bottom bar already holds six for reviewers).                              |

## 1. Economy rules

Every number below is a **tunable constant** in `src/lib/game`. Changing one is a one-line edit
plus its unit test; none is stored in the database.

### Earning

| Source                    | Gems             | Constant                   | Bound                                                                                    |
| ------------------------- | ---------------- | -------------------------- | ---------------------------------------------------------------------------------------- |
| Lesson completed          | 5                | `GEM_RULES.lesson`         | once per lesson per local day (`lesson:<lessonId>:<day>`)                                |
| Perfect lesson (0 errors) | +3               | `GEM_RULES.perfect`        | once per lesson per local day (`perfect:<lessonId>:<day>`)                               |
| Lesson gems, all lessons  | at most 40 a day | `GEM_RULES.lessonDailyCap` | the sum of LESSON and PERFECT_LESSON rows for the day; the last credit is trimmed to fit |
| Practice / spaced review  | 0                | (none)                     | earns through quests and milestones only                                                 |
| Easy quest claimed        | 5                | `QUEST_GEMS.easy`          | once per quest per local day (`quest:<day>:<questKey>`)                                  |
| Medium quest claimed      | 10               | `QUEST_GEMS.medium`        | as above                                                                                 |
| Hard quest claimed        | 15               | `QUEST_GEMS.hard`          | as above                                                                                 |
| 7-day streak              | 20               | `STREAK_MILESTONES[0]`     | once ever (`streak:7`)                                                                   |
| 30-day streak             | 75               | `STREAK_MILESTONES[1]`     | once ever (`streak:30`)                                                                  |
| 100-day streak            | 200              | `STREAK_MILESTONES[2]`     | once ever (`streak:100`)                                                                 |
| 365-day streak            | 500              | `STREAK_MILESTONES[3]`     | once ever (`streak:365`)                                                                 |

"Lesson" means a `LESSON` attempt that reaches `COMPLETED`. Failed attempts (out of hearts) pay
nothing. "Perfect" uses the attempt's existing `mistakes` counter, so match-pairs slips and
speaking skips don't cost it, exactly as for the XP perfect bonus.

**Why practice pays nothing directly.** Practice works at zero hearts, costs nothing, can be
started without limit from any finished skill, and already pays XP and a heart. A direct gem
payment would make it the cheapest farm in the app. Routing it through quests still rewards
review (a practice session moves the XP, session, listening and grammar quests) but caps that at
the day's three quests.

**Why milestones are once ever.** They mark a learner's first 7, 30, 100 and 365-day streaks.
Paying again after a reset would reward losing a streak and rebuilding it. Milestones use
"at or above" rather than "equal", so a learner who already holds a 40-day streak when 1.3 ships
collects the 7 and 30-day milestones at their next completion; that's intended.

**What a typical day pays.** A learner on the Regular goal (two lessons, about 30 XP) earns
10 from lessons, about 3 from a perfect run, and 15–30 from quests: roughly 30–45 gems a day.
The daily maximum is 40 (lesson cap) + 30 (three quests) = **70**, plus a milestone on the days
one is reached.

### Spending

| Item          | Price | Constant                         | Rule                                                              |
| ------------- | ----- | -------------------------------- | ----------------------------------------------------------------- |
| Streak freeze | 75    | `SHOP_ITEMS.streak_freeze.price` | hold at most 2 (`MAX_STREAK_FREEZES`); unavailable at 2           |
| Heart refill  | 30    | `SHOP_ITEMS.heart_refill.price`  | sets hearts to `MAX_HEARTS` (5); unavailable when hearts are full |

A freeze costs about two days of regular learning, so holding two takes real commitment. A
refill costs about one day's quests. It saves at most 2½ hours of waiting at the default refill
rate (one heart per 30 minutes), and a practice session still wins a heart back for free, so
hearts keep their meaning.

New learners start with 0 gems and 0 freezes. There's no welcome grant.

## 2. Daily quests

### Pool

Each day a learner gets one quest from each tier. The pool lives in `QUEST_POOL` in
`src/lib/game/quests.ts`; titles are learner-facing copy.

| Key              | Tier   | Title                               | Metric             | Target |
| ---------------- | ------ | ----------------------------------- | ------------------ | ------ |
| `finish_session` | easy   | Finish a lesson or practice session | `sessions`         | 1      |
| `earn_xp_15`     | easy   | Earn 15 XP                          | `xp`               | 15     |
| `listen_1`       | easy   | Get a listening exercise right      | `listeningCorrect` | 1      |
| `lessons_2`      | medium | Complete 2 lessons                  | `lessons`          | 2      |
| `earn_xp_30`     | medium | Earn 30 XP                          | `xp`               | 30     |
| `grammar_3`      | medium | Get 3 grammar drills right          | `grammarCorrect`   | 3      |
| `listen_2`       | medium | Get 2 listening exercises right     | `listeningCorrect` | 2      |
| `perfect_lesson` | hard   | Finish a lesson with no mistakes    | `perfectLessons`   | 1      |
| `lessons_3`      | hard   | Complete 3 lessons                  | `lessons`          | 3      |
| `earn_xp_50`     | hard   | Earn 50 XP                          | `xp`               | 50     |
| `grammar_6`      | hard   | Get 6 grammar drills right          | `grammarCorrect`   | 6      |

Targets are tunable. "Keep the streak alive" from the brief is `finish_session`: any completed
session extends the streak, and it's the honest way to name what the learner has to do.

### Metrics, verified against the schema

Every metric is computed for the learner's **current local day** (`dayKey(now, user.timezone)`)
from rows the app already writes:

| Metric             | Source                                                                                                                                                        |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sessions`         | `LessonAttempt` with `status = COMPLETED`, either `kind`, `completedAt` on the day                                                                            |
| `lessons`          | as above with `kind = LESSON` (replays count: a replay is real work, and the quest pays once)                                                                 |
| `perfectLessons`   | `kind = LESSON`, `COMPLETED`, `mistakes = 0`                                                                                                                  |
| `xp`               | sum of `XpEvent.amount` with `createdAt` on the day                                                                                                           |
| `listeningCorrect` | distinct `(attemptId, exerciseId)` over `AttemptAnswer` with `correct = true`, the learner's attempt, `Exercise.type = listen_select`, `createdAt` on the day |
| `grammarCorrect`   | the same, for exercises with at least one `ExercisePattern` row                                                                                               |

Checks against the shipped content: every approved lesson has exactly one `listen_select`
exercise, and 18 of the 22 have tagged grammar drills (1–15 each; Pagbati 1, Mga Numero 1,
Pagkain 2 and Biyahe 2 have none). A beginner can finish any quest within one to three lessons:
Pagbati 1 and 2 together give 2 listening answers and 4 grammar drills. Answers count in any attempt
(lesson or practice, finished or not), because a correct answer is learning whether or not the
attempt later ran out of hearts. Re-queued retries of one exercise count once per attempt.

**"On the day"** is decided by bucketing, not by computing midnight. The server loads rows with
`createdAt`/`completedAt` in `[now − QUEST_WINDOW_MS, now]` (`QUEST_WINDOW_MS` = 48 hours: a
local day never started more than 26 hours ago) and keeps those whose `dayKey(instant, tz)`
equals today. This reuses `dayKey`, so DST days of 23 or 25 hours need no special case.

### Selection

```ts
dailyQuests(userId, day) = TIERS.map((tier) => {
  const pool = QUEST_POOL.filter((q) => q.tier === tier);
  return pool[hash(`${userId}:${day}:${tier}`) % pool.length];
});
```

`hash` is the FNV-1a in `src/lib/random.ts`. The set is fixed for the day: it doesn't depend on
the learner's progress, so it can't change under them mid-day. Repeats on consecutive days are
allowed.

### Claiming

A quest is claimable when its progress has reached its target today and no ledger row with key
`quest:<day>:<questKey>` exists. Claiming re-derives progress inside the transaction (under the
learner lock) and refuses anything not complete or not in today's set. There's no separate
claims table: the ledger row is the claim. Unclaimed quests expire at local midnight.

## 3. Streak freezes

### Current behaviour (unchanged parts)

`User.lastStreakDay` is the last local day the streak covers; `applyLessonToStreak` adds one
when that day was yesterday and restarts at 1 otherwise; `visibleStreak` shows the streak while
`lastStreakDay` is today or yesterday. Practice completions extend the streak too.

### New state

- `User.streakFreezes Int @default(0)`: freezes held, 0 to `MAX_STREAK_FREEZES` (2).
- `User.streakBrokenOn String?`: the local day on which the server judged that the streak ended
  despite the learner's freezes (or with none). It stops a freeze bought later from bridging the
  same gap.
- `StreakFreezeUse(userId, day)`: one row per frozen day, for the calendar and the notice.
- `lastStreakDay` now means "last day covered by the streak: a lesson day or a frozen day". A
  frozen day keeps the streak but doesn't add to `currentStreak`.

### The settlement rule

A pure function in `src/lib/game/streak.ts`:

```ts
settleStreak(state: FreezeState, today: string): StreakSettlement
// FreezeState = StreakState & { streakFreezes: number; streakBrokenOn: string | null }
// StreakSettlement =
//   | { kind: "none" }
//   | { kind: "bridged"; frozenDays: string[]; state: FreezeState }
//   | { kind: "broken"; missedDays: number; state: FreezeState }
```

1. `none` if `currentStreak = 0`, `lastStreakDay` is null, `streakBrokenOn` is set and later
   than `lastStreakDay` (already judged), or `today <= addDays(lastStreakDay, 1)` (nothing missed
   yet; this includes `today < lastStreakDay` after a timezone change westwards).
2. Otherwise the missed days are `lastStreakDay + 1 … today − 1`; call their count `n ≥ 1`.
3. `n <= streakFreezes`: **bridged.** Consume `n` freezes, set `lastStreakDay = today − 1`,
   return the missed days as `frozenDays`. `currentStreak` and `longestStreak` are unchanged.
4. `n > streakFreezes`: **broken.** Consume nothing, set `streakBrokenOn = today`. `currentStreak`
   keeps its stale value (as today; `visibleStreak` already shows 0), so the notice can name the
   streak that ended. The next completion restarts it at 1.

Partial bridging is never done: two freezes against three missed days would leave a gap anyway,
so burning them would be the silent failure the anti-goals forbid.

`applyLessonToStreak` gains one guard: when `today < lastStreakDay` (only possible after a
timezone change westwards) it returns the state unchanged with `extended: false`, instead of
restarting the streak at 1 as it does now.

### When it runs (lazily, no cron)

- **Every request.** `getCurrentUser()` in `src/server/session.ts` becomes a React `cache()`d
  function that, after loading the user, calls `settleStreakFreezes(user, now)`. That checks the
  pure rule first and touches the database only when the answer isn't `none`; then it opens a
  transaction, takes the learner lock, re-reads the user, re-runs the rule, and writes the
  result. Layouts, pages and server actions all go through `getCurrentUser`, so the first
  request of a day settles, and the layout and page of that request see the same settled user.
- **Every write that depends on the streak or on freezes** (`completeAttempt`, `claimQuest`,
  `buyShopItem`) settles again inside its own transaction, under the lock, before doing anything
  else. Tests and scripts that call those functions directly with a `now` get the same result as
  the app.

Settlement is idempotent: once it has run for a day, the rule returns `none` for that day.

### Worked examples

All dates are local to the learner. "Opens" means any request (a page or an action).

| #   | Situation                                                                                                                                                                   | Result                                                                                                                                                                                                   |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Streak 10, last lesson Mon 7 Dec, 1 freeze. Opens Wed 9 Dec.                                                                                                                | Tue frozen. Freezes 0, `lastStreakDay` Tue, streak shows 10. A lesson on Wed makes it 11.                                                                                                                |
| 2   | As 1, 2 freezes. Opens Thu 10 Dec.                                                                                                                                          | Tue and Wed frozen, freezes 0, streak 10.                                                                                                                                                                |
| 3   | As 1, 2 freezes. Opens Fri 11 Dec (Tue, Wed, Thu missed).                                                                                                                   | Broken: freezes stay 2, `streakBrokenOn` Fri. Learn page: "Your 10-day streak ended. You missed 3 days and had 2 freezes. Freezes are only used when they can save the streak, so both are still yours." |
| 4   | Streak 10, last lesson Mon, 0 freezes. Opens Wed, sees the streak ended, buys a freeze.                                                                                     | The request that loaded the shop already judged Wed (broken). The freeze is held for the future; the streak doesn't come back.                                                                           |
| 5   | Streak 10, last lesson Mon, 0 freezes. Opens Tue, buys a freeze, does no lesson. Opens Wed.                                                                                 | Tue frozen (it was bought before Tue ended). Streak 10.                                                                                                                                                  |
| 6   | Streak 10, last lesson Mon, 1 freeze. Doesn't open the app until Thu.                                                                                                       | Tue and Wed missed, 1 freeze: broken, freeze kept.                                                                                                                                                       |
| 7   | Streak 10, last lesson Mon, 1 freeze. Opens Wed and finishes a lesson in the same request.                                                                                  | `completeAttempt` settles first (Tue frozen), then the lesson continues the streak: 11.                                                                                                                  |
| 8   | **DST ends**, America/New_York, 1 Nov 2026 has 25 hours. Last lesson Sat 31 Oct, 1 freeze. Opens Mon 2 Nov at 00:30 EST.                                                    | Calendar days are compared as strings, so exactly one day (1 Nov) is missed: frozen.                                                                                                                     |
| 9   | **DST begins**, America/New_York, 14 Mar 2027 has 23 hours. Last lesson Sat 13 Mar, 1 freeze. Opens Sun 14 Mar at 23:30 EDT.                                                | Nothing missed yet (today is the 14th). Opens Mon 15 Mar at 00:10: the 14th is frozen.                                                                                                                   |
| 10  | Timezone change **eastwards**: last lesson Sun 27 Dec in America/Los_Angeles. At 20:00 Mon 28 Dec LA time the learner switches to Asia/Manila, where it's 12:00 Tue 29 Dec. | Mon 28 Dec counts as missed in the new zone: one freeze is used, or the streak ends. This is what the streak already does today.                                                                         |
| 11  | Timezone change **westwards**: last lesson Tue 29 Dec in Asia/Manila; the learner switches to Pacific/Honolulu, where it's still Mon 28 Dec.                                | `today < lastStreakDay`: settlement does nothing, and a lesson today leaves the streak as it is (the new guard).                                                                                         |
| 12  | Lesson finished at 23:59:58, the next request at 00:00:03.                                                                                                                  | `lastStreakDay` is yesterday: nothing missed.                                                                                                                                                            |

**Calendar days that don't exist** (Pacific/Apia skipped 30 Dec 2011) would count as missed.
That's historical and the same as the current streak rule.

**Timezone changes and gems.** Every day-scoped key (`lesson:…:<day>`, `perfect:…:<day>`,
`quest:<day>:…`) names a calendar day, so each day can pay once. Moving the clock east can
reach a day up to one day early, and that day then pays nothing when it arrives naturally.
Hopping zones can never pay the same day twice.

## 4. Data model

```prisma
enum GemReason {
  LESSON
  PERFECT_LESSON
  QUEST
  STREAK_MILESTONE
  STREAK_FREEZE      // purchase (negative amount)
  HEART_REFILL       // purchase (negative amount)
}

model User {
  // …existing fields…
  /// Cached gem balance; always equals the sum of this learner's GemTransaction amounts.
  gems            Int     @default(0)
  /// Streak freezes held (0..MAX_STREAK_FREEZES, enforced in lib/game/shop).
  streakFreezes   Int     @default(0)
  /// Local day the server judged the current streak ended; blocks a later freeze from bridging that gap.
  streakBrokenOn  String?
  gemTransactions GemTransaction[]
  streakFreezeUses StreakFreezeUse[]
}

/// Append-only gem ledger. Rows are never updated or deleted (except by cascade with the user).
model GemTransaction {
  id           String    @id @default(cuid())
  userId       String
  user         User      @relation(fields: [userId], references: [id], onDelete: Cascade)
  /// Positive for credits, negative for purchases; never 0.
  amount       Int
  reason       GemReason
  /// Idempotency key, unique per learner: lesson:<lessonId>:<day>, perfect:<lessonId>:<day>,
  /// quest:<day>:<questKey>, streak:<days>, purchase:<requestId>.
  sourceKey    String
  /// Learner's local day (YYYY-MM-DD) when the row was written; used for the daily lesson cap.
  day          String
  /// Balance after this row; makes the ledger auditable row by row.
  balanceAfter Int
  createdAt    DateTime  @default(now())

  @@unique([userId, sourceKey])
  @@index([userId, day])
  @@index([userId, createdAt])
}

/// A day the learner missed that a streak freeze covered.
model StreakFreezeUse {
  userId String
  user   User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  day    String
  usedAt DateTime @default(now())

  @@id([userId, day])
}
```

The migration (`20261226120000_rewards`) also adds SQL that Prisma can't express:

```sql
ALTER TABLE "User" ADD CONSTRAINT "User_gems_nonnegative" CHECK ("gems" >= 0);
ALTER TABLE "User" ADD CONSTRAINT "User_streakFreezes_nonnegative" CHECK ("streakFreezes" >= 0);
ALTER TABLE "GemTransaction" ADD CONSTRAINT "GemTransaction_amount_nonzero" CHECK ("amount" <> 0);
```

The freeze maximum stays in code, so tuning it needs no migration.

**No foreign keys to content.** Ledger rows name lessons only inside `sourceKey`. A content
reload that deletes a lesson cascades to its attempts, and if ledger rows cascaded with them the
balance would drift from the ledger.

No backfill: existing learners start at 0 gems and 0 freezes. Milestones they've already passed
are paid at their next completion (§1).

## 5. Server

### Shared lock

`lockLearner(tx, userId)` moves from `src/server/lessons.ts` to `src/server/lock.ts` so lessons,
gems, quests, shop and streak settlement all serialise on the same `SELECT … FOR UPDATE` of the
`User` row.

### Gem ledger (`src/server/gems.ts`), the only writer of `User.gems`

- `creditGems(tx, user, day, credits: GemCredit[]): Promise<{ credited: GemCredit[]; balance: number }>`:
  the caller holds the lock. For each credit, `INSERT … ON CONFLICT ("userId","sourceKey") DO NOTHING`
  (Prisma `createMany({ skipDuplicates: true })` on a single row, reading `count`), with
  `balanceAfter` = running balance. Then one `UPDATE "User" SET gems = <running>`. A duplicate
  key is skipped without aborting the transaction (a raw unique violation would abort it in Postgres).
- `debitGems(tx, user, day, debit): Promise<number>`: inserts the negative row, then
  `UPDATE "User" SET gems = gems - price WHERE id = $1 AND gems >= price`. If that updates 0 rows
  it throws, which rolls back the insert. The lock already rules this out; the conditional update
  and the CHECK constraint are the second and third lines of defence.
- `lessonGemsToday(tx, userId, day)`: the sum of LESSON and PERFECT_LESSON amounts for the day.
- `getGemHistory(userId, limit = 10)` for the shop page.

### Streak (`src/server/streak.ts`)

- `settleStreakInTx(tx, user, now): Promise<User>`: runs `settleStreak` and persists the result:
  `bridged` → update `streakFreezes`, `lastStreakDay`, and `createMany` the `StreakFreezeUse` rows
  (`skipDuplicates`); `broken` → set `streakBrokenOn`.
- `settleStreakFreezes(user, now): Promise<User>`: the cheap pre-check, then a transaction with
  `lockLearner` and `settleStreakInTx`.

### Lesson completion (`completeAttempt`)

Inside the existing transaction, after the lock and the compare-and-swap:

1. `settleStreakInTx` (before `applyLessonToStreak`).
2. Streak and XP as now.
3. For a LESSON: `lessonGemCredits({ lessonId, day, mistakes, paidKeys, earnedToday })`, where
   `paidKeys` are the learner's existing `lesson:`/`perfect:` keys for this lesson and day.
4. For both kinds: `milestoneCredits({ streak: currentStreak, paidKeys })`.
5. `creditGems`, then compute `questsReady` (quests complete but unclaimed) with the same
   transaction.

`LessonResult` gains:

```ts
gems: {
  lines: {
    label: string;
    amount: number;
  }
  [];
  total: number;
  balance: number;
  capped: boolean;
  repeat: boolean;
}
questsReady: number;
```

`repeat` is true when a LESSON paid no lesson gems because this lesson already paid today.

### Quests (`src/server/quests.ts`)

- `getDayActivity(client, user, now): Promise<DayActivity>`: three queries over the 48-hour
  window, tallied by `tallyDayActivity` (pure).
- `getDailyQuests(user, now): Promise<QuestView[]>`, where
  `QuestView = { key; title; tier; gems; target; progress; complete; claimed }`.
- `claimQuest(userId, questKey, now): Promise<{ gems: number }>`: lock, settle, verify the key is
  in today's set and complete, `creditGems` with `quest:<day>:<key>`. Throws `RewardsError`
  (`"not_today" | "not_complete" | "already_claimed"`).

### Shop (`src/server/shop.ts`)

- `getShopView(user, now)`: balance, freezes held, live hearts, and `canBuy` for each item.
- `buyShopItem(userId, item, requestId, now)`: lock, settle, then:
  1. If a row with `purchase:<requestId>` exists, return the current state with `alreadyDone: true`
     (a double-submitted form doesn't buy twice).
  2. `canBuy(item, { gems, streakFreezes, hearts })` (pure). On failure throw `RewardsError`
     (`"not_enough_gems" | "max_freezes" | "hearts_full"`).
  3. `debitGems`, then grant: `streakFreezes + 1`, or `hearts = MAX_HEARTS, heartsUpdatedAt = now`.

`requestId` is a UUID that the shop page renders into each buy form, one per render.

### Actions (`src/app/actions/rewards.ts`)

`claimQuestAction(prev, formData)` and `buyItemAction(prev, formData)` follow the `useActionState`
shape, validate with zod (`questKey` against the pool keys, `item` against `SHOP_ITEMS`,
`requestId` as a UUID), return `{ ok, message }`, and `revalidatePath("/", "layout")` on success.

### Learner stats

`LearnerStats` gains `gems`, `streakFreezes`, `maxStreakFreezes`, and
`streakNotice: { kind: "frozen"; days: number } | { kind: "ended"; length: number; missedDays: number; freezesKept: number } | null`.
`frozen` means yesterday is a `StreakFreezeUse` day; `days` counts the consecutive frozen days
ending yesterday. `ended` means `streakBrokenOn = today`.

No gem or quest payload carries exercise answers. The answer-secrecy suite needs no change.

## 6. UI

All colours come from the tokens in `globals.css`. Gems use `lagoon` (`#0b6e75` text: 6.0:1 on
`surface`, 5.4:1 on `seaglass`) with a new `GemIcon`; freezes use `lagoon-bright` (`#0f8287`: 4.6:1 on `surface`, 3.5:1 on `line`) with a new
`FreezeIcon` (snowflake), so icons and calendar cells clear the 3:1 non-text minimum. No text sits on a mid-tone fill.

**Header (`StatStrip`).** A fourth item after XP: `GemIcon` and the balance, as a `Link` to
`/shop` with the accessible name "104 gems, open the shop". The streak item shows a small
`FreezeIcon` with the count when `streakFreezes > 0`; its title and screen-reader text become
"7-day streak, 1 streak freeze".

**Side panel streak card.** Adds a second line: "1 streak freeze ready" / "2 streak freezes
ready", or "No streak freeze. Get one in the shop" with a link.

**`/learn`.**

- A **streak notice** at the top when `streakNotice` is set (`role="status"`):
  - frozen: "A streak freeze saved your 7-day streak yesterday. Finish a lesson today to keep
    it going." (two days: "…saved your streak for the last 2 days…");
  - ended: "Your 10-day streak ended. You missed 3 days and had 2 freezes. Freezes are only used when they can save
    the streak, so both are still yours." With no freezes held: "Your 10-day streak ended. A streak freeze from the
    shop protects a missed day."
- A **Daily quests** section (`aria-labelledby`) between the daily goal and spaced review: three
  rows, each with the title, a `role="progressbar"` bar (`aria-valuenow/min/max`, label = title),
  "2 / 3", the reward ("10 gems"), and one of: nothing (in progress), a **Claim** button
  (complete), or "Claimed" with a check. Footer: "New quests at midnight."
- The claim button is a form bound to `claimQuestAction` through a small client component
  (`useActionState`) that shows errors in a `role="status"` region.

**Lesson results.** A gem row under the XP breakdown: "+5 gems Lesson complete", "+3 gems Perfect
lesson", "+20 gems 7-day streak milestone". Exceptions: "No gems for a repeat today" (`repeat`),
"Daily lesson gems reached" (`capped`), and for practice "Practice earns gems through quests".
When `questsReady > 0`: "1 quest ready to claim" with a link to `/learn#quests`.

**Profile calendar.** Frozen days render with `bg-lagoon-bright` and a title "<day>: streak
freeze". A legend under the grid shows an XP swatch and a frozen swatch. The calendar's
`aria-label` adds "…, 2 days saved by a streak freeze".

**`/shop`.**

- Heading "Shop". The balance ("You have 104 gems") and a short "How to earn gems" list
  generated from the constants.
- Two item cards: name, icon, description, price, and the state:
  - Streak freeze: "Covers one missed day. You can hold 2." The card shows "You have 1 of 2".
    The button reads "Buy for 75 gems", or is disabled with a reason ("You're holding the most you
    can", "You need 31 more gems").
  - Heart refill: "Fill your hearts to 5 now." Disabled when full ("Your hearts are full") or
    short of gems.
- The freeze card also explains the rule: "Miss more days in a row than you have freezes, and the
  streak ends. You keep your freezes."
- "Recent gems": the last 10 ledger rows (label, date, ±amount).
- Every button is a plain form (it works without JavaScript); a small client wrapper shows the
  result in `role="status"`.

**Gates.** `/shop` is added to `accessibility.spec.ts` (signed-in pages), to `performance.spec.ts`
with a budget about 15% above its measured size, and to `screenshots.spec.ts`. `/learn` and
`/profile` are already covered; their budgets are re-measured, and any change goes in the same
PR with its reason.

## 7. Demo seed

The demo learner shows every state. The fixed parts:

- **Activity.** The current 7-day streak now has a frozen day: lesson days 0, 1, 2, 4, 5, 6, 7
  days ago, day 3 frozen (`StreakFreezeUse`), day 8 a gap, the older 12-day streak on days 9–20,
  and the scattered days move out by one (26, 28, 31, 34, 42). `currentStreak` stays 7 and
  `longestStreak` 12.
- **Ledger** (oldest first; the seed builds the rows from this list and asserts that every
  `balanceAfter` is at least 0 and that the final balance equals the sum):
  - LESSON +5 for each of the 7 finished lessons on its `finishedAt` day, and PERFECT_LESSON +3
    for the three with 0 mistakes (keys as in §1).
  - QUEST +10 (that day's medium quest, from `dailyQuests`) on every lesson day from 20 to 1
    days ago (18 claims).
  - STREAK_MILESTONE +20 (`streak:7`) 14 days ago, when the older streak reached 7.
  - STREAK_FREEZE −75 seven days ago (consumed on day 3) and −75 two days ago (held).
  - Today: LESSON +5, PERFECT_LESSON +3, and the claim of today's easy quest +5.
  - Final: **107 gems, 1 freeze held.** Both shop items are affordable. Buying the freeze leaves
    32 and fills the freeze slots (2 of 2), so its card then shows the "most you can hold" state.
    Hearts stay at 4, so the refill is available.
- **Today's quest day.** Today's existing 15 XP becomes a real completed LESSON attempt of
  Pagbati lesson 2 (mistakes 0, `exerciseIds` = its approved exercises) with one correct
  `AttemptAnswer` per exercise. All the answers are correct, so nothing comes due in spaced review
  for 7 days, and the accessibility test's "caught up" screen holds. That makes every easy quest
  complete (the seed claims it), and leaves each medium and hard quest part-way or ready to
  claim: 1 of 2 or 3 lessons, 15 of 30 or 50 XP, 1 of 2 listening, 4 of 6 grammar (Pagbati 2 has
  4 tagged drills), and `grammar_3` and `perfect_lesson` ready. Which quests show depends on the
  demo's id; every combination is a part-done day.

The rewards seeding runs after `importApprovedExercises` (it needs exercise ids). `wipe()` deletes
the new tables before users.

## 8. Rollout

Small Conventional Commits, every suite green after each:

1. Pure rules: gems and shop, streak settlement, quests.
2. Schema and migration.
3. Server: shared lock, ledger, settlement on every request; gems on completion; quests and
   claims; shop.
4. Demo seed.
5. UI: header, streak displays, calendar, results; quests panel and `/shop` with their gates.
6. Docs (README, ARCHITECTURE, PLAN v1.3) and review.

## 9. Testing

- **Unit (`src/lib/game`)**
  - gems: lesson and perfect credits; the repeat rule; the cap trimming the last credit and
    dropping zero credits; milestones at and above each threshold, once.
  - shop: `canBuy` for each failure reason and for success.
  - streak: `daysBetween`; `settleStreak` for every row of the §3 table, using real `dayKey`
    values in America/New_York across both 2026–27 DST changes, Asia/Manila and Pacific/Honolulu;
    idempotency (settling a settled state returns `none`); the `today < lastStreakDay` guard;
    `trailingFrozenDays`.
  - quests: `dailyQuests` is deterministic, has one quest per tier, and differs across users and
    days; `tallyDayActivity` buckets by local day (a row at 23:59 and one at 00:01) and counts
    distinct (attempt, exercise) pairs; `questProgress` clamps.
- **Integration (`tagalingo_test`)**
  - **The ledger invariant:** after every scenario, `User.gems = SUM(amount)` and each row's
    `balanceAfter` equals the running sum in `createdAt, id` order (`expectLedgerConsistent`).
  - Lesson gems: first completion, a same-day replay (no lesson gems, perfect once), the cap, a
    practice session (0), a failed attempt (0), a double `completeAttempt` (one credit).
  - Milestones: reaching 7 pays once; a learner already at 40 gets 7 and 30 once.
  - Concurrency: five parallel `buyShopItem` calls with enough gems for one → one success, four
    `not_enough_gems`; three parallel freeze buys with plenty of gems and 1 held → one success;
    two parallel claims of one quest → one credit; the same `requestId` twice → one debit.
  - Settlement: §3 examples 1, 3, 4 and 7 through `settleStreakFreezes` and `completeAttempt`;
    two parallel settlements write one set of freeze rows.
  - Quest progress from real attempts and answers, including a FAILED attempt's correct answers.
  - The migration on a seeded database; the seed's demo state (107 gems, 1 freeze, the ledger
    invariant, one easy quest claimed).
- **E2E**
  - A fresh learner finishes Pagbati 1, sees "+5 gems", claims the easy quest on `/learn`, and
    the header balance updates.
  - A fresh learner with gems granted by SQL (a ledger row and the matching balance) buys a heart
    refill at 3 hearts, then two freezes; the third is disabled with "You're holding the most you
    can".
  - A fresh learner whose `lastStreakDay` is set two days back with 1 freeze opens `/learn` and
    sees the freeze notice with the streak intact; `/profile` shows the frozen day.
  - `/shop` in accessibility, performance and screenshots.
- Coverage: the new pure modules are fully covered; raise the floor in `vitest.config.ts` if the
  total goes up.

## Open questions for the owner

Each has a default above; change any of them without touching the design:

- Economy numbers (§1): lesson 5, perfect +3, daily lesson cap 40, quests 5/10/15, milestones
  20/75/200/500, freeze 75, refill 30.
- Milestones once ever, rather than again each time a streak is rebuilt.
- Unclaimed quests expire at midnight, rather than allowing a one-day grace.
- Freezes never partially bridge a gap. Duolingo-style "use them anyway" would burn them
  without saving the streak.
