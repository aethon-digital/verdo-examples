import type { CreatedPoll, PollStatus } from "./types.js";

// A small client for Settle's guest poll API. No account or key: a guest_token (returned by
// the first create) groups an agent's polls and scopes its idempotency keys.

export class SettleApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "SettleApiError";
  }
}

export interface SettleClient {
  createPoll(input: { question: string; options: string[]; deadlineMinutes?: number; guestToken?: string | null; idempotencyKey?: string | null; notifyUrl?: string | null }): Promise<CreatedPoll>;
  status(shortCode: string): Promise<PollStatus>;
}

export function settleClient(opts: { baseUrl?: string; client?: string; fetchImpl?: typeof fetch } = {}): SettleClient {
  const base = (opts.baseUrl ?? "https://settle.ink").replace(/\/$/, "");
  const doFetch = opts.fetchImpl ?? fetch;
  const headers = { "Content-Type": "application/json", "X-Settle-Client": opts.client ?? "unknown" };
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await doFetch(`${base}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new SettleApiError(res.status, String(json.error ?? `http_${res.status}`), String(json.message ?? json.error ?? res.statusText));
    return json as T;
  }
  return {
    createPoll(input) {
      return call<CreatedPoll>("POST", "/api/v1/polls/guest", {
        question: input.question,
        options: input.options,
        ...(input.deadlineMinutes ? { deadline_minutes: input.deadlineMinutes } : {}),
        ...(input.guestToken ? { guest_token: input.guestToken } : {}),
        // An idempotency key needs a guest_token: it is kept per token.
        ...(input.guestToken && input.idempotencyKey ? { idempotency_key: input.idempotencyKey } : {}),
        ...(input.notifyUrl ? { notify_url: input.notifyUrl } : {}),
      });
    },
    status(shortCode) {
      return call<PollStatus>("GET", `/api/v1/polls/${encodeURIComponent(shortCode)}/status`);
    },
  };
}
