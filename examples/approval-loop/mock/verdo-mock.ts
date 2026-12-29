import { createServer, type Server } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";

// A local stand-in for the two Verdo endpoints this example calls, with the hosted API's paths,
// field names and answers. Any other path or method is refused, as Verdo refuses it. It is not Verdo.

interface Dec { id: string; title: string; options: string[]; status: string; chosen: string | null; fingerprint: string; rationale: string | null; level: string; validUntil: string | null }

export async function startMockVerdo(apiKey: string) {
  const decisions = new Map<string, Dec>();
  const byKey = new Map<string, { id: string; request: string }>();
  const print = (title: string, options: string[]) => createHash("sha256").update(JSON.stringify([title, options])).digest("hex");
  let base = "";
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    const json = (status: number, body: unknown) => void res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const path = new URL(req.url ?? "/", "http://mock").pathname;
      if (path === "/api/v1/decisions" && req.method === "POST") return void res.writeHead(405).end();
      if (req.headers.authorization !== `Bearer ${apiKey}`) return json(401, { error: "invalid or missing API key" });
      if (path === "/api/zapier/decisions" && req.method === "POST") {
        const b = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { title?: string; options?: unknown[]; idempotency_key?: string };
        const options = (b.options ?? []).filter((o): o is string => typeof o === "string");
        if (!b.title || options.length < 2) return json(400, { error: "title and 2+ options required" });
        const request = print(b.title, options);
        const prior = b.idempotency_key ? byKey.get(b.idempotency_key) : undefined;
        if (prior && prior.request !== request) return json(409, { error: "idempotency_key_reused" });
        const d: Dec = prior ? decisions.get(prior.id)! : { id: randomUUID(), title: b.title, options, status: "active", chosen: null, fingerprint: request, rationale: null, level: "none", validUntil: null };
        decisions.set(d.id, d);
        if (b.idempotency_key && !prior) byKey.set(b.idempotency_key, { id: d.id, request });
        return json(prior ? 200 : 201, { id: d.id, url: `${base}/dashboard/d/${d.id}`, request_fingerprint: d.fingerprint, created: !prior, replayed: Boolean(prior) });
      }
      const d = req.method === "GET" ? decisions.get(path.match(/^\/api\/zapier\/decisions\/([^/]+)$/)?.[1] ?? "") : undefined;
      if (!d) return json(404, { error: "not found" });
      json(200, { decision: { id: d.id, decision_id: d.id, title: d.title, status: d.status, outcome: null, outcome_option_label: d.chosen, request_fingerprint: d.fingerprint, notification_status: "pending", authorization: { level: d.level, valid_until: d.validUntil }, rationale: d.rationale, url: `${base}/dashboard/d/${d.id}` } });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    url: base,
    decisions,
    /** The decision ends some way that isn't an approver's approval: a vote, a rejection, a deadline... */
    finish(id: string, status: string, chosen: string | null = null, rationale: string | null = null) {
      Object.assign(decisions.get(id)!, { status, chosen, rationale, level: status === "decided" ? "preference" : "none", validUntil: null });
    },
    /** The approver makes the call on an option. */
    approve(id: string, chosen: string, validForMs = 72 * 3_600_000) {
      Object.assign(decisions.get(id)!, { status: "decided", chosen, level: "approval", validUntil: new Date(Date.now() + validForMs).toISOString() });
    },
    /** Someone edits the decision: its fingerprint changes. */
    edit(id: string, title: string) {
      const d = decisions.get(id)!;
      d.title = title;
      d.fingerprint = print(title, d.options);
    },
    close: () => new Promise<void>((r) => (server.closeAllConnections(), server.close(() => r()))),
  };
}
