import type { VerdoClient } from "./verdo.js";
import { VerdoApiError } from "./verdo.js";
import type { ActionRunner } from "./actions.js";
import { ActionRejectedError } from "./actions.js";
import type { Execution } from "./types.js";

// The one place the agent acts. Called for any accepted event and by the sweep; it never
// trusts an event's payload. It reads the decision now, claims the exact approved action
// version (Verdo re-checks at that moment), carries out the action AS VERDO RETURNS IT (not a
// local copy, so what runs is what the person approved), and reports what happened.
//
// At most once, honestly reported:
//   - It acts only on a claim it CREATED. The same key from another worker (a webhook and the
//     sweep at the same moment) returns the existing receipt with created: false: skip it.
//   - The claim key carries an attempt number. After a failed attempt the next run walks past
//     it to a new key, so a failure can be retried; a started, unknown or executed receipt stops.
//   - A claim left "started" for longer than the action could take (a crashed run) is reported
//     unknown, for a person to check. It is never re-run.
//   - After the action succeeds, the "executed" report is retried, and if it still can't get
//     through it is kept and sent later. It never falls back to failed.
//   - Only a refusal before sending, or an HTTP error response, is "failed". Anything else
//     after sending (timeout, dropped connection) is "unknown".

export type ExecutionOutcome =
  | { result: "not_authorized"; reason: string | null }
  | { result: "skipped"; reason: string }
  | { result: "executed"; externalRef: string }
  | { result: "executed_report_pending"; externalRef: string }
  | { result: "failed"; error: string }
  | { result: "unknown"; error: string };

type ReportBody = { status: "executed" | "failed" | "unknown"; external_ref?: string; detail?: string };
/** Reports that could not be delivered yet, by decision. Persist this in production. */
export type PendingReports = Map<string, { executionId: string; body: ReportBody }>;

