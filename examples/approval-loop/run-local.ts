/** The same loop offline, against a local stand-in for Verdo. No key needed. Run: npm run demo */
import { startMockVerdo } from "./mock/verdo-mock.js";
import { APPROVE, runApprovalLoop } from "./src/loop.js";
import { report } from "./src/report.js";
import { verdoClient } from "./src/verdo.js";

const mock = await startMockVerdo("vdok_local");
setTimeout(() => {
  console.log("(a person approves)");
  mock.finish([...mock.decisions.keys()][0]!, "decided", APPROVE);
}, 1_000);
const result = await runApprovalLoop({
  client: verdoClient({ apiKey: "vdok_local", baseUrl: mock.url }),
  title: "Deploy v2.4.1 to production?",
  tags: ["exception", "deployment"],
  idempotencyKey: "deploy-v2.4.1-production",
  pollMs: 300,
  timeoutMs: 10_000,
  log: (line) => console.log(line),
});
console.log(report(result).message);
await mock.close();
