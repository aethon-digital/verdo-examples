import type { DecisionState, VerdoClient } from "./verdo.js";

// The approval loop. It never treats "decided" as "approved": a decision can be decided for the
// other option. It says approved only when the approve option won AND the request fingerprint is
// still the one it got at creation, so nobody edited what was being approved.

export const APPROVE = "Approve: deploy now";
export const HOLD = "Hold: do not deploy";

export type LoopResult =
  | { kind: "approved" | "declined" | "rejected" | "cancelled" | "expired" | "changed" | "closed_otherwise"; decision: DecisionState }
  | { kind: "timeout"; decision: DecisionState | null }; // the agent stopped waiting; still open

const OPEN = new Set(["draft", "active"]);

export async function runApprovalLoop(deps: {
  client: VerdoClient;
  title: string;
  tags: string[];
  /** One key per request: a restart with the same key resumes the same decision. */
  idempotencyKey: string;
  channelId?: string;
  pollMs: number;
  timeoutMs: number;
  log: (line: string) => void;
}): Promise<LoopResult> {
  const { client, log } = deps;
  const created = await client.createDecision({
    title: deps.title,
    options: [APPROVE, HOLD],
    deadline_hours: 1,
    idempotency_key: deps.idempotencyKey,
    tags: deps.tags,
    ...(deps.channelId ? { channel_id: deps.channelId } : {}),
  });
  log(created.created ? `Decision created: ${created.url}` : `This key already has a decision: ${created.url}`);
  const fingerprint = created.request_fingerprint;
  // Without a fingerprint there is nothing to check an approval against.
  if (!fingerprint) throw new Error("Verdo returned no request_fingerprint, so an approval can't be verified.");

  const stopAt = Date.now() + deps.timeoutMs;
  let state: DecisionState | null = null;
  let told = false;
  while (Date.now() < stopAt) {
    state = await client.getDecision(created.id);
    if (!OPEN.has(state.status)) break;
    if (!told) log("Waiting for a person to decide...");
    told = true;
    await new Promise((r) => setTimeout(r, deps.pollMs));
  }
  if (!state || OPEN.has(state.status)) return { kind: "timeout", decision: state };

  switch (state.status) {
    case "decided":
      if (state.request_fingerprint !== fingerprint) return { kind: "changed", decision: state };
      return { kind: state.outcome === APPROVE ? "approved" : "declined", decision: state };
    case "rejected":
      return { kind: "rejected", decision: state };
    case "cancelled":
      return { kind: "cancelled", decision: state };
    case "stalled": // the deadline passed without a decision
      return { kind: "expired", decision: state };
    default: // implemented, superseded, reversed: finished some other way, don't act on it
      return { kind: "closed_otherwise", decision: state };
  }
}