export interface ExecutorDeps {
  verdo: VerdoClient;
  /** The action each option carries, by action_type. */
  runners: Record<string, ActionRunner>;
  actionTimeoutMs?: number;
  /** Retries for a report Verdo didn't accept (network error or 5xx). */
  reportRetryDelaysMs?: number[];
  pendingReports?: PendingReports;
  maxAttempts?: number;
  log?: (msg: string) => void;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_REPORT_RETRIES = [1_000, 5_000, 15_000];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** True when Verdo has the report (or already had it). Retries only what may succeed later. */
async function report(deps: ExecutorDeps, decisionId: string, executionId: string, body: ReportBody): Promise<boolean> {
  const delays = deps.reportRetryDelaysMs ?? DEFAULT_REPORT_RETRIES;
  for (let i = 0; ; i++) {
    try {
      await deps.verdo.report(decisionId, executionId, body);
      return true;
    } catch (e) {
      const retryable = !(e instanceof VerdoApiError) || e.status >= 500 || e.status === 429;
      if (!retryable || i >= delays.length) {
        (deps.log ?? (() => {}))(`${decisionId}: report ${body.status} not accepted (${e instanceof Error ? e.message : String(e)})`);
        return false;
      }
      await sleep(delays[i]!);
    }
  }
}

/** Send reports kept from earlier runs. Returns how many got through. */
export async function flushPendingReports(deps: Pick<ExecutorDeps, "verdo" | "pendingReports" | "reportRetryDelaysMs" | "log">): Promise<number> {
  let sent = 0;
  for (const [decisionId, p] of deps.pendingReports ?? []) {
    if (await report({ ...deps, runners: {} }, decisionId, p.executionId, p.body)) {
      deps.pendingReports!.delete(decisionId);
      sent++;
    }
  }
  return sent;
}

export async function executeIfAuthorized(deps: ExecutorDeps, decisionId: string): Promise<ExecutionOutcome> {
  const log = deps.log ?? (() => {});
  const timeoutMs = deps.actionTimeoutMs ?? DEFAULT_TIMEOUT_MS;

  // A result this process still owes Verdo comes first: never re-run what already ran.
  const owed = deps.pendingReports?.get(decisionId);
  if (owed) {
    if (await report(deps, decisionId, owed.executionId, owed.body)) deps.pendingReports!.delete(decisionId);
    return { result: "skipped", reason: "report_pending_from_earlier_run" };
  }

  const d = await deps.verdo.getDecision(decisionId);
  const a = d.authorization;
  // execution_in_progress may be this agent's own claim from a run that crashed: go on to the
  // claim, whose replay shows how old it is. Every other reason stops here.
  const ownClaimMayBeStale = a?.reason === "execution_in_progress" && Boolean(a.action);
  if ((!a?.valid || !a.action) && !ownClaimMayBeStale) {
    log(`${decisionId}: not authorized (${a?.reason ?? "no authorization"})`);
    return { result: "not_authorized", reason: a?.reason ?? null };
  }
  if (!a?.action) return { result: "not_authorized", reason: a?.reason ?? null };
  const action = { category: a.action.category, summary: a.action.summary, action_type: a.action.action_type, params: a.action.params };
  const runner = deps.runners[action.action_type];
  if (!runner) return { result: "skipped", reason: `no runner for ${action.action_type}` };

  // Claim: walk past failed attempts; stop at anything else that already exists.
  let execution: Execution | null = null;
  for (let attempt = 1; attempt <= (deps.maxAttempts ?? 5); attempt++) {
    let claim;
    try {
      claim = await deps.verdo.claim(decisionId, a.action.version, `exec:${decisionId}:${a.action.version}:${attempt}`);
    } catch (e) {
      if (e instanceof VerdoApiError && (e.status === 409 || e.status === 403)) {
        log(`${decisionId}: claim refused (${e.code})`);
        return { result: "skipped", reason: e.code };
      }
      throw e;
    }
    if (claim.created) {
      execution = claim.execution;
      break;
    }
    const existing = claim.execution;
    if (existing.status === "failed") continue; // that attempt failed: the next key may claim
    if (existing.status === "started") {
      const age = existing.created_at ? Date.now() - Date.parse(existing.created_at) : 0;
      if (age > timeoutMs * 2) {
        // A run that claimed and never reported (it crashed). It may or may not have acted.
        await report(deps, decisionId, existing.id, { status: "unknown", detail: "A previous run claimed this and did not report. Check whether the action happened." });
        log(`${decisionId}: stale claim reported unknown`);
        return { result: "skipped", reason: "stale_claim_reported_unknown" };
      }
      log(`${decisionId}: another run is carrying it out`);
      return { result: "skipped", reason: "in_progress_elsewhere" };
    }
    return { result: "skipped", reason: `already_${existing.status}` };
  }
  if (!execution) return { result: "skipped", reason: "too_many_failed_attempts" };

  // Act. Only this call is inside the try: a report failure must never look like an action failure.
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  let done;
  try {
    done = await runner(action, ac.signal);
  } catch (e) {
    const message = (e instanceof Error ? e.message : String(e)).slice(0, 1000);
    const status = e instanceof ActionRejectedError && !ac.signal.aborted ? "failed" : "unknown";
    const body: ReportBody = { status, detail: message };
    if (!(await report(deps, decisionId, execution.id, body))) deps.pendingReports?.set(decisionId, { executionId: execution.id, body });
    log(`${decisionId}: ${status} (${message})`);
    return status === "failed" ? { result: "failed", error: message } : { result: "unknown", error: message };
  } finally {
    clearTimeout(timer);
  }

  const body: ReportBody = { status: "executed", external_ref: done.externalRef, ...(done.detail ? { detail: done.detail } : {}) };
  if (await report(deps, decisionId, execution.id, body)) {
    log(`${decisionId}: executed (${done.externalRef})`);
    return { result: "executed", externalRef: done.externalRef };
  }
  deps.pendingReports?.set(decisionId, { executionId: execution.id, body });
  log(`${decisionId}: executed; the report will be sent later`);
  return { result: "executed_report_pending", externalRef: done.externalRef };
}
