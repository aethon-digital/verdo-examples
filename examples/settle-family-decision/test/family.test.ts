import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { startMockSettle, type MockSettle } from "../mock/settle-mock.js";
import { settleClient, type SettleClient } from "../src/settle.js";
import { FamilyAgent, memoryStore, type AgentStore } from "../src/family-agent.js";
import { callbackServer } from "../src/server.js";
import { verifySettleSignature, signForTests } from "../src/signature.js";

// Spec v3 section 6.2: the Settle family example. A family vote is a preference: the agent
// asks its own user before booking. Callbacks are notifications: verified, de-duplicated,
// then the result is re-read. Retried creates return the same poll; a lost callback is caught.

let settle: MockSettle;
before(async () => {
  settle = await startMockSettle();
});
after(async () => {
  await settle.close_();
});

function harness(answer: boolean) {
  const told: string[] = [];
  const asked: string[] = [];
  const booked: string[] = [];
  let statusCalls = 0;
  const base = settleClient({ baseUrl: settle.url, client: "family-example" });
  const client: SettleClient = { createPoll: base.createPoll, status: async (c) => (statusCalls++, base.status(c)) };
  const store: AgentStore = memoryStore();
  return {
    told,
    asked,
    booked,
    store,
    statusCalls: () => statusCalls,
    make: (notifyUrl: string | null) =>
      new FamilyAgent({
        settle: client,
        store,
        notifyUrl,
        user: { tell: async (m) => void told.push(m), ask: async (q) => (asked.push(q), answer) },
        book: async (choice) => (booked.push(choice), { reference: `TABLE-${booked.length}` }),
      }),
  };
}

async function withServer<T>(agent: FamilyAgent, fn: (url: string) => Promise<T>): Promise<T> {
  const server = callbackServer(agent);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    return await fn(`http://127.0.0.1:${(server.address() as AddressInfo).port}/settle`);
  } finally {
    await new Promise<void>((r) => server.close(() => r()));
  }
}
const settleDown = () => new Promise((r) => setTimeout(r, 150));
const DINNER = ["Nando's", "Wagamama", "Cook at home"];

describe("signature", () => {
  test("valid passes; a tampered body, another secret or an old timestamp fails", () => {
    const ts = Math.floor(Date.now() / 1000);
    const s = "whsec_" + "a".repeat(64);
    const sig = signForTests(s, ts, "{}");
    assert.equal(verifySettleSignature({ rawBody: "{}", signature: sig, timestamp: String(ts), secret: s }), true);
    assert.equal(verifySettleSignature({ rawBody: "{ }", signature: sig, timestamp: String(ts), secret: s }), false);
    assert.equal(verifySettleSignature({ rawBody: "{}", signature: sig, timestamp: String(ts), secret: "whsec_x" }), false);
    assert.equal(verifySettleSignature({ rawBody: "{}", signature: signForTests(s, ts - 3600, "{}"), timestamp: String(ts - 3600), secret: s }), false);
  });
});

describe("asking the family", () => {
  test("the first poll gets a guest_token; later ones send an idempotency key; a retry returns the same poll", async () => {
    const h = harness(false);
    const agent = h.make(null);
    const first = await agent.ask("Dinner Friday?", DINNER, "dinner-1");
    assert.match(h.store.guestToken ?? "", /^gt_[0-9a-f]{16}$/);
    assert.equal(settle.polls.get(first)!.key, null); // no token yet: no key
    const second = await agent.ask("Dinner Saturday?", DINNER, "dinner-2");
    const retry = await agent.ask("Dinner Saturday?", DINNER, "dinner-2");
    assert.equal(retry, second);
    assert.equal(settle.polls.get(second)!.key, "family:dinner-2");
    assert.match(h.told.at(-1)!, /That poll already exists/);
    assert.equal([...settle.polls.values()].filter((p) => p.question === "Dinner Saturday?").length, 1);
  });
});

