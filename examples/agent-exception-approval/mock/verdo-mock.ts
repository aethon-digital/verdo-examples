import { createServer, type Server } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { signForTests } from "../src/signature.js";
import type { OptionAction, VerdoEvent } from "../src/types.js";

// A local stand-in for Verdo, enough to run the example offline and in CI. It follows the
// hosted API's rules for what this example uses: approval of the current version, one active
// claim per action, the same key replays, the claiming key reports, unknown blocks, executed
// implements, lifecycle_seq on every change, signed webhooks. It is not Verdo.

interface Opt {
  id: string;
  label: string;
  action: (OptionAction & { id: string; version: string }) | null;
}
interface Receipt {
  id: string;
  key: string;
  apiKey: string;
  actionId: string;
  actionVersion: string;
  status: "started" | "executed" | "failed" | "unknown";
  external_ref: string | null;
  detail: string | null;
  created_at: string;
}
interface Dec {
  id: string;
  title: string;
  status: string;
  options: Opt[];
  approvedOption: string | null;
  seq: number;
  receipts: Receipt[];
}

export interface MockVerdo {
  url: string;
  close(): Promise<void>;
  decisions: Map<string, Dec>;
  /** A person approves an option in Verdo (owner/approver). */
  approve(decisionId: string, optionLabel: string): void;
  reverse(decisionId: string): void;
  /** The next n report calls get a 502 (Verdo unreachable after the action ran). */
  failReports(n: number): void;
  /** Make the decision's receipts look `ms` older (a run that crashed long ago). */
  ageReceipts(decisionId: string, ms: number): void;
  /** Build and sign the event Verdo would send now; the caller chooses whether to deliver it. */
  event(decisionId: string, event: string): { deliveryId: string; headers: Record<string, string>; body: string; payload: VerdoEvent };
}

