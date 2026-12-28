"use client";
/**
 * The "Daily reminder" settings: a switch that turns web-push reminders on in this browser (asking for notification
 * permission and subscribing through the service worker) or off on every device, and the time they come at.
 *
 * Before it can offer the switch it checks what the browser allows, so a learner never meets a switch that can't
 * work: without push support (or in a development build, where the service worker is off) it explains why, and with
 * notifications blocked it says where to allow them. The switch shows "on" only when this browser's subscription is
 * one the server holds for this learner.
 */
import { useEffect, useState } from "react";
import { setReminderTimeAction, turnOffRemindersAction, turnOnRemindersAction } from "@/app/actions/reminders";
import { Button } from "@/components/ui";
import { registerServiceWorker, SERVICE_WORKER_ENABLED } from "@/components/service-worker-register";
import { applicationServerKey, isSameKey } from "@/lib/reminders/browser-key";
import { formatReminderTime, LATEST_REMINDER_MINUTES } from "@/lib/reminders/schedule";

type Support = "checking" | "demo" | "unsupported" | "development" | "denied" | "ready";

const UNSUPPORTED =
  "This browser can’t show reminders from websites. On an iPhone or iPad, add Tagalingo to your Home Screen (Share, then Add to Home Screen), open it from there and turn reminders on.";
const DEVELOPMENT = "Reminders need the service worker, which only runs in a production build.";
const DEMO = "The shared demo account can’t get reminders. Create your own account to turn them on.";
const DENIED =
  "Notifications are blocked for Tagalingo. Allow them in your browser’s site settings, then reload this page to turn reminders on.";

/** What to say instead of the switch, for each state that can't offer one. */
const EXPLANATIONS: Partial<Record<Support, string>> = {
  demo: DEMO,
  unsupported: UNSUPPORTED,
  development: DEVELOPMENT,
  denied: DENIED,
};

function pushSupported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

/** This browser's current push subscription, if the worker is registered and has one. */
async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration("/");
  return (await registration?.pushManager.getSubscription()) ?? null;
}

/** Subscribe this browser, reusing its subscription unless it was made with an older VAPID key. */
async function subscribe(publicKey: string): Promise<PushSubscription> {
  await registerServiceWorker();
  const registration = await navigator.serviceWorker.ready;
  const key = applicationServerKey(publicKey);
  const existing = await registration.pushManager.getSubscription();
  if (existing && isSameKey(existing.options.applicationServerKey, key)) return existing;
  await existing?.unsubscribe();
  return registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
}