describe("hearing back", () => {
  test("a signed callback: the agent re-reads the result, says it is a preference, and asks before booking", async () => {
    const h = harness(true);
    const agent = h.make(null);
    await withServer(agent, async (hook) => {
      const a = h.make(hook);
      const code = await a.ask("Dinner Friday?", DINNER, `cb-${Date.now()}`);
      await settle.close(code, { "Nando's": 3, Wagamama: 1 });
      await settleDown();
    });
    assert.ok(h.statusCalls() >= 1); // the callback was a prompt to re-read, not the source of truth
    assert.ok(h.told.some((m) => m.includes("The family picked Nando's") && m.includes("That's their preference, not a booking.")));
    assert.deepEqual(h.asked, ["Do you want me to book Nando's?"]);
    assert.deepEqual(h.booked, ["Nando's"]);
  });

  test("without the user's yes nothing is booked", async () => {
    const h = harness(false);
    await withServer(h.make(null), async (hook) => {
      const a = h.make(hook);
      const code = await a.ask("Dinner Friday?", DINNER, `no-${Date.now()}`);
      await settle.close(code, { Wagamama: 2 });
      await settleDown();
    });
    assert.equal(h.asked.length, 1);
    assert.deepEqual(h.booked, []);
    assert.ok(h.told.includes("OK, I won't book anything."));
  });

  test("a repeated delivery is ignored: one question, one booking", async () => {
    const h = harness(true);
    await withServer(h.make(null), async (hook) => {
      const a = h.make(hook);
      const code = await a.ask("Dinner Friday?", DINNER, `twice-${Date.now()}`);
      await settle.close(code, { "Cook at home": 4 }, { sendTwice: true });
      await settleDown();
    });
    assert.equal(h.asked.length, 1);
    assert.deepEqual(h.booked, ["Cook at home"]);
  });

  test("a lost callback is caught by checking open polls (the same status call)", async () => {
    const h = harness(true);
    const agent = h.make("https://example.invalid/settle");
    const code = await agent.ask("Dinner Friday?", DINNER, `lost-${Date.now()}`);
    assert.deepEqual(await agent.checkOpenPolls(), { [code]: "still_open" });
    await settle.close(code, { "Nando's": 2 }, { dropCallback: true });
    assert.deepEqual(await agent.checkOpenPolls(), { [code]: "booked" });
    assert.deepEqual(await agent.checkOpenPolls(), {}); // handled: not asked again
    assert.deepEqual(h.booked, ["Nando's"]);
  });

  test("no winner: the user hears 'No decision' and is asked nothing", async () => {
    const h = harness(true);
    const agent = h.make(null);
    const code = await agent.ask("Dinner Friday?", DINNER, `none-${Date.now()}`);
    await settle.close(code, {});
    assert.equal(await agent.settle(code), "no_decision");
    assert.deepEqual(h.asked, []);
    assert.ok(h.told.at(-1)!.includes("No decision: nobody voted"));
  });

  test("a forged, unknown or unlabelled callback is refused and changes nothing", async () => {
    const h = harness(true);
    const agent = h.make("https://example.invalid/settle");
    const code = await agent.ask("Dinner Friday?", DINNER, `forged-${Date.now()}`);
    const body = JSON.stringify({ event: "poll.closed", short_code: code, data: {} });
    const ts = String(Math.floor(Date.now() / 1000));
    assert.equal(await agent.onWebhook(body, { "x-settle-delivery": "d1", "x-settle-timestamp": ts, "x-settle-signature": signForTests("whsec_wrong", Number(ts), body) }), 401);
    assert.equal(await agent.onWebhook(JSON.stringify({ short_code: "NOPE00" }), { "x-settle-delivery": "d2", "x-settle-timestamp": ts, "x-settle-signature": "sha256=00" }), 401);
    assert.equal(await agent.onWebhook(body, {}), 400);
    assert.deepEqual(h.asked, []);
  });
});

describe("at most once", () => {
  test("a callback and a check of open polls at the same moment ask the user once", async () => {
    const h = harness(true);
    const agent = h.make("https://example.invalid/settle");
    const code = await agent.ask("Dinner Friday?", DINNER, `race-${Date.now()}`);
    await settle.close(code, { Wagamama: 3 }, { dropCallback: true });
    const results = await Promise.all([agent.settle(code), agent.checkOpenPolls(), agent.settle(code)]);
    assert.equal(h.asked.length, 1);
    assert.deepEqual(h.booked, ["Wagamama"]);
    assert.ok(JSON.stringify(results).includes("booked"));
  });
});
