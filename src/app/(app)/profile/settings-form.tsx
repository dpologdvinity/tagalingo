"use client";
/** Settings form: name, username, profile privacy, daily goal (radio cards), timezone, theme and sound effects. */
import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { updateSettingsAction } from "@/app/actions/settings";
import { DAILY_GOALS } from "@/lib/game/goals";
import { Button } from "@/components/ui";
import { THEMES, THEME_LABELS, type Theme } from "@/lib/theme";

function Save() {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending}>
      {pending ? "Saving…" : "Save settings"}
    </Button>
  );
}

export function SettingsForm(props: {
  name: string;
  username: string | null;
  profilePrivate: boolean;
  dailyGoalXp: number;
  timezone: string;
  timezones: string[];
  soundEffects: boolean;
  theme: Theme;
}) {
  const [state, action] = useActionState(updateSettingsAction, undefined);
  const field = "w-full rounded-2xl border-2 border-line bg-surface px-4 py-3 outline-none focus:border-lagoon-bright";
  return (
    <form action={action} className="space-y-5">
      <label className="block">
        <span className="mb-1 block font-bold">Name</span>
        <input name="name" defaultValue={props.name} maxLength={40} required className={field} />
      </label>

      <label className="block">
        <span className="mb-1 block font-bold">Username</span>
        <span id="username-hint" className="mb-2 block text-sm text-ink-soft">
          3 to 20 letters, numbers or underscores. It is the link friends use to find you.
        </span>
        <input
          name="username"
          defaultValue={props.username ?? ""}
          minLength={3}
          maxLength={20}
          pattern="[A-Za-z0-9_]+"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-describedby="username-hint"
          className={field}
        />
      </label>

      <label className="flex cursor-pointer items-start gap-3 rounded-2xl border-2 border-line px-4 py-3 has-[:checked]:border-lagoon-bright has-[:checked]:bg-lagoon-soft">
        <input
          type="checkbox"
          name="profilePrivate"
          defaultChecked={props.profilePrivate}
          className="mt-1 size-4 accent-lagoon"
        />
        <span>
          <span className="block font-bold">Private profile</span>
          <span className="text-sm text-ink-soft">
            Your profile page shows only your name and username. You are left out of search, follower lists, friends
            leagues and activity feeds, and nobody can follow you. Your name and weekly XP still appear in the weekly
            league you are in, which is a shared competition.
          </span>
        </span>
      </label>

      <fieldset>
        <legend className="mb-2 font-bold">Daily goal</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {DAILY_GOALS.map((g) => (
            <label
              key={g.xp}
              className="flex cursor-pointer items-center gap-3 rounded-2xl border-2 border-line px-4 py-3 has-[:checked]:border-lagoon-bright has-[:checked]:bg-lagoon-soft"
            >
              <input
                type="radio"
                name="dailyGoalXp"
                value={g.xp}
                defaultChecked={g.xp === props.dailyGoalXp}
                className="accent-lagoon"
              />
              <span>
                <span className="block font-bold">
                  {g.label}: {g.xp} XP
                </span>
                <span className="text-sm text-ink-soft">{g.hint}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <label className="block">
        <span className="mb-1 block font-bold">Timezone</span>
        <span className="mb-2 block text-sm text-ink-soft">Your streak day ends at midnight here.</span>
        <select name="timezone" defaultValue={props.timezone} className={field}>
          {props.timezones.map((tz) => (
            <option key={tz} value={tz}>
              {tz.replace(/_/g, " ")}
            </option>
          ))}
        </select>
      </label>

      <fieldset>
        <legend className="mb-1 font-bold">Theme</legend>
        <p className="mb-2 text-sm text-ink-soft">
          Applies on every device you sign in on. “Match my device” follows its light or dark setting.
        </p>
        <div className="grid gap-2 sm:grid-cols-3">
          {THEMES.map((t) => (
            <label
              key={t}
              className="flex cursor-pointer items-center gap-3 rounded-2xl border-2 border-line px-4 py-3 has-[:checked]:border-lagoon-bright has-[:checked]:bg-lagoon-soft"
            >
              <input type="radio" name="theme" value={t} defaultChecked={t === props.theme} className="accent-lagoon" />
              <span className="font-bold">{THEME_LABELS[t]}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <label className="flex cursor-pointer items-start gap-3 rounded-2xl border-2 border-line px-4 py-3 has-[:checked]:border-lagoon-bright has-[:checked]:bg-lagoon-soft">
        <input
          type="checkbox"
          name="soundEffects"
          defaultChecked={props.soundEffects}
          className="mt-1 size-4 accent-lagoon"
        />
        <span>
          <span className="block font-bold">Sound effects</span>
          <span className="text-sm text-ink-soft">
            Chimes for right and wrong answers and little fanfares for finished lessons and achievements. Confetti and
            other motion follow your device’s “reduce motion” setting.
          </span>
        </span>
      </label>

      <div className="flex items-center gap-4">
        <Save />
        <p role="status" className={state?.error ? "font-bold text-gumamela-fg" : "font-bold text-lagoon-fg"}>
          {state?.error ?? (state?.ok ? "Saved." : "")}
        </p>
      </div>
    </form>
  );
}
