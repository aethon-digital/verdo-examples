import type { Decision, Execution, OptionAction } from "./types.js";

// A small client for the Verdo REST API (X-Api-Key). Throws VerdoApiError with Verdo's error
// code, so callers can tell "someone else is on it" (409) from a real failure.

export class VerdoApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly body: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "VerdoApiError";
  }
}

export interface VerdoClient {
  createDecision(input: { title: string; options: (string | { label: string; action: OptionAction })[]; tags?: string[]; idempotencyKey: string }): Promise<{ id: string; url?: string }>;
  getDecision(id: string): Promise<Decision>;
  claim(id: string, actionVersion: string, idempotencyKey: string): Promise<{ execution: Execution; created: boolean }>;
  report(id: string, executionId: string, body: { status: "executed" | "failed" | "unknown"; external_ref?: string; detail?: string }): Promise<{ execution: Execution; changed: boolean }>;
  awaitingExecution(since?: string): Promise<{ id: string; title: string }[]>;
}

export function verdoClient(opts: { baseUrl?: string; apiKey: string; fetchImpl?: typeof fetch }): VerdoClient {
  const base = (opts.baseUrl ?? "https://verdo.ink").replace(/\/$/, "");
  const doFetch = opts.fetchImpl ?? fetch;
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await doFetch(`${base}${path}`, {
      method,
      headers: { "X-Api-Key": opts.apiKey, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok) throw new VerdoApiError(res.status, String(json.error ?? `http_${res.status}`), String(json.message ?? res.statusText), json);
    return json as T;
  }
  return {
    async createDecision(input) {
      const r = await call<{ id?: string; decision?: { id: string }; url?: string }>("POST", "/api/zapier/decisions", {
        title: input.title,
        options: input.options,
        tags: input.tags ?? [],
        idempotency_key: input.idempotencyKey,
      });
      return { id: r.id ?? r.decision!.id, url: r.url };
    },
    async getDecision(id) {
      return (await call<{ decision: Decision }>("GET", `/api/v1/decisions/${encodeURIComponent(id)}`)).decision;
    },
    async claim(id, actionVersion, idempotencyKey) {
      return call("POST", `/api/v1/decisions/${encodeURIComponent(id)}/executions`, { action_version: actionVersion, idempotency_key: idempotencyKey });
    },
    async report(id, executionId, body) {
      return call("PATCH", `/api/v1/decisions/${encodeURIComponent(id)}/executions/${encodeURIComponent(executionId)}`, body);
    },
    async awaitingExecution(since) {
      const q = new URLSearchParams({ awaiting_execution: "true", ...(since ? { since } : {}) });
      return (await call<{ decisions: { id: string; title: string }[] }>("GET", `/api/v1/decisions?${q}`)).decisions;
    },
  };
}
