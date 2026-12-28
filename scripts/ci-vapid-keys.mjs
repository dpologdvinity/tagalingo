/**
 * CI only: generate throwaway VAPID keys for the end-to-end job and hand them to later steps through $GITHUB_ENV.
 * The private key is masked in the log first. Reminders (and e2e/reminders.spec.ts) need the keys in both the
 * server's environment and the test runner's.
 */
import { appendFileSync } from "node:fs";
import { generateVAPIDKeys } from "web-push";

const target = process.env.GITHUB_ENV;
if (!target) throw new Error("GITHUB_ENV is not set; this script is for GitHub Actions.");
const { publicKey, privateKey } = generateVAPIDKeys();
console.log(`::add-mask::${privateKey}`);
appendFileSync(
  target,
  `VAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${privateKey}\nVAPID_SUBJECT=mailto:ci@example.org\n`,
);
