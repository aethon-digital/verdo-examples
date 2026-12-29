/**
 * Verdo example: ask a person before deploying, against hosted Verdo.
 *
 *   VERDO_API_KEY=vdok_...       a full-access key
 *   DEPLOY_VERSION=v2.4.1        optional; each version is its own request
 *   SLACK_CHANNEL_ID=C...        optional; Verdo posts the decision's card there
 *
 * Run: npm start
 */
import { runApprovalLoop } from "./src/loop.js";
import { report } from "./src/report.js";
import { verdoClient } from "./src/verdo.js";

const apiKey = process.env.VERDO_API_KEY;
if (!apiKey) {
  console.error("Set VERDO_API_KEY. Create a full-access key at https://verdo.ink/dashboard/settings");
  process.exit(2);
}

const version = process.env.DEPLOY_VERSION ?? "v2.4.1";
const result = await runApprovalLoop({
  client: verdoClient({ apiKey, baseUrl: process.env.VERDO_BASE_URL }),
  title: `Deploy ${version} to production?`,
  tags: ["exception", "deployment"],
  idempotencyKey: `deploy-${version}-production`,
  channelId: process.env.SLACK_CHANNEL_ID || undefined,
  pollMs: 5_000,
  timeoutMs: 65 * 60_000, // a little longer than the decision's one-hour deadline
  log: (line) => console.log(line),
});

const { message, exitCode } = report(result);
console.log(message);
// Your deployment goes here, only when result.kind === "approved".
process.exitCode = exitCode;
