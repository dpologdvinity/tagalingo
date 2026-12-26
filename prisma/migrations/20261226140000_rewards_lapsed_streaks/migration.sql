-- Data step for streak freezes (v1.3). Before this release a lapsed streak kept a stale
-- "currentStreak" > 0 (the header derived 0 from "lastStreakDay"), and "streakBrokenOn" is NULL for
-- everyone. Without this step the first request after the deploy would judge every long-lapsed
-- learner's streak "broken today" and show "Your N-day streak ended" for a streak the header has
-- shown as 0 for weeks. "lastStreakDay" is a local-day "YYYY-MM-DD" string, which sorts like a date.
-- Two days before the UTC date is a lapse in every timezone (offsets are within +-14 h), so streaks
-- that settlement may still bridge or announce correctly are left alone. "longestStreak" is untouched.
UPDATE "User"
SET "currentStreak" = 0
WHERE "lastStreakDay" IS NOT NULL
  AND "lastStreakDay" < to_char(current_date - 2, 'YYYY-MM-DD')
  AND "currentStreak" > 0;
