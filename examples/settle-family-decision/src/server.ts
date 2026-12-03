import { createServer, type Server } from "node:http";
import type { FamilyAgent } from "./family-agent.js";

// Receives Settle's poll.closed callbacks and hands them to the agent (raw body: the
// signature covers it byte for byte).
export function callbackServer(agent: FamilyAgent): Server {
  return createServer((req, res) => {
    if (req.method !== "POST") return void res.writeHead(405).end();
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", async () => {
      const status = await agent.onWebhook(Buffer.concat(chunks).toString("utf8"), req.headers as Record<string, string | undefined>);
      res.writeHead(status).end();
    });
  });
}
