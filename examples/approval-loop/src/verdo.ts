// A minimal Verdo REST client: create a decision, read it back. Plain fetch, no dependencies.
// The create path is /api/zapier/decisions for historical reasons; it is the public create
// endpoint for every client, not only Zapier. Reference: https://verdo.ink/docs/api

export interface CreateInput {
  title: string;
  options: string[];
  /** Hours until the decision closes. */
  deadline_hours: number;
  /** Retry safety: the same key returns the same decision, in any status, never a second one. */
  idempotency_key: string;
  /** A routing rule matching one of these assigns and notifies its approver. */
  tags?: string[];
  /** Optional Slack channel id (C...): Verdo posts the decision's card there. */
  channel_id?: string;
}

export interface Created {
  id: string;
  url: string;
  request_fingerprint: string | null;
  /** false: the key already named this decision, so nothing new was created. */
  created: boolean;
}

export interface DecisionState {
  decision_id: string;
  title: string;
  /** draft | active | decided | implemented | stalled | superseded | reversed | cancelled | rejected */
  status: string;
  /**
   * The chosen option, once decided. Not `outcome`: that is the later review of how the decision
   * turned out (success, partial or failed), and it is null until someone records it.
   */
  outcome_option_label: string | null;
  request_fingerprint: string | null;
  notification_status: string;
  /**
   * What the outcome authorizes. `approval`: the decision's owner or approver approved this
   * version. `preference`: people voted, which is not permission to act.
   */
  authorization?: { level: "none" | "preference" | "recorded_outcome" | "approval"; valid_until: string | null };
  rationale: string | null;
  url: string;
}

export class VerdoApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: unknown,
  ) {
    super(`Verdo API ${status}: ${JSON.stringify(body)}`);
    this.name = "VerdoApiError";
  }
}

export interface VerdoClient {
  createDecision(input: CreateInput): Promise<Created>;
  getDecision(id: string): Promise<DecisionState>;
}

export function verdoClient(opts: { apiKey: string; baseUrl?: string }): VerdoClient {
  const base = (opts.baseUrl ?? "https://verdo.ink").replace(/\/$/, "");
  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { Authorization: `Bearer ${opts.apiKey}`, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const json: unknown = await res.json().catch(() => null);
    if (!res.ok) throw new VerdoApiError(res.status, json);
    return json as T;
  }
  return {
    createDecision: (input) => call<Created>("POST", "/api/zapier/decisions", input),
    getDecision: async (id) => (await call<{ decision: DecisionState }>("GET", `/api/zapier/decisions/${encodeURIComponent(id)}`)).decision,
  };
}
