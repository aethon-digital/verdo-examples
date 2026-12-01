# Client Sign-Off for Agencies

An AI workflow requests client approval for a deliverable. The client gets a private email link, approves in their browser in 30 seconds, and the result flows back to your workflow. No app, no account, no install.

## What this example does

1. Creates a sign-off request: "Sign off on Final logo suite and brand guidelines PDF"
2. Settle emails the client a private vote link
3. The client opens the link in their browser and taps Approve or Reject
4. The script detects the result and prints the outcome with audit trail

## Run it

```bash
npm install
export SETTLE_API_KEY=stlk_your_key_here
export CLIENT_EMAIL=client@example.com
npx tsx run.ts
```

## Configure routing

In your Settle dashboard ([settle.ink/dashboard/settings](https://settle.ink/dashboard/settings)):

1. Go to Settings > Decision Routing
2. Add a rule: Tag match `client-sign-off` > Route to Email
3. The routing engine sends the email automatically when a decision matches the tag