export function ReminderSettings(props: {
  /** The VAPID public key (URL-safe base64). */
  publicKey: string;
  /** The saved time, minutes after local midnight. */
  minutes: number;
  /** Endpoints of the browsers the server sends this learner's reminders to. */
  savedEndpoints: string[];
  timezone: string;
  /** The shared demo account: reminders would reach everyone who tried the demo, so it only gets an explanation. */
  isDemo: boolean;
}) {
  const [support, setSupport] = useState<Support>("checking");
  const [on, setOn] = useState(false);
  // Devices other than this browser that get this learner's reminders (so "off" here isn't mistaken for off).
  const [otherDevices, setOtherDevices] = useState(0);
  const [time, setTime] = useState(formatReminderTime(props.minutes));
  const [savedTime, setSavedTime] = useState(time);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      let next: Support;
      let subscribed = false;
      let others = 0;
      if (props.isDemo) next = "demo";
      else if (!pushSupported()) next = "unsupported";
      else if (!SERVICE_WORKER_ENABLED) next = "development";
      else if (Notification.permission === "denied") next = "denied";
      else {
        next = "ready";
        const sub = await currentSubscription().catch(() => null);
        subscribed = Notification.permission === "granted" && !!sub && props.savedEndpoints.includes(sub.endpoint);
        others = props.savedEndpoints.filter((endpoint) => endpoint !== sub?.endpoint).length;
      }
      if (!live) return;
      setSupport(next);
      setOn(subscribed);
      setOtherDevices(others);
    })();
    return () => {
      live = false;
    };
  }, [props.savedEndpoints, props.isDemo]);

  async function turnOn() {
    const permission = await Notification.requestPermission();
    if (permission === "denied") return setSupport("denied");
    if (permission !== "granted") {
      return setMessage({ text: "Allow notifications when your browser asks, to turn reminders on.", error: true });
    }
    let sub: PushSubscription;
    try {
      sub = await subscribe(props.publicKey);
    } catch {
      return setMessage({ text: "This browser couldn’t set up reminders. Try again in a moment.", error: true });
    }
    const result = await turnOnRemindersAction(sub.toJSON(), time);
    if (!result.ok) return setMessage({ text: result.error, error: true });
    setOn(true);
    setSavedTime(time);
    setMessage({
      text: `Reminders are on. They come at or soon after ${time} on days you haven’t reached your daily goal.`,
    });
  }

  async function turnOff() {
    const result = await turnOffRemindersAction();
    if (!result.ok) return setMessage({ text: result.error, error: true });
    // The server has forgotten every device; dropping this browser's subscription too is tidy, not required.
    await (await currentSubscription().catch(() => null))?.unsubscribe().catch(() => false);
    setOn(false);
    setOtherDevices(0);
    setMessage({ text: "Reminders are off on all your devices." });
  }

  /**
   * Run one change at a time. While one runs the controls are only `aria-disabled`: really disabling the focused
   * switch or button would drop keyboard focus to the page.
   */
  async function run(task: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      await task();
    } catch {
      setMessage({ text: "Something went wrong. Try again in a moment.", error: true });
    } finally {
      setBusy(false);
    }
  }

  async function saveTime() {
    const result = await setReminderTimeAction(time);
    if (!result.ok) return setMessage({ text: result.error, error: true });
    setSavedTime(time);
    setMessage({ text: `Saved. Reminders now come at or soon after ${time}.` });
  }

  const explanation = EXPLANATIONS[support] ?? null;

  return (
    <div className="space-y-4">
      <p className="text-ink-soft">
        A notification at your chosen time on days you haven’t reached your daily goal yet. At most one a day, and it
        tells you when no streak freeze would cover the day.
      </p>

      {explanation ? (
        <p className="rounded-2xl border-2 border-line px-4 py-3">{explanation}</p>
      ) : (
        <>
          <label className="flex cursor-pointer items-start gap-3 rounded-2xl border-2 border-line px-4 py-3 has-[:checked]:border-lagoon-bright has-[:checked]:bg-lagoon-soft has-[:disabled]:cursor-not-allowed">
            <input
              type="checkbox"
              role="switch"
              checked={on}
              disabled={support === "checking"}
              aria-disabled={busy}
              onChange={(e) => run(e.target.checked ? turnOn : turnOff)}
              className="mt-1 size-4 accent-lagoon"
            />
            <span>
              <span className="block font-bold">Daily reminder</span>
              <span className="text-sm text-ink-soft">Turning it off stops reminders on all your devices.</span>
            </span>
          </label>

          {!on && otherDevices > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              <p>
                Reminders are on for {otherDevices} other {otherDevices === 1 ? "device" : "devices"}.
              </p>
              <Button type="button" variant="secondary" aria-disabled={busy} onClick={() => run(turnOff)}>
                Turn off on all devices
              </Button>
            </div>
          )}

          <div className="flex flex-wrap items-end gap-3">
            <label className="block">
              <span className="mb-1 block font-bold">Reminder time</span>
              <span id="reminder-time-hint" className="mb-2 block text-sm text-ink-soft">
                At or soon after this time, in your timezone ({props.timezone.replace(/_/g, " ")}). Any time up to
                23:00.
              </span>
              <input
                type="time"
                name="reminderTime"
                required
                min="00:00"
                max={formatReminderTime(LATEST_REMINDER_MINUTES)}
                value={time}
                onChange={(e) => {
                  setTime(e.target.value);
                  // An earlier "on at 19:00" or "Saved" would contradict the unsaved time.
                  setMessage(null);
                }}
                aria-describedby="reminder-time-hint"
                className="rounded-2xl border-2 border-line bg-surface px-4 py-3 outline-none focus:border-lagoon-bright"
              />
            </label>
            {on && time !== savedTime && (
              <Button type="button" variant="secondary" aria-disabled={busy} onClick={() => run(saveTime)}>
                Save time
              </Button>
            )}
          </div>
        </>
      )}

      <p role="status" className={message?.error ? "font-bold text-gumamela-fg" : "font-bold text-lagoon-fg"}>
        {message?.text ?? ""}
      </p>
    </div>
  );
}
