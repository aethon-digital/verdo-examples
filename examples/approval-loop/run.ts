/**
 * Verdo Example: Exception Approval Loop
 *
 * Demonstrates the full agent-to-human decision cycle:
 * 1. Agent prepares a deployment request
 * 2. Creates a Verdo decision with idempotency key and tags
 * 3. Verdo routes to the configured approver (Slack, email, or Teams)
 * 4. Human approves or rejects
 * 5. Agent polls check_decision until resolved
 * 6. Agent verifies the request fingerprint matches
 * 7. Agent proceeds or handles rejection/timeout
 *
 * Run: VERDO_API_KEY=vdok_xxx npx tsx run.ts
 */

const API_BASE = "https://verdo.ink/api/v1";
const API_KEY = process.env.VERDO_API_KEY;

if (!API_KEY) {
  console.error("Set VERDO_API_KEY environment variable. Get one at https://verdo.ink/dashboard/settings");
  process.exit(1);
}

interface Decision {
  id: string;
  status: string;
  request_fingerprint: string;
  outcome?: { option_id: string; option_text: string };
  settled_at?: string;
  rationale?: string;
}

async function api(path: string, body?: Record<string, unknown>): Promise<Decision> {
  const res = await fetch(`${API_BASE}${path}`, {
    method: body ? "POST" : "GET",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${API_KEY}`,
    },
    ...(body && { body: JSON.stringify(body) }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`API ${res.status}: ${text}`);
  }
  return res.json() as Promise<Decision>;
}

const deployVersion = "v2.4.1";
const idempotencyKey = `deploy-${deployVersion}-${Date.now()}`;

console.log(`\n--- Verdo Exception Approval Example ---\n`);
console.log(`Requesting approval to deploy ${deployVersion} to production...\n`);

const decision = await api("/decisions", {
  title: `Deploy ${deployVersion} to production?`,
  description: `Release ${deployVersion} includes: database migration, API breaking change, new auth flow. Requires sign-off before proceeding.`,
  options: [
    { text: "Approve deployment" },
    { text: "Reject — roll back" },
  ],
  tags: ["exception", "deployment", "production"],
  idempotency_key: idempotencyKey,
  deadline_minutes: 30,
});

const originalFingerprint = decision.request_fingerprint;
console.log(`Decision created: ${decision.id}`);
console.log(`Status: ${decision.status}`);
console.log(`Fingerprint: ${originalFingerprint}`);
console.log(`\nWaiting for human decision (check Slack or email)...\n`);

const POLL_INTERVAL_MS = 3000;
const MAX_POLLS = 200;
let result: Decision = decision;

for (let i = 0; i < MAX_POLLS; i++) {
  await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  result = await api(`/decisions/${decision.id}`);
  if (result.status === "decided" || result.status === "expired" || result.status === "cancelled") break;
  if (i % 10 === 0 && i > 0) console.log(`  Still waiting... (${Math.round((i * POLL_INTERVAL_MS) / 1000)}s elapsed)`);
}

if (result.status === "decided") {
  if (result.request_fingerprint !== originalFingerprint) {
    console.error("SAFETY: Request fingerprint changed! The decision was modified after creation.");
    console.error("The approval may not apply to the original request. Aborting.");
    process.exit(1);
  }
  console.log(`Decision settled!`);
  console.log(`Outcome: ${result.outcome?.option_text}`);
  console.log(`Settled at: ${result.settled_at}`);
  if (result.rationale) console.log(`Rationale: ${result.rationale}`);
  console.log(`Fingerprint verified: matches original request.\n`);
  if (result.outcome?.option_text === "Approve deployment") {
    console.log(`Proceeding with deployment of ${deployVersion}...`);
  } else {
    console.log(`Deployment rejected. Rolling back.`);
  }
} else if (result.status === "expired") {
  console.log(`Decision expired. No human responded within the deadline.`);
} else if (result.status === "cancelled") {
  console.log(`Decision was cancelled.`);
} else {
  console.log(`Timed out waiting for decision (status: ${result.status}).`);
}
console.log(`\nDone.`);
