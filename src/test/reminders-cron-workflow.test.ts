/**
 * Pins the reminder scheduler workflow's safety properties: the 15-minute schedule off the hour, a manual trigger, no
 * token permissions, a bounded run, and the secret and URL reaching `curl` only through `env:` (never inline in
 * `run:`, where an expression is pasted into the shell script).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

type Step = { run?: string; env?: Record<string, string> };
type Workflow = {
  on: { schedule: { cron: string }[]; workflow_dispatch: unknown };
  permissions: unknown;
  jobs: Record<string, { "timeout-minutes": number; steps: Step[] }>;
};

const file = path.resolve(__dirname, "../../.github/workflows/reminders-cron.yml");
const workflow = parse(readFileSync(file, "utf8")) as Workflow;
const steps = Object.values(workflow.jobs).flatMap((j) => j.steps);

describe("reminders-cron workflow", () => {
  it("runs every 15 minutes, away from :00, and on demand", () => {
    expect(workflow.on.schedule).toEqual([{ cron: "7,22,37,52 * * * *" }]);
    expect("workflow_dispatch" in workflow.on).toBe(true);
  });

  it("asks for no token permissions and can't run long", () => {
    expect(workflow.permissions).toEqual({});
    for (const job of Object.values(workflow.jobs)) expect(job["timeout-minutes"]).toBeLessThanOrEqual(5);
  });

  it("POSTs once with curl: failing on HTTP errors, with a timeout and retries", () => {
    const curl = steps.find((s) => s.run?.includes("curl"))!;
    expect(curl.run).toMatch(/-X POST/);
    expect(curl.run).toMatch(/--fail/);
    expect(curl.run).toMatch(/--max-time \d+/);
    expect(curl.run).toMatch(/--retry \d+/);
  });

  it("passes the secret and URL through env, never inline in a run script", () => {
    for (const step of steps) expect(step.run ?? "").not.toMatch(/\$\{\{/);
    const curl = steps.find((s) => s.run?.includes("curl"))!;
    expect(curl.env?.CRON_SECRET).toBe("${{ secrets.CRON_SECRET }}");
    expect(curl.env?.CRON_URL).toMatch(/vars\.REMINDERS_CRON_URL/);
  });
});
