/**
 * Next.js instrumentation hook: runs once when a server instance starts, before it takes
 * requests. Used to stop a misconfigured production deploy at boot (exit 1) with a clear list of what is wrong,
 * rather than on the first request that happens to read the setting.
 */
export async function register() {
  // Only the Node.js server reads these; skip the Edge runtime and `next build`, which has no deploy env.
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NEXT_PHASE === "phase-production-build") return;
  const { checkEnvAtBoot } = await import("@/lib/env");
  checkEnvAtBoot();
}