export async function startMockVerdo(opts: { apiKeys: string[]; webhookSecret: string }): Promise<MockVerdo> {
  const decisions = new Map<string, Dec>();
  const byIdempotencyKey = new Map<string, string>();
  let failingReports = 0;
  const json = (res: import("node:http").ServerResponse, status: number, body: unknown) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));

  function authorization(d: Dec) {
    const opt = d.options.find((o) => o.id === d.approvedOption) ?? null;
    const a = opt?.action ?? null;
    const action = a ? { id: a.id, option_id: opt!.id, proposal_version: 1, version: a.version, category: a.category, action_type: a.action_type, summary: a.summary, params: a.params } : null;
    const active = a ? d.receipts.find((r) => r.actionId === a.id && r.status !== "failed") : undefined;
    const reason =
      d.status === "reversed" ? "decision_reversed"
      : d.status === "implemented" ? "already_executed"
      : d.status !== "decided" ? "decision_not_decided"
      : !a ? "no_action_attached"
      : ["payment", "hiring", "deployment"].includes(a.category) ? "restricted_category"
      : active?.status === "executed" ? "already_executed"
      : active?.status === "started" ? "execution_in_progress"
      : active?.status === "unknown" ? "reconciliation_required"
      : null;
    return { level: d.approvedOption ? "approval" : "none", valid: reason === null, valid_until: null, reason, action };
  }

  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const key = String(req.headers["x-api-key"] ?? "");
      if (!opts.apiKeys.includes(key)) return json(res, 401, { error: "unauthorized" });
      const url = new URL(req.url ?? "/", "http://mock");
      const body = chunks.length ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>) : {};
      const m = url.pathname.match(/^\/api\/v1\/decisions\/([^/]+)(?:\/executions(?:\/([^/]+))?)?$/);

      if (req.method === "POST" && url.pathname === "/api/zapier/decisions") {
        const replay = byIdempotencyKey.get(String(body.idempotency_key));
        if (replay) return json(res, 200, { id: replay, created: false, replayed: true });
        const id = randomUUID();
        byIdempotencyKey.set(String(body.idempotency_key), id);
        const options = (body.options as (string | { label: string; action: OptionAction })[]).map((o): Opt => {
          const label = typeof o === "string" ? o : o.label;
          const action = typeof o === "string" ? null : o.action;
          const optId = randomUUID();
          const digest = createHash("sha256").update(JSON.stringify([label, action])).digest("hex");
          return { id: optId, label, action: action ? { ...action, id: randomUUID(), version: createHash("sha256").update(`${digest}:${optId}:1`).digest("hex") } : null };
        });
        decisions.set(id, { id, title: String(body.title), status: "active", options, approvedOption: null, seq: 1, receipts: [] });
        return json(res, 201, { id });
      }
      if (req.method === "GET" && url.pathname === "/api/v1/decisions") {
        const due = [...decisions.values()].filter((d) => authorization(d).valid).map((d) => ({ id: d.id, title: d.title }));
        return json(res, 200, { decisions: due });
      }
      const d = m ? decisions.get(m[1]!) : undefined;
      if (m && !d) return json(res, 404, { error: "not_found" });
      if (d && req.method === "GET" && !url.pathname.includes("/executions")) {
        return json(res, 200, { decision: { id: d.id, title: d.title, status: d.status, authorization: authorization(d) } });
      }
      if (d && req.method === "POST" && url.pathname.endsWith("/executions")) {
        const auth = authorization(d);
        const same = d.receipts.find((r) => r.key === body.idempotency_key);
        if (same) return json(res, 200, { execution: view(same), created: false });
        if (!auth.valid || !auth.action) {
          const active = auth.action ? d.receipts.find((r) => r.actionId === auth.action!.id && r.status !== "failed") : undefined;
          return json(res, auth.reason === "restricted_category" ? 403 : 409, { error: auth.reason, message: auth.reason, ...(active ? { execution: view(active) } : {}) });
        }
        if (body.action_version !== auth.action.version) return json(res, 409, { error: "fingerprint_changed", message: "older action version" });
        const r: Receipt = { id: randomUUID(), key: String(body.idempotency_key), apiKey: key, actionId: auth.action.id, actionVersion: auth.action.version, status: "started", external_ref: null, detail: null, created_at: new Date().toISOString() };
        d.receipts.push(r);
        d.seq++;
        return json(res, 201, { execution: view(r), created: true });
      }
      if (d && req.method === "PATCH" && m?.[2]) {
        if (failingReports > 0) {
          failingReports--;
          return json(res, 502, { error: "bad_gateway", message: "Verdo is unreachable" });
        }
        const r = d.receipts.find((x) => x.id === m[2]);
        if (!r) return json(res, 404, { error: "not_found" });
        if (r.apiKey !== key) return json(res, 403, { error: "not_reporter" });
        const status = body.status as Receipt["status"];
        if (r.status === status) return json(res, 200, { execution: view(r), changed: false });
        const ok = r.status === "started" || (r.status === "unknown" && status !== "unknown");
        if (!ok) return json(res, 409, { error: "invalid_execution_transition" });
        if (status === "executed" && !body.external_ref) return json(res, 400, { error: "invalid", message: "external_ref is required" });
        r.status = status;
        r.external_ref = (body.external_ref as string) ?? null;
        r.detail = (body.detail as string) ?? null;
        d.seq++;
        if (status === "executed" && d.status === "decided") {
          d.status = "implemented";
          d.seq++;
        }
        return json(res, 200, { execution: view(r), changed: true });
      }
      json(res, 404, { error: "not_found" });
    });
  });
  const view = (r: Receipt) => ({ id: r.id, status: r.status, idempotency_key: r.key, external_ref: r.external_ref, action_version: r.actionVersion, created_at: r.created_at });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url,
    decisions,
    close: () => new Promise((resolve) => server.close(() => resolve())),
    approve(id, label) {
      const d = decisions.get(id)!;
      d.approvedOption = d.options.find((o) => o.label === label)!.id;
      d.status = "decided";
      d.seq++;
    },
    failReports(n) {
      failingReports = n;
    },
    ageReceipts(id, ms) {
      for (const r of decisions.get(id)!.receipts) r.created_at = new Date(Date.parse(r.created_at) - ms).toISOString();
    },
    reverse(id) {
      const d = decisions.get(id)!;
      d.status = "reversed";
      d.seq++;
    },
    event(id, event) {
      const d = decisions.get(id)!;
      const payload: VerdoEvent = { event, event_version: 2, decision_id: id, idempotency_key: `${event}:${id}`, timestamp: new Date().toISOString(), proposal_version: 1, lifecycle_seq: d.seq, data: {} };
      // An event's own "authorization" is ignored by the example: it always re-checks and claims.
      if (event === "decision.settled") payload.data.authorization = authorization(d);
      if (event === "decision.reversed") payload.data.external_effects = "unchanged";
      const body = JSON.stringify(payload);
      const ts = Math.floor(Date.now() / 1000);
      const deliveryId = randomUUID();
      return {
        deliveryId,
        body,
        payload,
        headers: { "Content-Type": "application/json", "X-Verdo-Event": event, "X-Verdo-Delivery": deliveryId, "X-Verdo-Timestamp": String(ts), "X-Verdo-Signature": signForTests(opts.webhookSecret, ts, body) },
      };
    },
  };
}
