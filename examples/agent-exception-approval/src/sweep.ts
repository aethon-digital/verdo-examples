import type { VerdoClient } from "./verdo.js";
import { flushPendingReports, type PendingReports } from "./executor.js";

// The safety net for lost webhooks: ask Verdo which decisions are approved and not yet
// carried out, and run each through the executor. Safe to run on a schedule: the claim's
// idempotency key and Verdo's one-active-claim rule make a repeat a no-op. Reports this
// process still owes Verdo go first (an action that ran but whose report didn't get through).
export async function sweepAwaiting(
  verdo: VerdoClient,
  onDecision: (id: string) => Promise<unknown>,
  since?: string,
  owed?: { verdo: VerdoClient; pendingReports: PendingReports },
): Promise<number> {
  if (owed) await flushPendingReports(owed);
  const due = await verdo.awaitingExecution(since);
  for (const d of due) await onDecision(d.id);
  return due.length;
}
