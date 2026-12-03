import { createServer, type Server } from "node:http";
import { verifyVerdoSignature } from "./signature.js";
import { acceptEvent, type InboxStore } from "./inbox.js";
import type { VerdoEvent } from "./types.js";

// Receives Verdo's signed webhooks. Verify the raw body, de-duplicate, order by
// lifecycle_seq, answer 200 quickly, then re-check the decision (never act on the payload).

export function webhookServer(deps: {
  secret: string;
  inbox: InboxStore;
  onDecision: (decisionId: string) => Promise<unknown>;
  log?: (msg: string) => void;
}): Server {
  const log = deps.log ?? (() => {});
  return createServer((req, res) => {
    if (req.method !== "POST") return void res.writeHead(405).end();
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", async () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const ok = verifyVerdoSignature({
        rawBody: raw,
        signature: req.headers["x-verdo-signature"] as string | undefined,
        timestamp: req.headers["x-verdo-timestamp"] as string | undefined,
        secret: deps.secret,
      });
      if (!ok) return void res.writeHead(401).end();
      const deliveryId = String(req.headers["x-verdo-delivery"] ?? "");
      if (!deliveryId) return void res.writeHead(400).end(); // Verdo always sends it
      let event: VerdoEvent;
      try {
        event = JSON.parse(raw) as VerdoEvent;
      } catch {
        return void res.writeHead(400).end();
      }
      const verdict = await acceptEvent(deps.inbox, deliveryId, event);
      res.writeHead(200).end();
      log(`${event.event} seq ${event.lifecycle_seq} for ${event.decision_id}: ${verdict}`);
      if (verdict === "accepted") void deps.onDecision(event.decision_id).catch((e) => log(`re-check failed: ${String(e)}`));
    });
  });
}
