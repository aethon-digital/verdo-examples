import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { startMockVerdo } from "../mock/verdo-mock.js";
import { APPROVE, HOLD, runApprovalLoop } from "../src/loop.js";
import { report } from "../src/report.js";
import { VerdoApiError, verdoClient, type VerdoClient } from "../src/verdo.js";

let mock: Awaited<ReturnType<typeof startMockVerdo>>;
beforeEach(async () => void (mock = await startMockVerdo("k")));
afterEach(() => mock.close());

const run = (o: { client?: VerdoClient; timeoutMs?: number; title?: string } = {}) =>
  runApprovalLoop({ client: o.client ?? verdoClient({ apiKey: "k", baseUrl: mock.url }), title: o.title ?? "Deploy v1?", tags: ["deployment"], idempotencyKey: "deploy-v1", pollMs: 5, timeoutMs: o.timeoutMs ?? 2_000, log: () => {} });
/** Start the loop, wait for the decision, do something to it, return the result. */
async function after(act: (id: string) => void) {
  const p = run();
  while (mock.decisions.size === 0) await new Promise((r) => setTimeout(r, 2));
  act([...mock.decisions.keys()][0]!);
  return p;
}

describe("approval loop", () => {
  it("approved: the only result that deploys", async () => {
    const r = await after((id) => mock.approve(id, APPROVE));
    assert.equal(r.kind, "approved");
    assert.equal(report(r).exitCode, 0);
  });

  for (const [name, status, outcome, kind] of [
    ["decided for the other option is not approval", "decided", HOLD, "declined"],
    ["rejected", "rejected", null, "rejected"],
    ["cancelled", "cancelled", null, "cancelled"],
    ["no answer by the deadline", "stalled", null, "expired"],
    ["already carried out by someone else", "implemented", APPROVE, "closed_otherwise"],
    ["reversed after approval", "reversed", APPROVE, "closed_otherwise"],
  ] as const)
    it(name, async () => {
      const r = await after((id) => mock.finish(id, status, outcome));
      assert.equal(r.kind, kind);
      assert.equal(report(r).exitCode, 1);
    });

  it("a vote is not an approval", async () => {
    const r = await after((id) => mock.finish(id, "decided", APPROVE));
    assert.equal(r.kind, "vote_only");
    assert.equal(report(r).exitCode, 1);
  });

  it("the approver choosing the other option is not approval", async () => {
    assert.equal((await after((id) => mock.approve(id, HOLD))).kind, "declined");
  });

  it("the later review verdict is not the chosen option", async () => {
    const real = verdoClient({ apiKey: "k", baseUrl: mock.url });
    const reviewed = { status: "decided", outcome: "success", outcome_option_label: null, authorization: { level: "approval", valid_until: "2999-01-01T00:00:00Z" } } as const;
    const client: VerdoClient = { ...real, getDecision: async (id) => ({ ...(await real.getDecision(id)), ...reviewed }) };
    assert.equal((await run({ client })).kind, "declined");
  });

  it("an approval that has run out no longer counts", async () => {
    const r = await after((id) => mock.approve(id, APPROVE, -1));
    assert.equal(r.kind, "approval_expired");
    assert.equal(report(r).exitCode, 1);
  });

  it("no authorization in the answer: refuses", async () => {
    const real = verdoClient({ apiKey: "k", baseUrl: mock.url });
    const client: VerdoClient = { ...real, getDecision: async (id) => ({ ...(await real.getDecision(id)), status: "decided", outcome_option_label: APPROVE, authorization: undefined }) };
    assert.equal((await run({ client })).kind, "vote_only");
  });

  it("refuses an approval of an edited request", async () => {
    const r = await after((id) => (mock.edit(id, "Deploy v1 and drop the database?"), mock.approve(id, APPROVE)));
    assert.equal(r.kind, "changed");
    assert.equal(report(r).exitCode, 1);
  });

  it("refuses an approval read back without a fingerprint", async () => {
    const real = verdoClient({ apiKey: "k", baseUrl: mock.url });
    const client: VerdoClient = { ...real, getDecision: async (id) => ({ ...(await real.getDecision(id)), status: "decided", outcome_option_label: APPROVE, authorization: { level: "approval", valid_until: "2999-01-01T00:00:00Z" }, request_fingerprint: null }) };
    assert.equal((await run({ client })).kind, "changed");
  });

  it("stops waiting while it is still open, and a second run resumes the same decision", async () => {
    assert.equal((await run({ timeoutMs: 30 })).kind, "timeout");
    const r = await after((id) => mock.approve(id, APPROVE));
    assert.equal(r.kind, "approved");
    assert.equal(mock.decisions.size, 1);
  });

  it("the same key with a different request is an error, not a second decision", async () => {
    await run({ timeoutMs: 30 });
    await assert.rejects(run({ title: "Deploy v2?" }), (e) => e instanceof VerdoApiError && e.status === 409);
  });

  it("a wrong key is an error", async () => {
    await assert.rejects(run({ client: verdoClient({ apiKey: "no", baseUrl: mock.url }) }), (e) => e instanceof VerdoApiError && e.status === 401);
  });
});
