import { test, describe, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { startMockVerdo, type MockVerdo } from "../mock/verdo-mock.js";
import { startMockAsana } from "../mock/asana-mock.js";
import { verdoClient } from "../src/verdo.js";
import { asanaUpdateDueDate } from "../src/actions.js";
import { executeIfAuthorized } from "../src/executor.js";
import { memoryInboxStore, acceptEvent } from "../src/inbox.js";
import { webhookServer } from "../src/server.js";
import { sweepAwaiting } from "../src/sweep.js";
import { verifyVerdoSignature, signForTests } from "../src/signature.js";

// Spec v3 section 8: tests 11 (dedupe by delivery id and lifecycle_seq), 33 (the sweep
// executes a lost-callback decision once) and 34 (out-of-order events), plus the rules the
// example exists to show: never act on a webhook's payload, report unknown on a timeout.

const KEY = "vdok_test";
const SECRET = "whsec_" + "a".repeat(64);
const MOVE = { category: "scheduling", summary: "Move the launch milestone to 15 Dec", action_type: "asana.update_due_date", params: { task_gid: "1205", due_on: "2026-12-15" } };

let verdo: MockVerdo;
let asana: Awaited<ReturnType<typeof startMockAsana>>;

before(async () => {
  verdo = await startMockVerdo({ apiKeys: [KEY], webhookSecret: SECRET });
  asana = await startMockAsana();
});
after(async () => {
  await verdo.close();
  await asana.close();
});
beforeEach(() => {
  asana.calls.length = 0;
});

const client = () => verdoClient({ baseUrl: verdo.url, apiKey: KEY });
const deps = (asanaUrl = asana.url, timeoutMs = 2_000) => ({ verdo: client(), runners: { "asana.update_due_date": asanaUpdateDueDate({ token: "t", baseUrl: asanaUrl }) }, actionTimeoutMs: timeoutMs });

async function approvedDecision(): Promise<string> {
  const { id } = await client().createDecision({ title: "Supplier slipped: what now?", options: [{ label: "Move +7 days", action: MOVE }, "Cut scope"], tags: ["vendor-exception"], idempotencyKey: `k-${Math.random()}` });
  verdo.approve(id, "Move +7 days");
  return id;
}

describe("signature", () => {
  test("a valid signature passes; a tampered body, a wrong secret or an old timestamp fails", () => {
    const ts = Math.floor(Date.now() / 1000);
    const body = '{"a":1}';
    const sig = signForTests(SECRET, ts, body);
    assert.equal(verifyVerdoSignature({ rawBody: body, signature: sig, timestamp: String(ts), secret: SECRET }), true);
    assert.equal(verifyVerdoSignature({ rawBody: '{"a":2}', signature: sig, timestamp: String(ts), secret: SECRET }), false);
    assert.equal(verifyVerdoSignature({ rawBody: body, signature: sig, timestamp: String(ts), secret: "whsec_other" }), false);
    assert.equal(verifyVerdoSignature({ rawBody: body, signature: signForTests(SECRET, ts - 3600, body), timestamp: String(ts - 3600), secret: SECRET }), false);
  });
});

describe("inbox (tests 11 and 34)", () => {
  test("11: a repeated delivery id is a duplicate; a repeated lifecycle_seq is stale", async () => {
    const store = memoryInboxStore();
    const e = { event: "decision.settled", event_version: 2, decision_id: "d1", idempotency_key: "x", timestamp: "", proposal_version: 1, lifecycle_seq: 3, data: {} };
    assert.equal(await acceptEvent(store, "del-1", e), "accepted");
    assert.equal(await acceptEvent(store, "del-1", e), "duplicate_delivery");
    assert.equal(await acceptEvent(store, "del-2", e), "stale");
  });

  test("34: an older event arriving after a newer one is stale", async () => {
    const store = memoryInboxStore();
    const base = { event_version: 2, decision_id: "d1", idempotency_key: "x", timestamp: "", proposal_version: 1, data: {} };
    assert.equal(await acceptEvent(store, "del-5", { ...base, event: "decision.reversed", lifecycle_seq: 5 }), "accepted");
    assert.equal(await acceptEvent(store, "del-4", { ...base, event: "decision.settled", lifecycle_seq: 4 }), "stale");
  });
});

describe("executor", () => {
  test("an approved action runs once and is reported executed with what it changed", async () => {
    const id = await approvedDecision();
    const r = await executeIfAuthorized(deps(), id);
    assert.deepEqual(r, { result: "executed", externalRef: "https://app.asana.com/0/0/1205" });
    assert.deepEqual(asana.calls, [{ gid: "1205", due_on: "2026-12-15" }]);
    assert.equal(verdo.decisions.get(id)!.status, "implemented");
    assert.equal(verdo.decisions.get(id)!.receipts[0]!.detail, "gid 1205, modified_at 2026-12-03T09:00:00.000Z");
    // Again (a retried webhook, a second worker): nothing runs twice.
    assert.equal((await executeIfAuthorized(deps(), id)).result, "not_authorized");
    assert.equal(asana.calls.length, 1);
  });

  test("never acts on a webhook's payload: an event that says 'valid' after a reversal runs nothing", async () => {
    const id = await approvedDecision();
    const stale = verdo.event(id, "decision.settled"); // its data.authorization says valid
    assert.equal((stale.payload.data.authorization as { valid: boolean }).valid, true);
    verdo.reverse(id);
    const r = await executeIfAuthorized(deps(), id);
    assert.deepEqual(r, { result: "not_authorized", reason: "decision_reversed" });
    assert.equal(asana.calls.length, 0);
  });

  test("a timeout after sending reports unknown (never executed or failed), and blocks new claims", async () => {
    const hanging = await startMockAsana({ hang: true });
    try {
      const id = await approvedDecision();
      const r = await executeIfAuthorized(deps(hanging.url, 200), id);
      assert.equal(r.result, "unknown");
      assert.equal(verdo.decisions.get(id)!.receipts[0]!.status, "unknown");
      assert.deepEqual(await executeIfAuthorized(deps(), id), { result: "not_authorized", reason: "reconciliation_required" });
    } finally {
      await hanging.close();
    }
  });
});

describe("webhook server and sweep (tests 11, 33, 34 end to end)", () => {
  test("signed events re-check and execute once; duplicates and stale events do nothing; bad signatures get 401", async () => {
    const id = await approvedDecision();
    const runs: string[] = [];
    const server = webhookServer({ secret: SECRET, inbox: memoryInboxStore(), onDecision: async (d) => runs.push((await executeIfAuthorized(deps(), d)).result) });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
    try {
      const ev = verdo.event(id, "decision.settled");
      const send = (e: typeof ev) => fetch(url, { method: "POST", headers: e.headers, body: e.body });
      assert.equal((await send(ev)).status, 200);
      assert.equal((await send(ev)).status, 200); // the same delivery again
      assert.equal((await fetch(url, { method: "POST", headers: { ...ev.headers, "X-Verdo-Signature": "sha256=00" }, body: ev.body })).status, 401);
      await new Promise((r) => setTimeout(r, 300));
      assert.deepEqual(runs, ["executed"]);
      assert.equal(asana.calls.length, 1);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  test("33: a decision whose webhook was lost is found by the sweep and executed once", async () => {
    const id = await approvedDecision(); // no event delivered
    const run = (d: string) => executeIfAuthorized(deps(), d);
    assert.ok((await sweepAwaiting(client(), run)) >= 1);
    assert.equal(verdo.decisions.get(id)!.status, "implemented");
    const before = asana.calls.length;
    await sweepAwaiting(client(), run); // again: nothing is awaiting
    assert.equal(asana.calls.length, before);
  });
});

// Review fixes (2026-12-03): the executor must never carry out an approved action twice, and
// must never record a completed action as failed.
describe("review: at most once, honest receipts", () => {
  test("must-fix 1: a webhook and the sweep running at the same time act once", async () => {
    const id = await approvedDecision();
    const r = await Promise.all([executeIfAuthorized(deps(), id), executeIfAuthorized(deps(), id)]);
    assert.equal(asana.calls.length, 1);
    assert.deepEqual(r.map((x) => x.result).sort(), ["executed", "skipped"]);
  });

  test("must-fix 2: if the executed report fails, it is retried and never becomes failed", async () => {
    const id = await approvedDecision();
    verdo.failReports(2); // the first two report calls get a 502
    const r = await executeIfAuthorized({ ...deps(), reportRetryDelaysMs: [1, 1, 1] }, id);
    assert.equal(r.result, "executed");
    const receipts = verdo.decisions.get(id)!.receipts;
    assert.deepEqual(receipts.map((x) => x.status), ["executed"]);
    assert.equal(verdo.decisions.get(id)!.status, "implemented");
  });

  test("must-fix 2: if the report never gets through, the result is remembered and the sweep reports it (never re-runs it)", async () => {
    const id = await approvedDecision();
    const pending = new Map();
    verdo.failReports(10);
    const first = await executeIfAuthorized({ ...deps(), reportRetryDelaysMs: [1], pendingReports: pending }, id);
    assert.equal(first.result, "executed_report_pending");
    assert.equal(asana.calls.length, 1);
    verdo.failReports(0);
    const run = (d: string) => executeIfAuthorized({ ...deps(), reportRetryDelaysMs: [1], pendingReports: pending }, d);
    await sweepAwaiting(client(), run, undefined, { verdo: client(), pendingReports: pending });
    assert.equal(asana.calls.length, 1);
    assert.equal(verdo.decisions.get(id)!.receipts[0]!.status, "executed");
    assert.equal(verdo.decisions.get(id)!.status, "implemented");
  });

  test("must-fix 3: after a failed attempt, the next run claims again (a new attempt key) and can succeed", async () => {
    const failing = await startMockAsana({ status: 422 });
    try {
      const id = await approvedDecision();
      assert.equal((await executeIfAuthorized(deps(failing.url), id)).result, "failed");
      const second = await executeIfAuthorized(deps(), id);
      assert.equal(second.result, "executed");
      assert.deepEqual(verdo.decisions.get(id)!.receipts.map((x) => [x.key.split(":").pop(), x.status]), [["1", "failed"], ["2", "executed"]]);
    } finally {
      await failing.close();
    }
  });

  test("must-fix 4: a dropped connection after sending is unknown, not failed", async () => {
    const dropping = await startMockAsana({ drop: true });
    try {
      const id = await approvedDecision();
      assert.equal((await executeIfAuthorized(deps(dropping.url), id)).result, "unknown");
      assert.equal(verdo.decisions.get(id)!.receipts[0]!.status, "unknown");
    } finally {
      await dropping.close();
    }
  });

  test("must-fix 4: an HTTP error response, or a check before sending, is failed", async () => {
    const id = await approvedDecision();
    const bad = { ...deps(), runners: { "asana.update_due_date": asanaUpdateDueDate({ token: "t", baseUrl: asana.url }) } };
    verdo.decisions.get(id)!.options[0]!.action!.params = { task_gid: "not-a-number" };
    assert.equal((await executeIfAuthorized(bad, id)).result, "failed");
    assert.equal(asana.calls.length, 0);
  });

  test("a started receipt older than the action timeout (a crashed run) is reported unknown for a person to check", async () => {
    const id = await approvedDecision();
    const version = (await client().getDecision(id)).authorization!.action!.version;
    await client().claim(id, version, `exec:${id}:${version}:1`);
    verdo.ageReceipts(id, 60_000);
    const r = await executeIfAuthorized({ ...deps(), actionTimeoutMs: 1_000 }, id);
    assert.equal(r.result, "skipped");
    assert.equal(verdo.decisions.get(id)!.receipts[0]!.status, "unknown");
    assert.equal(asana.calls.length, 0);
  });

  test("minor: a webhook without X-Verdo-Delivery is rejected (400), not stored under an empty id", async () => {
    const id = await approvedDecision();
    const server = webhookServer({ secret: SECRET, inbox: memoryInboxStore(), onDecision: async () => {} });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    try {
      const ev = verdo.event(id, "decision.settled");
      const { "X-Verdo-Delivery": _omit, ...headers } = ev.headers;
      const res = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`, { method: "POST", headers, body: ev.body });
      assert.equal(res.status, 400);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  test("minor: the mock replays a create with the same idempotency key, as Verdo does", async () => {
    const input = { title: "T", options: ["A", "B"], idempotencyKey: "same-key" };
    const a = await client().createDecision(input);
    const b = await client().createDecision(input);
    assert.equal(a.id, b.id);
  });
});
