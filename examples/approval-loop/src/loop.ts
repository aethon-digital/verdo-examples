import type { DecisionState, VerdoClient } from "./verdo.js";

// The approval loop. It never treats "decided" as "approved": a decision can be decided for the
// other option, or by a vote. It says approved only when all of these hold:
//   - the approve option won,
//   - the request fingerprint is still the one from creation, so nobody edited the request,
//   - Verdo records an approval by someone with the authority to give it, not just votes,
//   - that approval hasn't run out.

export const APPROVE = "Approve: deploy now";
export const HOLD = "Hold: do not deploy";

export type LoopResult =
  | { kind: "approved" | "declined" | "rejected" | "cancelled" | "expired" | "changed" | "vote_only" | "approval_expired" | "closed_otherwise"; decision: DecisionState }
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
      if (state.outcome_option_label !== APPROVE) return { kind: "declined", decision: state };
      if (state.authorization?.level !== "approval") return { kind: "vote_only", decision: state };
      if (!state.authorization.valid_until || Date.parse(state.authorization.valid_until) <= Date.now()) return { kind: "approval_expired", decision: state };
      return { kind: "approved", decision: state };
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
