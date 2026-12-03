/**
 * The family flow offline, against a local stand-in for Settle. No keys needed.
 * Run: npx tsx run-local.ts
 */
import type { AddressInfo } from "node:net";
import { startMockSettle } from "./mock/settle-mock.js";
import { settleClient } from "./src/settle.js";
import { FamilyAgent, memoryStore } from "./src/family-agent.js";
import { callbackServer } from "./src/server.js";

const settle = await startMockSettle();
const store = memoryStore();
const user = {
  tell: async (m: string) => console.log(`[to user] ${m}`),
  ask: async (q: string) => (console.log(`[asks user] ${q}  -> user says: yes`), true),
};
const book = async (choice: string) => (console.log(`[booking] a table at ${choice}`), { reference: "TABLE-42" });

// The callback server needs the agent, and the agent needs the server's URL: build twice.
const holder = new FamilyAgent({ settle: settleClient({ baseUrl: settle.url, client: "family-example" }), store, user, book });
const server = callbackServer(holder);
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const agent = new FamilyAgent({ settle: settleClient({ baseUrl: settle.url, client: "family-example" }), store, user, book, notifyUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/settle` });

console.log("1. The agent asks the family (a retry of the same request returns the same poll):");
await agent.ask("Where should we eat on Friday?", ["Nando's", "Wagamama", "Cook at home"], "first");
const code = await agent.ask("Where should we eat on Saturday?", ["Nando's", "Wagamama", "Cook at home"], "dinner-sat");
await agent.ask("Where should we eat on Saturday?", ["Nando's", "Wagamama", "Cook at home"], "dinner-sat");

console.log("\n2. The family votes; the poll closes; Settle calls back (twice: a retry).");
await settle.close(code, { "Nando's": 4, Wagamama: 1 }, { sendTwice: true });
await new Promise((r) => setTimeout(r, 200));

console.log("\n3. A later check of open polls (Saturday's is handled; Friday's hasn't closed yet):", await agent.checkOpenPolls());
server.close();
await settle.close_();
