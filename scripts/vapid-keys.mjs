/**
 * Generate a throwaway VAPID key pair for tests and append it, as KEY=value lines, to a file: the path given, or
 * $GITHUB_ENV in GitHub Actions (where the private key is masked in the log first). Nothing is printed otherwise.
 * Reminders, and e2e/reminders.spec.ts, need the keys in both the server's environment and the test runner's.
 *
 *   node scripts/vapid-keys.mjs /tmp/vapid.env && set -a && . /tmp/vapid.env && set +a
 *
 * For a real deployment generate keys once with `npx web-push generate-vapid-keys` and keep them (README).
 */
import { appendFileSync } from "node:fs";
import { generateVAPIDKeys } from "web-push";

const target = process.argv[2] ?? process.env.GITHUB_ENV;
if (!target) throw new Error("Usage: node scripts/vapid-keys.mjs <env-file> (or run in GitHub Actions)");
const { publicKey, privateKey } = generateVAPIDKeys();
if (process.env.GITHUB_ACTIONS) console.log(`::add-mask::${privateKey}`);
appendFileSync(
  target,
  `VAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${privateKey}\nVAPID_SUBJECT=mailto:test@example.org\n`,
  { mode: 0o600 },
);
