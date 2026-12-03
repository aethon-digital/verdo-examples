import type { OptionAction } from "./types.js";

// The work itself, in your systems. Each runner returns what it changed (external_ref, the
// thing Verdo shows people) or throws.
//
// Only an ActionRejectedError means "it did not happen": a check that failed before anything
// was sent, or an HTTP error response from the other system. Anything else (a timeout, a
// dropped connection, an abort) means "we don't know whether it happened", and the executor
// reports unknown so a person checks. Never report failed when it might have happened: a
// failed receipt lets someone claim and run the action again.

export interface ActionResult {
  externalRef: string;
  detail?: string;
}
export type ActionRunner = (action: OptionAction, signal: AbortSignal) => Promise<ActionResult>;

export class ActionRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ActionRejectedError";
  }
}

/** Asana: move a task's due date (PUT /tasks/{gid}). */
export function asanaUpdateDueDate(opts: { token: string; baseUrl?: string; fetchImpl?: typeof fetch }): ActionRunner {
  const base = (opts.baseUrl ?? "https://app.asana.com/api/1.0").replace(/\/$/, "");
  const doFetch = opts.fetchImpl ?? fetch;
  return async (action, signal) => {
    const gid = String(action.params.task_gid ?? "");
    const dueOn = String(action.params.due_on ?? "");
    if (!/^\d+$/.test(gid) || !/^\d{4}-\d{2}-\d{2}$/.test(dueOn)) throw new ActionRejectedError("asana.update_due_date needs params.task_gid and params.due_on (YYYY-MM-DD)");
    const res = await doFetch(`${base}/tasks/${gid}?opt_fields=gid,modified_at,permalink_url,due_on`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${opts.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ data: { due_on: dueOn } }),
      signal,
    });
    if (!res.ok) throw new ActionRejectedError(`Asana answered ${res.status}`);
    // 2xx: the change happened. Even if the body can't be read, report it, with the gid we sent.
    const t = ((await res.json().catch(() => null)) as { data?: { gid: string; modified_at: string; permalink_url?: string } } | null)?.data;
    return t ? { externalRef: t.permalink_url ?? `asana:task/${t.gid}`, detail: `gid ${t.gid}, modified_at ${t.modified_at}` } : { externalRef: `asana:task/${gid}` };
  };
}

/** Slack: post a message (chat.postMessage). */
export function slackPostMessage(opts: { token: string; baseUrl?: string; fetchImpl?: typeof fetch }): ActionRunner {
  const base = (opts.baseUrl ?? "https://slack.com/api").replace(/\/$/, "");
  const doFetch = opts.fetchImpl ?? fetch;
  return async (action, signal) => {
    const res = await doFetch(`${base}/chat.postMessage`, {
      method: "POST",
      headers: { Authorization: `Bearer ${opts.token}`, "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify({ channel: action.params.channel, text: action.params.text ?? action.summary }),
      signal,
    });
    if (!res.ok) throw new ActionRejectedError(`Slack answered ${res.status}`);
    const j = (await res.json()) as { ok: boolean; error?: string; channel?: string; ts?: string };
    if (!j.ok) throw new ActionRejectedError(`Slack ${j.error ?? "error"}`); // Slack's own refusal: not posted
    return { externalRef: `slack:${j.channel}/${j.ts}` };
  };
}
