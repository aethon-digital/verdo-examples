import type { LoopResult } from "./loop.js";

/** What to tell the operator, and the exit code: 0 only when a person approved. */
export function report(r: LoopResult): { message: string; exitCode: 0 | 1 } {
  const no = (message: string) => ({ message: `${message} Not deploying.`, exitCode: 1 as const });
  switch (r.kind) {
    case "approved":
      return { message: "Approved, for exactly what was asked. Deploying...", exitCode: 0 };
    case "declined":
      return no(`Decided against it (${r.decision.outcome}).`);
    case "rejected":
      return no(`Rejected by the approver${r.decision.rationale ? `: ${r.decision.rationale}` : ""}.`);
    case "cancelled":
      return no("The request was cancelled.");
    case "expired":
      return no("Nobody decided by the deadline.");
    case "changed":
      return no("The decision was edited after it was created, so the approval isn't for what this agent asked.");
    case "closed_otherwise":
      return no(`The decision is already ${r.decision.status}.`);
    case "timeout":
      return no("Stopped waiting. The decision is still open: run this again to resume it.");
  }
}
