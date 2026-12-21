import { expect, test } from "@playwright/test";
import { logInAsDemo, signUpFreshLearner } from "./helpers";

test("plays a whole skill conversation in order before revealing its transcript", async ({ page }) => {
  // Drive the end event by hand so the test can tell when the next line actually starts.
  await page.addInitScript(() => {
    class Utterance extends EventTarget {
      rate = 1;
      constructor(readonly text: string) {
        super();
      }
    }
    let current: Utterance | undefined;
    const spoken: { text: string; rate: number }[] = [];
    const fetchRequest = window.fetch.bind(window);
    window.fetch = (input, options) =>
      typeof input === "string" && input.startsWith("/api/tts?")
        ? Promise.resolve(new Response(null, { status: 501 }))
        : fetchRequest(input, options);
    Object.defineProperty(window, "SpeechSynthesisUtterance", { value: Utterance });
    Object.defineProperty(window, "speechSynthesis", {
      value: {
        getVoices: () => [{ lang: "fil-PH" }],
        speak: (utterance: Utterance) => {
          current = utterance;
          spoken.push({ text: utterance.text, rate: utterance.rate });
          document.documentElement.dataset.spoken = JSON.stringify(spoken);
        },
        cancel: () => {
          current = undefined;
        },
      },
    });
    window.addEventListener("test-speech-finished", () => {
      const finished = current;
      current = undefined;
      finished?.dispatchEvent(new Event("end"));
    });
  });

  await logInAsDemo(page);
  await page.goto("/skills/pagbati");
  await page.getByRole("link", { name: "Listen to conversations" }).click();
  const conversation = page.getByRole("article", { name: "Conversation 1" });
  const finishLine = () => page.evaluate(() => window.dispatchEvent(new Event("test-speech-finished")));
  const opening = { text: "Kumusta ka?", rate: 0.9 };
  const reply = { text: "Mabuti naman, salamat.", rate: 0.9 };
  const played = (...lines: { text: string; rate: number }[]) =>
    expect(page.locator("html")).toHaveAttribute("data-spoken", JSON.stringify(lines));
  const play = conversation.getByRole("button", { name: "Play conversation" });
  const playSlowly = conversation.getByRole("button", { name: "Play slowly" });
  const stop = conversation.getByRole("button", { name: "Stop playback" });

  await expect(conversation.getByText("How are you?", { exact: true })).toBeHidden();
  await play.focus();
  await page.keyboard.press("Enter");
  await expect(stop).toBeFocused();
  await played(opening);
  await finishLine();
  await played(opening, reply);
  await finishLine();
  await expect(conversation.getByRole("status")).toHaveText("Playback finished.");
  await expect(play).toBeFocused();

  await playSlowly.focus();
  await page.keyboard.press("Enter");
  await expect(stop).toBeFocused();
  const slowOpening = { ...opening, rate: 0.65 };
  await played(opening, reply, slowOpening);
  await page.keyboard.press("Enter");
  await finishLine();
  await expect(conversation.getByRole("status")).toHaveText("Playback stopped.");
  await expect(playSlowly).toBeFocused();
  await played(opening, reply, slowOpening);

  await conversation.getByText("Transcript and translation", { exact: true }).click();
  await expect(conversation.getByText("How are you?", { exact: true })).toBeVisible();
});

test("opens the longer market exchange and reveals a reference after a retelling", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "SpeechRecognition", {
      configurable: true,
      value: class {
        lang = "";
        onresult?: (event: { results: { transcript: string }[][] }) => void;
        onend?: () => void;
        start() {
          this.onresult?.({
            results: [[{ transcript: this.lang === "fil-PH" ? "Anim ang binili niyang saging" : "Wrong language" }]],
          });
          this.onend?.();
        }
        stop() {}
      },
    });
  });
  await signUpFreshLearner(page);
  await page.goto("/chat");
  await page.getByRole("link", { name: "Listen at the market" }).click();
  await expect(page.getByRole("heading", { name: "Listen at the market" })).toBeVisible();
  await expect(page.getByText("How much change did the vendor give back?")).toBeVisible();
  await expect(page.getByText("Here’s fifty pesos.", { exact: true })).toBeHidden();
  await expect(page.getByText("The customer bought six bananas.")).toBeHidden();

  const compare = page.getByRole("button", { name: "Compare retellings" });
  await expect(compare).toBeDisabled();
  const retelling = page.getByRole("textbox", { name: "Your retelling in Tagalog" });
  await page.getByRole("button", { name: "Speak retelling" }).click();
  await expect(retelling).toHaveValue("Anim ang binili niyang saging");
  await expect(page.getByText("The customer bought six bananas.")).toBeHidden();
  await retelling.fill("Anim ang binili niyang saging.");
  await compare.click();
  await expect(page.getByText("The customer bought six bananas.")).toBeVisible();
  await expect(page.getByText("The vendor gave back twenty pesos.")).toBeVisible();

  await page.getByText("Transcript and translation", { exact: true }).click();
  await expect(page.getByText("Here’s fifty pesos.", { exact: true })).toBeVisible();
});
