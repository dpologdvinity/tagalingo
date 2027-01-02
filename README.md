# Tagalingo

[![CI](https://github.com/dpologdvinity/tagalingo/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/dpologdvinity/tagalingo/actions/workflows/ci.yml)
[![CodeQL](https://github.com/dpologdvinity/tagalingo/actions/workflows/codeql.yml/badge.svg?branch=master)](https://github.com/dpologdvinity/tagalingo/actions/workflows/codeql.yml)
[![WCAG 2.2 AA](https://img.shields.io/badge/WCAG_2.2-AA_checked_in_CI-0f8287)](e2e/accessibility.spec.ts)
[![Node 24](https://img.shields.io/badge/node-24-339933?logo=node.js&logoColor=white)](package.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

Learn Tagalog (Filipino) five minutes at a time. Tagalingo is a gamified language-learning
web app for English speakers: short lessons of mixed exercises, a daily streak and XP goal, a
weekly leaderboard (the _Barkada League_), a skill path that unlocks in order, and hearts that
refill over time. The mascot is Tala, a Philippine tarsier.

Lesson content is generated from a hand-written word list — by Claude when an API key is set,
or by an offline template generator otherwise — and every exercise is **reviewed by hand** in
the built-in content Studio before learners ever see it. Verb forms come from a rule-based
morphology engine, and every verb table is reviewed by hand before a drill may use it.

## What's in version 1

- **Lessons:** 8–12 exercises mixing five types: pick the meaning, fill in the blank, build a
  sentence from word tiles, match pairs, and type the translation. Typed answers forgive case,
  punctuation, accents and a single typo. Mistakes come back at the end of the lesson.
- **Streaks and daily goals:** the streak counts calendar days in your own timezone. Pick a goal
  of 10, 20, 30 or 50 XP per day.
- **XP and tiered weekly leagues:** earn XP and you join a cohort of up to 30 learners in your tier
  (ten tiers, Bronze to Diamond). The week runs Monday 00:00 to Monday 00:00 UTC; afterwards the top
  seven move up, the bottom five move down (cohorts under ten never demote), and first to third place
  earn 20, 15 and 10 gems. `/leaderboard` shows your cohort with its zones, plus an "All learners" board.
- **Skill path:** 28 units and 61 skills; stops unlock in order. Skills whose content is still in
  review show as locked until it's approved.
- **Hearts:** 5 maximum. A wrong answer costs one, and one comes back every 30 minutes.
- **Content Studio** (`/studio`, reviewers only): generate drafts, preview each exercise as a
  learner sees it with lint warnings, then edit, approve or reject. Grammar has its own review
  pages (see [Reviewing grammar](#reviewing-grammar)).

### Added in 1.1: richer lessons

- **Eight exercise types:** the five above plus **listening** (hear it, pick the meaning),
  **speaking** (graded by speech recognition, with a no-penalty "Can't speak now") and
  **dialogues** (choose the next line of a conversation). There is no picture exercise: emoji
  can be read more than one way, so they only decorate flashcards, next to the meaning.
- **Audio everywhere:** speaker buttons on Tagalog text. Google Cloud TTS is used if
  `GOOGLE_TTS_API_KEY` is set; otherwise the browser's own Filipino voice, or the text is shown.
- **Practice:** review any finished skill, or a whole unit. It works with 0 hearts, never costs
  hearts, and wins one back.
- **Skill pages:** original grammar tips, flip-card flashcards with audio, and conversations from
  finished lessons. Play an entire conversation at normal or slow speed, then open the transcript
  to check what you heard.
- **"Sounds of Tagalog"** pronunciation guide, linked from the first unit.
- **Chat with Tala:** a beginner conversation partner, using Claude with a key or an offline
  scripted tutor without one. Type in Tagalog or dictate an editable message on a supported browser.

### Added in 1.2: the grammar engine

Grammar is taught and drilled, not only noted. 21 patterns (po and opo, the pronouns, ng objects,
linkers, nasa/nasaan/saan, ba-questions, how um- and mag- verbs change with aspect, comparing with
mas … kaysa, kasi and kaya, object focus with -in and i-, kung and sana, can and managed to with maka-, feelings with nakaka-,
and more) each have a short card, and 132 verb tables list each verb's forms by aspect.

- **Grammar cards in lessons:** the lesson that teaches a pattern opens its first drill with a
  card: the rule, a table and examples. It isn't graded and costs no hearts. You see each card
  once; a lesson you quit halfway leaves it unseen. Later lessons that only reuse the pattern show
  just the **?** chip.
- **"?" help chip:** every exercise on a pattern you've seen has a small **?** that reopens its
  card without affecting your answer.
- **Four new drill types:** _conjugate_ (fill the verb in a sentence), _find the root_, _transform_
  a sentence (build or type the changed version) and _paradigm_ (complete a verb table in Mga Pandiwa).
  These drills require a listed answer. Feedback can identify the verb form you used and the one
  the sentence needs.
- **Grammar page** (`/grammar`): every pattern in course order with its card, a strength meter
  (new, learning, solid or mastered) and a **Practise this** button, plus **Practise your weakest
  grammar** at the top. Strength rises with correct first answers and fades about 21 days after
  you last practised, so the meter shows what you'd still remember. Patterns unlock when you
  finish the lesson that teaches them; locked ones show only where they unlock.
- **Skill pages:** a Grammar section with the skill's pattern cards and, once you've finished the
  lesson that drills them, its verb tables. The learning path lists the patterns each skill
  teaches.
- **Word lookup:** underlined verbs in grammar-card examples and Tala’s replies open the reviewed
  table with the root, affix and matching forms.

### Added in 1.3: rewards

- **Gems:** 5 for a lesson, +3 for a perfect one (at most 40 a day from lessons), and one-time
  bonuses for your first 7, 30, 100 and 365-day streaks. Repeating a lesson on the same day pays
  nothing, and practice pays only through quests and milestones.
- **Daily quests:** three a day (easy, medium, hard) such as "Earn 30 XP" or "Get 3 grammar drills
  right", worth 5, 10 and 15 gems when you claim them. Unclaimed quests expire at local midnight.
- **Shop** (`/shop`): a **streak freeze** (75 gems, hold at most 2) covers a missed day, a
  **heart refill** (30 gems) fills your hearts, and **Double XP** (100 gems, 15 minutes, see below). A freeze is only used when it can save the whole
  streak, so it never burns for nothing, and the Learn page says what happened.
- **Fair by construction:** every gem is a row in an append-only ledger and the balance is
  checked against it, so gems can't be duplicated by double clicks or two tabs. The numbers are
  constants in `src/lib/game/gems.ts`, `shop.ts` and `quests.ts`.

### Added in 1.4: achievements and celebrations

- **Achievements** (`/achievements`, and a card on your profile): seventeen tiered badges such as
  **Wildfire** (streak days), **Sage** (total XP), **Scholar** (lessons), **Sharpshooter** (perfect
  lessons), **Quest Master**, **Grammarian** (patterns mastered), **Wordsmith**, **Night Owl**,
  **Early Bird**, **Regular**, **Barkada Champion** (league wins), **Climber** (league tier), **Friendly** (people you follow), **Unit Champion** (unit checkpoints passed) and **Storyteller** (stories read). Each tier pays gems once. Progress is computed from what you have
  already done, so existing learners get their badges (and gems) with their next lesson or quest claim.
- **Celebrations:** finishing a lesson plays a short fanfare, a perfect lesson, a longer streak, a
  reached daily goal, a claimed quest or a new badge adds confetti, and new badges are listed on the
  results screen. Right and wrong answers have their own sounds. All sounds are generated in the
  browser (no audio files), start only after you have interacted with the page, and can be turned
  off under **Sound effects** in your profile settings. Confetti and other motion follow your
  device's "reduce motion" setting.

### Settings, your data and the installable app

- **Theme:** Match my device, Light or Dark, under **Theme** in your profile settings. It is saved on your
  account, so it follows you across devices, and pages arrive already in the right theme.
- **Download my data** (profile, "Your data") gives one JSON file with your record; **Delete account** removes
  the account and everything in it after you type `DELETE` or your email. The shared demo account can't be deleted.
- **Forgot password and email confirmation:** "Forgot your password?" on the log-in page emails a link (1 hour,
  works once) to choose a new one; the reply is the same whether or not the address has an account, and a reset
  logs out every device. After sign-up a confirmation email goes out; learning works without it, under a
  dismissible banner with "Resend". The profile's **Email** card confirms or changes the address: a change needs the
  current password and happens when the learner opens the link sent to the new address. The old address is warned
  when the change is asked for (a password reset cancels it) and told once it happens. All of it needs an email provider (see Configuration); without one the banner and the email card's
  actions are hidden and nothing is sent.
- **Install:** browsers that support it offer to install Tagalingo as an app (opens on your path). Offline,
  a page says so; lessons need a connection. The service worker runs in production builds only.
- **Daily reminder** (profile, "Reminders"): a web-push notification at a time you pick (19:00 by default, in your
  timezone), only on days you haven't reached your daily goal, never more than once a day. A short Tagalog line
  with its English meaning, then one true sentence about your streak: it says when no streak freeze would cover
  the day, and never claims a streak is ending when a freeze would save it. Clicking it opens your path. Shown only
  when the VAPID keys are set; browsers without push (Safari outside the Home Screen) or with notifications blocked
  get an explanation instead of the switch, as does the shared demo account. Turning it off stops reminders on all
  your devices.

### Friends and public profiles

Every learner has a **username** (3 to 20 letters, numbers or underscores, stored in lowercase; sign-up
makes one from your name, and you can change it in your profile settings). **Find friends** at
`/friends`: search by username or name, follow people, copy your profile link and read what the people
you follow have done lately (streak milestones, new achievements, league promotions from the last 14
days). A learner's public profile at `/u/<username>` shows their name, username, join month, streak,
total XP, league tier, top achievements and follower and following counts, with Follow and Unfollow
buttons and a "Report profile" link. **Friends** is a third tab on the league page, ranking you and the
people you follow by this week's XP. Profiles are visible to signed-in learners; **Private profile** in
your settings shows only your name and username and leaves you out of search, lists, friends leagues
and feeds. Names and usernames pass a small abuse list (`src/lib/social/blocklist-data.ts`).

### Monthly challenges and friend streaks

- **Monthly challenge** (a card on `/learn`): one goal per calendar month, rotating through earning 500 XP,
  finishing 30 lessons or practice sessions, reaching your daily goal on 20 days and completing 30 daily quests.
  The card shows a progress bar and the days left in your own month. Completing it pays 100 gems once and a
  permanent badge for that month, shown in a **Monthly badges** row on your profile; missed months show nothing.
  Months follow your timezone, so the challenge resets at your local midnight on the 1st.
- **Friend streaks** (`/friends`, and on both profiles): two learners who follow each other can share a streak.
  One starts it from the other's profile and the other accepts on `/friends`. It grows by one for each day you
  both reach your daily goal, each on your own calendar day, and ends when either of you misses a day. Streak
  freezes don't protect it. Up to five at a time (invites you've sent count), and either friend can end one;
  unfollowing ends it too. Invites are limited to 20 a day.

### Double XP and speed rounds

- **Double XP:** buy it in the shop, or claim all three daily quests in a day for a free 15 minutes.
  While it runs, the XP of lessons, practice and speed rounds counts twice (the bonus is its own
  `boost` row in the XP ledger, and counts toward the daily goal, the league and XP quests). A
  "2× XP" chip with a countdown shows in the header. One boost at a time: buying again while it runs
  is refused; the free one extends a running boost.
- **Speed round** (`/practice/challenge`, a card on Learn): match as many words you have learned as
  you can in 60 seconds. The server keeps the clock and caps the score at what a human can tap, so
  XP (1 per 2 pairs, at most 10 a round, for the first 5 rounds a day) and your personal best can't
  be forged. Speedster and Overdrive are the matching achievements.

### Onboarding, placement and checkpoints

- **Onboarding** (`/onboarding`): after sign-up, three one-question screens: why you are learning Tagalog
  (kept only to tailor the welcome line), your daily XP goal, and whether you are new or want to **Find my
  level**. "Skip for now" keeps the defaults. Learners who signed up before this existed skip it. There is
  no reminder step, because the app has no reminders.
- **Placement test** (`/placement`): an adaptive test of up to two questions per unit plus a few spare (it ends early once you fail a unit, so a beginner answers two or three). Two right answers in a unit move you up a unit, a wrong one
  (or "I don't know") move you down, and the unit you start in is the first one you did not show you know.
  The units before it open on the path. It pays no XP, gems, streak or achievements, and it is not
  learning: the words and grammar of units you were placed past are not marked as learned and
  practice stays empty until you play a lesson. Playing a placed lesson later pays first-time XP.
- **Unit checkpoints** (`/checkpoint/<unit>`): once every lesson of a unit is finished, a 15-question
  review of that unit. 80% (12 of 15) crowns the unit with a trophy on the path and pays 20 gems once;
  retakes are free and unlimited but pay nothing. Crowned units count toward **Unit Champion**.
- **Jump here?** On a locked unit, a test-out (`/test-out/<unit>`) asks the same kind of 15 questions
  about the unit before it. 80% opens every lesson before the unit you jumped to. One try per unit per hour.
- Tests show no right or wrong as you go and never send an answer to the browser before you submit.
  Speaking and match-pairs exercises are left out (the first needs a microphone, the second cannot be
  answered wrongly).

### Spaced review

The Learn page brings back exercises from lessons you’ve finished. A missed first answer comes back
after one day and a correct first answer after a week. Only completed sessions update the queue.
Reviews work without a microphone and start with the oldest items due.

### Stories

`/stories` (in the side rail, and a card on Learn) lists short Tagalog stories by unit, told only with
words the course has taught by the end of that unit. A unit's story opens when you finish the unit's first
lesson; a locked one shows which lesson opens it. In a story (`/stories/<slug>`) the lines appear one at a
time, each with its speaker, a **Listen** button, a **Show translation** toggle and dotted words you can tap
for their meaning. Every few lines a question checks you followed: what happened, the missing word of the
next line, the words of a line put in order, and at the end who said what. A wrong answer can be tried
again (stories have no hearts). Finishing a story counts like a lesson for your streak, daily goal, friend streaks and monthly challenge: the
first read pays 15 XP, or 20 with every question right first time; a replay pays 5. Four stories ship today,
one for each of Units 1-4.

### Words

`/words` lists every word you have learned (its lesson is finished), with its
English, part of speech, an audio button and a strength chip: **New**, **Weak**, **Good** or
**Strong**. Search matches Tagalog or English, a menu filters by skill, and the list sorts weakest
first (the default), A to Z or most recently learned. Verbs with a reviewed table get a **Verb table**
button that opens the same sheet as the grammar page. **Practise weak words** starts a session over
exercises that use your weak words. Strength comes from your first answers to the exercises that
test each word (not ones where it is only a wrong option), and fades with time like grammar strength. Reach the page from the side rail, the
Grammar page or your profile.

### Explain my answer

After any checked answer, right or wrong, the feedback sheet has an **Explain** button. It says what
differs from the accepted answer: a verb's affix or aspect (from the reviewed verb tables), a missing,
extra or swapped marker such as ang, ng or sa, a linker, the word order, or a misspelt word, with the
course meanings of the words involved. It names the grammar pattern the exercise drills, links to its
card on the Grammar page (in a new tab, so the lesson keeps its place) and shows one more example.
It works without any API key, built from the course itself. With `ANTHROPIC_API_KEY` set, Claude
rewrites it as one short paragraph grounded in the same facts; repeats of the same answer are cached
(for 90 days), a daily ceiling (`EXPLAIN_CLAUDE_DAILY_MAX`) caps the spend, and a timeout or error falls
back to the built-in explanation. An explanation is only given for an
answer the server has already graded.

### Market role-play

Open **Chat with Tala** and choose **Try the market role-play**. Ask for fruit, handle a sold-out
item, ask the price, and decide whether to buy. Type a reply or use the microphone on a supported
browser and edit the transcript before sending. Listen to Tala’s lines or reveal translations and
hints when needed. At the end, see which requests Tala understood and sample replies you can try
on another run. The scenario recognizes common market phrases without a tutor API key.

Choose **Listen at the market** for a conversation about prices, quantities and change, or
**Listen at the bus stop** for directions, departure times and fares. Listen for three details,
type or dictate your retelling in Tagalog, then compare with a sample retelling and open the
full transcript. The retelling is for self-checking and isn’t saved or graded.

See [PLAN.md](PLAN.md) for the data model, screens and what's deliberately left out, and
[ARCHITECTURE.md](ARCHITECTURE.md) for how it fits together.

## Prerequisites

- Node.js 24+ and npm
- Docker (for the local Postgres) — or any Postgres 15+ you point `DATABASE_URL` at

No third-party accounts are needed to run it.

## Quick start

```bash
npm install
npm run setup     # starts Postgres in Docker, applies migrations, seeds the course + demo data
npm run dev       # http://localhost:3000
```

Click **Try the demo account** on the login page (or sign in with `demo@tagalingo.app` /
`tagalingo-demo`). The demo learner has a 7-day streak, some finished skills, a place on the
leaderboard, and reviewer access to the Studio.

`npm run db:seed` resets the database to the demo state at any time.

## Configuration

Everything has a working local default, so no `.env` file is required for development. To
override, create `.env` (it's git-ignored) with any of:

| Variable                   | Required in production | Default (dev only)                                                     | Purpose                                                                                                                                                                                                           |
| -------------------------- | ---------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`             | yes                    | `postgresql://tagalingo:tagalingo@localhost:5433/tagalingo`            | Postgres connection string                                                                                                                                                                                        |
| `AUTH_SECRET`              | yes                    | a fixed dev secret (refused in production)                             | Signs session cookies. `npx auth secret`                                                                                                                                                                          |
| `AUTH_TRUST_HOST`          | behind a proxy         | `true` is set in code                                                  | Auth.js host trust                                                                                                                                                                                                |
| `ANTHROPIC_API_KEY`        | no                     | unset                                                                  | Enables Claude for draft generation                                                                                                                                                                               |
| `CONTENT_GENERATOR`        | no                     | `claude` if a key is set, else `stub`                                  | Force `stub` or `claude`                                                                                                                                                                                          |
| `ANTHROPIC_MODEL`          | no                     | `claude-sonnet-5-5`                                                    | Model used for drafts                                                                                                                                                                                             |
| `GOOGLE_TTS_API_KEY`       | no                     | unset (browser voices)                                                 | Server-side Tagalog audio via Google Cloud TTS                                                                                                                                                                    |
| `CHAT_TUTOR`               | no                     | `claude` if a key is set, else `stub`                                  | Force the Chat with Tala tutor                                                                                                                                                                                    |
| `EXPLAIN_CLAUDE_DAILY_MAX` | no                     | `500`                                                                  | Fresh Claude explanations per day across all learners; past it (or at `0`) the built-in explainer answers                                                                                                         |
| `EXPLAINER`                | no                     | `claude` if a key is set, else `stub`                                  | Force "Explain my answer": `stub` is the built-in explainer; `claude` uses `claude-haiku-5-5`                                                                                                                     |
| `HEART_REFILL_MINUTES`     | no                     | `30`                                                                   | Minutes per heart                                                                                                                                                                                                 |
| `CHALLENGE_SECONDS`        | no                     | `60`                                                                   | Length of a speed round, 10 to 300; ignored on Fly (CI uses 10 so the end-to-end specs stay quick)                                                                                                                |
| `APP_VERSION`              | no                     | package version                                                        | Build id returned by `/api/health` (falls back to `VERCEL_GIT_COMMIT_SHA`)                                                                                                                                        |
| `DEMO_CAN_REVIEW`          | no                     | demo is a reviewer outside production                                  | Set `true` to let the public demo account use the Studio in production (not recommended)                                                                                                                          |
| `VAPID_PUBLIC_KEY`         | no                     | unset (reminders hidden)                                               | Web-push public key for daily reminders. `npx web-push generate-vapid-keys`                                                                                                                                       |
| `VAPID_PRIVATE_KEY`        | no                     | unset                                                                  | Its private key; signs each push. A secret: never commit or print it                                                                                                                                              |
| `VAPID_SUBJECT`            | no                     | unset                                                                  | A contact URL for the push services: `https://tagalingo.fly.dev` (or a `mailto:`). All three or none                                                                                                              |
| `CRON_SECRET`              | no                     | unset (route answers 404)                                              | Bearer token for `POST /api/cron/reminders`, at least 32 characters; the same value as the GitHub secret                                                                                                          |
| `EMAIL_PROVIDER`           | no                     | `console` (logs each email with its link); off in production           | Account emails (reset, confirmation, email change): `resend`, `console` (production logs only a redacted line) or `test` (an outbox for the test suites; a production build needs `E2E=true`, and Fly refuses it) |
| `RESEND_API_KEY`           | with `resend`          | unset                                                                  | Resend API key with sending access only. A secret: never commit or print it                                                                                                                                       |
| `EMAIL_FROM`               | with `resend`          | `Tagalingo <no-reply@tagalingo.local>`                                 | Sender, on a domain verified in Resend, e.g. `Tagalingo <hello@mail.example.com>`                                                                                                                                 |
| `APP_URL`                  | no                     | `https://<FLY_APP_NAME>.fly.dev` on Fly, else `http://localhost:$PORT` | Origin that emailed links start with. Never taken from the request's Host header                                                                                                                                  |
| `EMAIL_OUTBOX_FILE`        | no                     | unset                                                                  | With `EMAIL_PROVIDER=test`, also append each email to this JSON-lines file (the e2e suite reads links from it)                                                                                                    |

### Security and operations

- **Startup check:** with `NODE_ENV=production` the server logs the problem and exits with code 1 unless `DATABASE_URL` is
  set and `AUTH_SECRET` is at least 32 characters (and not the development secret). The error lists
  the offending variable names, never their values.
- **Rate limits** (Postgres-backed, shared across instances): log-in 10 attempts per 15 minutes per
  email and 30 per 15 minutes per IP, sign-up 5 per hour per IP, "Generate drafts" 20 per hour per
  reviewer, reminder changes (on, off, time) 30 per hour per learner, authorised reminder runs 12 per hour,
  forgot-password 3 per hour per address and 20 per hour per IP, confirmation resends 5 per hour per learner and 20
  per hour per IP, email changes 5 per day per learner (wrong passwords count). The client address is `Fly-Client-IP` on Fly.io (detected by `FLY_APP_NAME`); elsewhere it is the first `x-forwarded-for` entry, which only a host that overwrites that header makes trustworthy. Optional variables with a bad value log a warning and use their default; only `DATABASE_URL` and `AUTH_SECRET` can stop startup.
- **Push endpoints:** the reminder sender only ever POSTs to the browsers' push services (FCM, Mozilla, Apple,
  Windows), over https on the default port; any other subscription endpoint is refused when it is saved and again
  before each send, so a learner can't point the server at an internal address.
- **Health check:** point the host's probe at `GET /api/health` (200 when the app and database
  respond, 503 otherwise).
- **Headers:** `nosniff`, a strict referrer policy, no framing, a Permissions-Policy that allows only
  the microphone, and HSTS in production. The pages that take an emailed token (`/reset-password`,
  `/verify-email`) send `Referrer-Policy: no-referrer` and `Cache-Control: no-store`. There is no script CSP; see
  ARCHITECTURE.md.
- **Account emails:** link tokens are 32 random bytes, stored only as a SHA-256 hash, compared in constant time,
  single use, and replaced by the next one of their kind. No email or log line carries a tracking pixel, and
  production logs never contain a token.

## Writing lesson content

1. Edit the word list in [`content/tagalog/course.yaml`](content/tagalog/course.yaml): each word
   has a gloss, accepted synonyms, a part of speech and one example sentence pair.
2. Generate drafts — from the Studio ("Generate drafts") or the CLI:
   ```bash
   npm run content:generate -- --skill mga-kulay            # every lesson in the skill
   CONTENT_GENERATOR=claude ANTHROPIC_API_KEY=sk-... npm run content:generate -- --skill mga-kulay --lesson 1
   npx tsx scripts/preview-content.ts mga-kulay             # what the stub would produce, no DB
   ```
3. Review in `/studio`: approve, reject (with a note) or edit each draft. Only approved
   exercises reach learners.
4. `npm run content:export` writes approved exercises to `content/tagalog/exercises/*.json` and
   approved verb tables to `content/tagalog/grammar/verbs.json`. Commit those files so the seed and
   `content:load` can load them on other machines. Export protects a populated `verbs.json` when
   the database has no approved tables (usually the wrong `DATABASE_URL`). Use `-- --force` to override.

### Loading a content release

Run `npm run content:load` against a migrated database. Set `DATABASE_URL` to select the target.
The command validates the checked-in files and applies the release in one transaction. It
preserves learner history, the existing path order, approved exercises and Studio rejections.
Exact matching drafts can be approved in place when this preserves in-progress attempts. The
command prints what it added, approved, restored, retired, reordered, updated and kept, any
conflicting reviews and warnings, and how many superseded stub drafts it deleted.

After loading a release, run `npm run content:generate -- --empty` with the same `DATABASE_URL`
to prepare Studio drafts for lessons with no exercises. The command uses the offline generator
and skips lessons with existing drafts, approvals or rejections. It is safe to rerun after a
partial run. A fresh seed also fills empty lessons, including those in partially reviewed skills.

New units, skills and exercises append after existing content. Add lessons at the end of a skill.
Lesson identity uses its position in the skill, so the loader rejects a different title at an
existing position. New lessons in earlier skills can become prerequisites on the existing path.
After a load, each shipped lesson's approved exercises are exactly the ones in its file, in the
file's order. Exercise payloads are never edited in place: a changed payload is a new exercise,
and the previous version is **retired** (status `RETIRED`). A retired exercise is never served,
reviewed or exported again, but it keeps its answers and review history, and an attempt already
in progress can still grade and finish it (attempts from before exercise snapshots simply no longer
require it). Reverting the edit restores the original row. Edited
verb tables in `verbs.json` are updated in place.

The loader only retires or updates rows the release owns: rows whose content is still what a
release loaded (`releasedHash`, see `src/lib/content/released.ts`). An exercise approved or
edited in Studio and not exported yet is kept, after the release's exercises, and listed as a
`warning:` line; export it with `content:export` or reject it in Studio. A verb table edited in
Studio is a `conflict:` and keeps the Studio edit. Re-running the same release changes nothing
and keeps existing IDs.

### Stories

Each story is one file, `content/tagalog/stories/<slug>.json`: its unit, its position among the unit's
stories, a Tagalog title and its English, a review note, the speakers, and the steps in reading order
(`line`, `meaning`, `missing_word`, `order`, ending with one `match_speakers`). `parseStory`
(`src/lib/content/story-schema.ts`) holds every story to 8-14 lines and 4-6 questions, and the vocabulary
check allows only words taught up to the end of the story's unit (plus function words, names and forms of
those units' verbs). `npm run content:check` validates and lists them. `content:load` loads them in the same
transaction as the exercises: an edited story gets a new version and the old one is retired (a read in
progress finishes on the version it started), a story dropped from the files keeps its row and learners'
progress, and a re-run changes nothing. Stories are read-only in the Studio.

### Grammar content

Grammar patterns (cards and drill ingredients), each skill's `verbs:` and each lesson's
`teaches:` / `uses:` live in `course.yaml` too. Verb tables are drafted from the engine's rules:

```bash
npm run grammar:draft                                    # draft a table for every verb x affix that has none
CONTENT_GENERATOR=stub npm run content:generate -- --skill pagkain --grammar-only   # add only the grammar drills
```

`--grammar-only` keeps the lesson's existing exercises and adds the new grammar drills as drafts;
run it again and nothing is duplicated. Drills are built from the stub generator and only from
_approved_ verb tables, so review the tables first. The Claude generator writes vocabulary
drills only. [CONTRIBUTING.md](CONTRIBUTING.md) has the full workflow.

### Reviewing grammar

- `/studio/verbs`: one card per verb and affix. Correct any wrong cell (a comma separates accepted
  spellings; the first is the one learners see), then approve or reject. Learners only ever see
  approved tables.
- `/studio/grammar`: every grammar card as learners read it, a **Flag a problem** note on each
  and the open flags gathered at the top. Card text is fixed in `course.yaml` with a normal commit.
- `/studio/skills/…`: each exercise shows its pattern tags (editable) and warnings. Verb drills
  are re-checked against the approved tables, so correcting a table warns on any drill that no
  longer matches.

## Scripts

| Command                      | What it does                                                |
| ---------------------------- | ----------------------------------------------------------- |
| `npm run dev`                | Dev server                                                  |
| `npm run build` / `start`    | Production build / server                                   |
| `npm run setup`              | Postgres up + migrate + seed                                |
| `npm run db:seed`            | Reset to demo data                                          |
| `npm run icons`              | Regenerate the install icons from `public/icon.svg`         |
| `npm run lint`               | ESLint                                                      |
| `npm run typecheck`          | TypeScript                                                  |
| `npm test`                   | Unit tests (Vitest)                                         |
| `npm run test:integration`   | Server tests on a real Postgres (`tagalingo_test` database) |
| `npm run test:e2e`           | Playwright, desktop + mobile, against `next start`          |
| `npm run content:generate`   | Draft exercises from the word list (`-- --grammar-only`)    |
| `npm run content:export`     | Save approved exercises and verb tables to the repo         |
| `npm run content:load`       | Load reviewed content while preserving learner history      |
| `npm run content:check`      | Validate the shipped content and print a report             |
| `npm run grammar:draft`      | Draft verb tables from the course's `verbs:` for review     |
| `npm run user:make-reviewer` | Give an account Studio access (`-- --email …`)              |
| `npm run reminders:send`     | Send the daily reminders that are due (by hand; see below)  |

## Deploying

Any Node host plus managed Postgres works. A straightforward setup:

1. Create a Postgres database (Neon, Supabase, Railway, RDS…) and copy its connection string.
2. Import the repo into Vercel (or Render, Railway, Fly). Set `DATABASE_URL` and `AUTH_SECRET`
   (and optionally `ANTHROPIC_API_KEY`).
3. Build command `npm run build`; run migrations on deploy with `npx prisma migrate deploy`
   (on Vercel, prefix the build command: `npx prisma migrate deploy && npm run build`).
4. Run `DATABASE_URL=... npm run content:load` to install the reviewed course or load a later
   release. Sign up in the app, then grant yourself Studio access with
   `DATABASE_URL=... npm run user:make-reviewer -- --email you@example.org`.

### Fly.io

The repo ships a `Dockerfile` and `fly.toml` (one `shared-cpu-1x` 512 MB machine in `sin` that stops
when idle, plus a one-node unmanaged Fly Postgres, roughly $2-5 a month). First deploy:

```bash
fly apps create tagalingo
fly postgres create --name tagalingo-db --region sin --vm-size shared-cpu-1x \
  --initial-cluster-size 1 --volume-size 1
fly postgres attach tagalingo-db --app tagalingo          # sets the DATABASE_URL secret
openssl rand -base64 32 | fly secrets set AUTH_SECRET="$(cat)" --app tagalingo
fly deploy --ha=false --build-arg APP_VERSION=$(git rev-parse --short HEAD)  # release_command: migrate deploy, then content:load
fly machine start --app tagalingo   # the machine must be running; auto-stop stops it when idle
fly ssh console --app tagalingo -C "npm run db:seed"      # once: course content + demo account
```

Every deploy's release command runs `prisma migrate deploy` and then `npm run content:load`. The load
is idempotent and keeps learner history, reviews and ids (an unchanged release changes nothing; the
first load after the `Word.lessonOrder` migration fills that column, which the Words page and
Wordsmith need). A release the loader rejects (for example a changed lesson title at an existing
position) fails the deploy before any new machine starts, so fix `course.yaml` and redeploy. Run
`fly ssh console -C "npm run db:seed"` only on a new database: it wipes the one it runs on.

`fly postgres attach` prints the connection string once; do not paste it anywhere. Unmanaged
Postgres was chosen for cost.

**Backups.** The DB volume has daily scheduled snapshots kept 7 days
(`fly volumes update <vol-id> -a tagalingo-db --scheduled-snapshots --snapshot-retention 7`; the first
snapshot appears within a day). List them with `fly volumes snapshots list <vol-id> -a tagalingo-db`.
Restore by creating a new volume from one (`fly volumes create pg_data --snapshot-id <id> -a tagalingo-db
--region sin`) and starting a machine on it, or use `fly postgres create --snapshot-id`. For a manual
dump, proxy the database and run `pg_dump` with the DB user's credentials (from the attach step; never
commit or paste them):

```bash
fly proxy 15432:5432 -a tagalingo-db &
pg_dump "postgresql://<user>:<password>@localhost:15432/tagalingo" -Fc -f tagalingo.dump
```

Restore a dump with `pg_restore --clean -d <url> tagalingo.dump`. Take a manual dump before any risky
migration.

Machines are health-checked with `GET /api/health` (200 only when the database answers; 30 s grace period). Redeploy with `fly deploy --build-arg APP_VERSION=$(git rev-parse --short HEAD)` (the build id `/api/health` reports; without the argument it shows the package version); list releases with `fly releases` and roll back by deploying an
earlier image (`fly deploy --image <ref from fly releases --image>`). A rollback does not revert the schema (migrations only go forward), so a destructive migration needs a
DB restore. Optional keys:
`fly secrets set ANTHROPIC_API_KEY=... GOOGLE_TTS_API_KEY=...`. Custom domain: `fly certs add <domain>`.
Seeding wipes the database and refuses to run once real accounts exist (see `SEED_FORCE`), so
later content updates use `npm run content:load` instead.

### Daily reminders

Reminders are sent by `POST /api/cron/reminders`, called every 15 minutes (at :07, :22, :37 and :52) by the
`reminders cron` GitHub Actions workflow. The route ships with the app, so every deploy updates it, and the request
wakes the stopped Fly machine. It needs `Authorization: Bearer $CRON_SECRET` and answers 404 while `CRON_SECRET`
is unset. Sending is safe at any interval and when two runs overlap: each learner's reminder is claimed under their
row lock, once per local day. A late or dropped run only makes a reminder late. Reminder times stop at 23:00, and a
push expires at the learner's midnight, so a reminder never arrives on the wrong day. `npm run reminders:send`
runs the same sender by hand (or from cron on another host).

```bash
npx web-push generate-vapid-keys --json > vapid.json      # keep the pair: new keys orphan every subscription
openssl rand -base64 32 > cron-secret.txt
fly secrets set --app tagalingo VAPID_SUBJECT="https://tagalingo.fly.dev" \
  VAPID_PUBLIC_KEY="$(jq -r .publicKey vapid.json)" VAPID_PRIVATE_KEY="$(jq -r .privateKey vapid.json)" \
  CRON_SECRET="$(cat cron-secret.txt)"
gh secret set CRON_SECRET < cron-secret.txt               # the same value, for the workflow
```

Store both files in a password manager and delete them. `VAPID_SUBJECT` is the site's own URL, so no personal
address goes to the push services. The workflow posts to `https://tagalingo.fly.dev/api/cron/reminders`; set the
`REMINDERS_CRON_URL` repository variable to point it elsewhere. Until `CRON_SECRET` is set the workflow ends with a
notice. GitHub disables scheduled workflows after 60 days without repository activity: re-enable it in the Actions
tab. Each run's log shows counts only: learners reminded, pushes delivered, failed and subscriptions removed.

### Account emails

Password reset, email confirmation and email change send mail through [Resend](https://resend.com). Until it is set
up the app runs without them: forgot-password still answers with its usual message (and logs a warning without the
token), the confirmation banner and the email card's actions are hidden, and nothing crashes. To switch it on, add
and verify a sending domain in Resend (it gives the SPF and DKIM DNS records), leave open and click tracking off
for it, create an API key with sending access only, then:

```bash
fly secrets set --app tagalingo EMAIL_PROVIDER=resend EMAIL_FROM="Tagalingo <hello@mail.example.com>" \
  RESEND_API_KEY="re_..."                                 # paste the key; don't keep it in shell history
```

Links point at `https://tagalingo.fly.dev` (from `FLY_APP_NAME`); set `APP_URL` for a custom domain. A
half-configured provider logs a warning naming the missing variable at startup and leaves email off.

## Continuous integration

Every push and pull request to `master` runs the full pipeline in GitHub Actions. Most checks
test something specific to Tagalingo:

| Check                       | What it guards                                                                                                   |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Lint, typecheck, unit tests | Prettier, ESLint, TypeScript, Vitest with a coverage floor on `src/lib`                                          |
| Course content              | Every shipped exercise parses and belongs to a real skill and lesson; the run summary shows exercises per skill  |
| Dependencies                | `npm audit` on production deps, Dependabot (grouped, minor/patch auto-merged), dependency review on PRs          |
| Schema drift                | The committed migrations produce exactly `schema.prisma`                                                         |
| Integration + end-to-end    | Server tests on Postgres; Playwright on desktop and mobile against a production build                            |
| Answer secrecy              | Records what the browser receives when a lesson or practice session starts and fails if any answer is in it      |
| Accessibility               | axe-core scans every screen, a lesson and its feedback panel against WCAG 2.2 AA                                 |
| Page weight                 | A JavaScript budget per key screen, with a table in the run summary                                              |
| Screenshots                 | Key screens on desktop and mobile, posted as one comment on each pull request                                    |
| CodeQL, actionlint          | Code scanning (weekly too) and linting of the workflows themselves                                               |
| PR hygiene                  | Conventional Commit titles, area labels from the files changed                                                   |
| Claude reviews              | A code review on new PRs, a Tagalog language review on content PRs, and `@claude` on issues and PRs (owner only) |

Pushing a `v*` tag drafts a GitHub release.

## Content status

The shipped exercises for all twenty-eight units (1,579 of them, 192 of which are grammar drills), plus
the dialogues, tips, pronunciation guide, 21 grammar cards and 132 verb tables, were written or
generated and reviewed with AI. Units 4–8 cover shopping, eating out, making plans, school and
work; Units 9–12 cover health, weather and feelings, free time and travel; Units 13–16 cover
holidays and customs, phones and the internet, nature and typhoon safety, and money and errands;
Units 17–20 cover family and chores, clothes and appearance, emergencies and public services, and
telling stories about the past; Units 21–24 cover cooking, renting and the barangay, the news and
opinions, and dreams and plans; Units 25–28 cover history and heroes, beliefs and customs, music and
art, and love and feelings. **They still need a
review by a native Tagalog speaker.** All lesson content is original to Tagalingo.
