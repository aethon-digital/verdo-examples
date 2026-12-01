/**
 * Settle Teams Example: Client Sign-Off
 *
 * Demonstrates external stakeholder approval:
 * 1. Agent creates a sign-off request for a client deliverable
 * 2. Settle sends the client a private email with a vote link
 * 3. Client clicks the link, approves or rejects in their browser (no account needed)
 * 4. Agent polls for the result
 * 5. Result flows back to the workflow with audit trail
 *
 * Run: SETTLE_API_KEY=stlk_xxx CLIENT_EMAIL=client@example.com npx tsx run.ts
 */

const API_BASE = "https://settle.ink/api/v1";
const API_KEY = process.env.SETTLE_API_KEY;
const CLIENT_EMAIL = process.env.CLIENT_EMAIL;

if (!API_KEY) {
  console.error("Set SETTLE_API_KEY environment variable. Get one at https://settle.ink/dashboard/settings");
  process.exit(1);
}
if (!CLIENT_EMAIL) {
  console.error("Set CLIENT_EMAIL to the email address of the person who should approve.");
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

const projectName = "Q4 Brand Refresh";
const deliverable = "Final logo suite and brand guidelines PDF";
const idempotencyKey = `signoff-${projectName.toLowerCase().replace(/\s/g, "-")}-${Date.now()}`;

console.log(`\n--- Settle Teams Client Sign-Off Example ---\n`);
console.log(`Requesting sign-off from ${CLIENT_EMAIL}`);
console.log(`Project: ${projectName}`);
console.log(`Deliverable: ${deliverable}\n`);

const decision = await api("/decisions", {
  title: `Sign off on ${deliverable}`,
  description: `${projectName}: The ${deliverable} is ready for your review and approval. Please approve to proceed to production, or reject with feedback.`,
  options: [
    { text: "Approved — proceed to production" },
    { text: "Rejected — needs revision" },
  ],
  tags: ["client-sign-off", "deliverable"],
  idempotency_key: idempotencyKey,
  deadline_minutes: 1440,
});

console.log(`Decision created: ${decision.id}`);
console.log(`Status: ${decision.status}`);
console.log(`\nSettle is sending ${CLIENT_EMAIL} a private vote link.`);
console.log(`The client will:`);
console.log(`  1. Receive an email with a "Vote now" button`);
console.log(`  2. Click it — opens in their browser`);
console.log(`  3. Tap "Approved" or "Rejected"`);
console.log(`  4. Done. No account, no app, no install.\n`);
console.log(`Waiting for client response...\n`);

const POLL_INTERVAL_MS = 5000;
const MAX_POLLS = 1200;
let result: Decision = decision;

for (let i = 0; i < MAX_POLLS; i++) {
  await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  result = await api(`/decisions/${decision.id}`);
  if (result.status === "decided" || result.status === "expired" || result.status === "cancelled") break;
  if (i % 12 === 0 && i > 0) console.log(`  Still waiting... (${Math.round((i * POLL_INTERVAL_MS) / 1000 / 60)} min elapsed)`);
}

if (result.status === "decided") {
  console.log(`Client responded!`);
  console.log(`Decision: ${result.outcome?.option_text}`);
  console.log(`Settled at: ${result.settled_at}`);
  if (result.rationale) console.log(`Client note: ${result.rationale}`);
  if (result.outcome?.option_text?.startsWith("Approved")) {
    console.log(`\nProceeding to production. Updating project tracker...`);
  } else {
    console.log(`\nRevision requested. Creating follow-up task...`);
  }
} else if (result.status === "expired") {
  console.log(`Client did not respond within 24 hours.`);
} else {
  console.log(`Decision status: ${result.status}`);
}

console.log(`\nAudit trail: https://settle.ink/dashboard/decisions/${decision.id}`);
console.log(`Done.`);
