import { createServer, type Server } from "node:http";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { signForTests } from "../src/signature.js";
import type { PollStatus } from "../src/types.js";

// A local stand-in for Settle's guest poll API, enough to run the example offline and in CI.
// It follows the hosted rules this example relies on: a guest_token from the first create,
// idempotency_key per token (same request: the same poll; another request: 409), 3 open polls
// per token, a notify_secret returned once, one signed poll.closed whose data is the status
// body, and "preference" on every result. It is not Settle.

interface Poll {
  code: string;
  token: string;
  question: string;
  options: string[];
  status: "open" | "expired";
  yes: Record<string, number>;
  voters: number;
  winner: string | null;
  notifyUrl: string | null;
  notifySecret: string | null;
  key: string | null;
  fingerprint: string;
}

export interface MockSettle {
  url: string;
  polls: Map<string, Poll>;
  /** The family votes and the deadline passes: the poll closes and the callback is sent. */
  close(code: string, votes: Record<string, number>, opts?: { dropCallback?: boolean; sendTwice?: boolean }): Promise<void>;
  close_(): Promise<void>;
}

export async function startMockSettle(): Promise<MockSettle> {
  const polls = new Map<string, Poll>();
  const tokens = new Set<string>();
  const json = (res: import("node:http").ServerResponse, status: number, body: unknown) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
  let url = "";

  const statusBody = (p: Poll): PollStatus => {
    const options = p.options.map((label) => ({ label, yes: p.yes[label] ?? 0, no: 0, maybe: 0 }));
    const won = p.winner ? options.find((o) => o.label === p.winner)! : null;
    return {
      short_code: p.code,
      poll_url: `${url}/p/${p.code}`,
      question: p.question,
      status: p.status,
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      total_voters: p.voters,
      winner: won,
      outcome_message: p.status !== "open" && !won ? (p.voters ? "No decision: no option got a yes vote" : "No decision: nobody voted") : null,
      options,
      authorization: { level: "preference", valid: false, reason: "group_preference_only" },
    };
  };

  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const path = new URL(req.url ?? "/", "http://mock").pathname;
      const body = chunks.length ? (JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>) : {};
      if (req.method === "POST" && path === "/api/v1/polls/guest") {
        const token = typeof body.guest_token === "string" ? body.guest_token : null;
        const key = typeof body.idempotency_key === "string" ? body.idempotency_key : null;
        if (key && !token) return json(res, 400, { error: "idempotency_key needs a guest_token" });
        if (token && !tokens.has(token)) return json(res, 400, { error: "This guest_token is not recognized." });
        const t = token ?? `gt_${randomBytes(8).toString("hex")}`;
        tokens.add(t);
        const fingerprint = createHash("sha256").update(JSON.stringify([body.question, body.options, body.deadline_minutes ?? 60])).digest("hex");
        const prior = key ? [...polls.values()].find((p) => p.token === t && p.key === key) : undefined;
        if (prior) {
          if (prior.fingerprint !== fingerprint) return json(res, 409, { error: "idempotency_key_reused", message: "Use a new key for a new poll.", short_code: prior.code });
          return json(res, 200, { short_code: prior.code, poll_url: `${url}/p/${prior.code}`, status_url: "", guest_token: t, expires_at: "", status: prior.status, share_message: `${prior.question}\nVote here: ${url}/p/${prior.code}`, created: false, replayed: true });
        }
        if ([...polls.values()].filter((p) => p.token === t && p.status === "open").length >= 3) return json(res, 429, { error: "You already have 3 open guest polls.", max_active: 3 });
        const code = randomBytes(3).toString("hex").toUpperCase();
        const notifyUrl = typeof body.notify_url === "string" ? body.notify_url : null;
        const p: Poll = { code, token: t, question: String(body.question), options: body.options as string[], status: "open", yes: {}, voters: 0, winner: null, notifyUrl, notifySecret: notifyUrl ? `whsec_${randomBytes(32).toString("hex")}` : null, key, fingerprint };
        polls.set(code, p);
        return json(res, 201, {
          short_code: code,
          poll_url: `${url}/p/${code}`,
          status_url: `${url}/api/v1/polls/${code}/status`,
          guest_token: t,
          expires_at: new Date(Date.now() + 3_600_000).toISOString(),
          status: "open",
          share_message: `${p.question}\nVote here: ${url}/p/${code}\nVoting closes in 2 hours.`,
          created: true,
          ...(notifyUrl ? { notify_url: notifyUrl, notify_secret: p.notifySecret } : {}),
        });
      }
      const m = path.match(/^\/api\/v1\/polls\/([^/]+)\/status$/);
      const p = m ? polls.get(m[1]!) : undefined;
      if (req.method === "GET" && p) return json(res, 200, statusBody(p));
      json(res, 404, { error: "not_found" });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  return {
    url,
    polls,
    async close(code, votes, opts = {}) {
      const p = polls.get(code)!;
      p.yes = votes;
      p.voters = Object.values(votes).reduce((a, b) => Math.max(a, b), 0);
      const best = Object.entries(votes).sort((a, b) => b[1] - a[1])[0];
      p.winner = best && best[1] > 0 ? best[0] : null;
      p.status = "expired"; // consumer polls close as expired, with the winner set
      if (!p.notifyUrl || !p.notifySecret || opts.dropCallback) return;
      const body = JSON.stringify({ event: "poll.closed", event_version: 2, lifecycle_seq: 1, short_code: code, idempotency_key: `poll.closed:${code}`, timestamp: new Date().toISOString(), data: statusBody(p) });
      const ts = Math.floor(Date.now() / 1000);
      const delivery = randomUUID();
      const headers = { "Content-Type": "application/json", "X-Settle-Event": "poll.closed", "X-Settle-Delivery": delivery, "X-Settle-Timestamp": String(ts), "X-Settle-Signature": signForTests(p.notifySecret, ts, body) };
      for (let i = 0; i < (opts.sendTwice ? 2 : 1); i++) await fetch(p.notifyUrl, { method: "POST", headers, body });
    },
    close_: () => new Promise((r) => server.close(() => r())),
  };
}
