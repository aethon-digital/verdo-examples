/**
 * Verdo example: agent exception approval, against hosted Verdo.
 *
 * A supplier slipped. The agent proposes what to do, each option carrying the action it would
 * take. A routing rule on the tag `vendor-exception` sends it to your ops lead, who approves in
 * Slack or the dashboard. The agent then claims the approved action, carries it out in Asana and
 * reports what it changed. Webhooks wake it up; a sweep catches anything a webhook missed.
 *
 *   VERDO_API_KEY=vdok_...            full-access key (Settings > API keys)
 *   VERDO_WEBHOOK_SECRET=whsec_...    from POST /api/v1/webhooks/subscribe (shown once)
 *   ASANA_TOKEN=...                   a personal access token
 *   ASANA_TASK_GID=...                the milestone task to move
 *   PORT=8787                         where Verdo's webhooks reach this process (https in front of it)
 *
 * Run: npx tsx run.ts
 */
import { verdoClient } from "./src/verdo.js";
import { asanaUpdateDueDate } from "./src/actions.js";
import { executeIfAuthorized, type PendingReports } from "./src/executor.js";
import { memoryInboxStore } from "./src/inbox.js";
import { webhookServer } from "./src/server.js";
import { sweepAwaiting } from "./src/sweep.js";

const env = (k: string) => {
  const v = process.env[k];
  if (!v) {
    console.error(`Set ${k}. See the comment at the top of run.ts.`);
    process.exit(1);
  }
  return v;
};

const verdo = verdoClient({ apiKey: env("VERDO_API_KEY"), baseUrl: process.env.VERDO_BASE_URL });
// Results Verdo hasn't accepted yet (it was unreachable after an action ran). Persist this in
// production (a file or a table), so a restart reports them instead of forgetting them.
const pendingReports: PendingReports = new Map();
const deps = {
  verdo,
  pendingReports,
  runners: { "asana.update_due_date": asanaUpdateDueDate({ token: env("ASANA_TOKEN") }) },
  log: (m: string) => console.log(`[agent] ${m}`),
};

const gid = env("ASANA_TASK_GID");
const slipDays = 7;
const due = new Date(Date.now() + slipDays * 86_400_000).toISOString().slice(0, 10);
const { id, url } = await verdo.createDecision({
  title: `Supplier slipped ${slipDays} days: what now?`,
  tags: ["vendor-exception"],
  // The same slip on the same task is the same request: a re-run, today or tomorrow, returns
  // the decision already proposed. Set SLIP_REF to propose a new one for a new slip.
  idempotencyKey: `supplier-slip-${gid}-${process.env.SLIP_REF ?? "1"}`,
  options: [
    { label: `Move the milestone to ${due}`, action: { category: "scheduling", summary: `Move the launch milestone to ${due}`, action_type: "asana.update_due_date", params: { task_gid: gid, due_on: due } } },
    "Keep the date and cut scope (the team handles it)",
  ],
});
console.log(`Proposed: ${url ?? id}\nWaiting for a person to decide. Nothing runs until they approve.`);

const run = (decisionId: string) => executeIfAuthorized(deps, decisionId);
const server = webhookServer({ secret: env("VERDO_WEBHOOK_SECRET"), inbox: memoryInboxStore(), onDecision: run, log: deps.log });
server.listen(Number(process.env.PORT ?? 8787), () => console.log(`[agent] webhooks on :${process.env.PORT ?? 8787}`));

// The safety net: every minute, run anything approved and not yet carried out.
setInterval(() => void sweepAwaiting(verdo, run, undefined, { verdo, pendingReports }).catch((e) => deps.log(`sweep failed: ${String(e)}`)), 60_000);
