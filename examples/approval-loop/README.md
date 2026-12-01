# Exception Approval Loop

An AI agent requests human approval before deploying to production. Verdo routes the decision, the human responds, and the agent proceeds with a verified answer.

## What this example does

1. Creates a decision: "Deploy v2.4.1 to production?"
2. Verdo routes it to the approver configured in your workspace routing rules
3. The approver sees it in Slack, email, or Teams and approves/rejects
4. The script detects the result, verifies the request fingerprint, and proceeds

## Key safety features demonstrated

- **Idempotency**: Re-running the script with the same key returns the existing decision (no duplicates)
- **Request fingerprint**: The agent verifies the approval matches the exact request it made (no TOCTOU)
- **Timeout handling**: The script handles expiry and escalation gracefully

## Run it

```bash
npm install
export VERDO_API_KEY=vdok_your_key_here
npx tsx run.ts
```

## Configure routing

In your Verdo dashboard ([verdo.ink/dashboard/settings](https://verdo.ink/dashboard/settings)), set up a routing rule:

- **Tag match**: `deployment`
- **Route to**: Your Slack channel, a specific person, or an email address
- **Escalation**: If no response in 15 minutes, escalate to the team lead

Without routing rules, the decision appears on your dashboard for manual resolution.
