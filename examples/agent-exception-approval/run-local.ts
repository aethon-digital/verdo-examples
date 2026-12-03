/**
 * The same flow offline, against local stand-ins for Verdo and Asana. No keys needed.
 * Run: npx tsx run-local.ts
 */
import type { AddressInfo } from "node:net";
import { startMockVerdo } from "./mock/verdo-mock.js";
import { startMockAsana } from "./mock/asana-mock.js";
import { verdoClient } from "./src/verdo.js";
import { asanaUpdateDueDate } from "./src/actions.js";
import { executeIfAuthorized } from "./src/executor.js";
import { memoryInboxStore } from "./src/inbox.js";
import { webhookServer } from "./src/server.js";
import { sweepAwaiting } from "./src/sweep.js";

const KEY = "vdok_local";
const SECRET = "whsec_local";
const verdoMock = await startMockVerdo({ apiKeys: [KEY], webhookSecret: SECRET });
const asanaMock = await startMockAsana();
const log = (m: string) => console.log(`[agent] ${m}`);
const verdo = verdoClient({ baseUrl: verdoMock.url, apiKey: KEY });
const deps = { verdo, runners: { "asana.update_due_date": asanaUpdateDueDate({ token: "local", baseUrl: asanaMock.url }) }, log };
const run = (id: string) => executeIfAuthorized(deps, id);

const server = webhookServer({ secret: SECRET, inbox: memoryInboxStore(), onDecision: run, log });
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const hook = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
const deliver = (e: ReturnType<typeof verdoMock.event>) => fetch(hook, { method: "POST", headers: e.headers, body: e.body });
const pause = () => new Promise((r) => setTimeout(r, 200));

const { id } = await verdo.createDecision({
  title: "Supplier slipped 7 days: what now?",
  tags: ["vendor-exception"],
  idempotencyKey: "local-demo",
  options: [
    { label: "Move the milestone +7 days", action: { category: "scheduling", summary: "Move the launch milestone to 15 Dec", action_type: "asana.update_due_date", params: { task_gid: "1205", due_on: "2026-12-15" } } },
    "Keep the date and cut scope",
  ],
});
console.log("1. Proposed. Nothing runs yet:", (await run(id)).result);
const early = verdoMock.event(id, "decision.created"); // seq 1, delivered late below

verdoMock.approve(id, "Move the milestone +7 days");
console.log("2. The ops lead approved in Verdo. Verdo sends decision.settled (twice: a retry).");
const settled = verdoMock.event(id, "decision.settled");
await deliver(settled);
await deliver(settled);
await pause();

console.log("3. An older event (seq 1) arrives late, out of order.");
await deliver(early);
await pause();

console.log("4. The sweep runs: nothing left to do.", await sweepAwaiting(verdo, run), "awaiting");
console.log(`\nAsana was called ${asanaMock.calls.length} time(s). Decision status: ${verdoMock.decisions.get(id)!.status}.`);

server.close();
await verdoMock.close();
await asanaMock.close();
