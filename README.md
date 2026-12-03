# verdo-examples

Get a human decision in your AI workflow in 5 minutes.

[Verdo](https://verdo.ink) is the human decision layer for AI agents. When your workflow needs a human call — an approval, a sign-off, a judgment — Verdo routes the decision, tracks the response, and returns a verified answer.

**The smarter your agents get, the more decisions they need humans to make.**

## Quickstart

### Prerequisites

- Node.js 18+
- A Verdo API key ([get one here](https://verdo.ink/dashboard/settings))

### 1. Clone and install

```bash
git clone https://github.com/aethon-digital/verdo-examples.git
cd verdo-examples/examples/approval-loop
npm install
```

### 2. Set your API key

```bash
export VERDO_API_KEY=vdok_your_key_here
```

### 3. Run

```bash
npx tsx run.ts
```

### What happens

1. The script creates a decision: "Deploy v2.4.1 to production?"
2. Verdo routes it to you in Slack (or email, based on your routing rules)
3. You approve or reject
4. The script detects the result, verifies the request fingerprint, and prints the outcome

Total time: under 60 seconds.

## Examples

| Example | What it does | Package |
|---|---|---|
| [approval-loop](./examples/approval-loop/) | Agent requests exception approval, waits for human decision, verifies fingerprint, proceeds | `verdo-mcp` |
| [client-sign-off](./examples/client-sign-off/) | Agent requests external stakeholder sign-off via email link, polls for result | `settle-mcp` |
| [settle-family-decision](./examples/settle-family-decision/) | A family votes on Settle; the agent hears back (signed callback, or by checking) and asks its user before booking | Settle guest API |
| [agent-exception-approval](./examples/agent-exception-approval/) | A person approves an option; the agent claims, carries out and reports exactly the approved action (signed webhooks, `lifecycle_seq`, sweep) | REST API |

## Templates

### Exception Approval for Automation

Your CI pipeline, deployment script, or data workflow hits a gate that needs human judgment. Verdo routes the decision to the authorized approver, records their answer, and your workflow resumes.

See [`examples/approval-loop/`](./examples/approval-loop/) for the complete implementation.

### Client Sign-Off for Agencies

Your project management tool generates a deliverable. Settle sends the client a private link. They approve or reject in their browser. No account, no install. The result flows back to your workflow.

See [`examples/client-sign-off/`](./examples/client-sign-off/) for the complete implementation.

## How it works

```
Agent proposes action
       |
       v
Verdo creates decision (with idempotency key + fingerprint)
       |
       v
Routing engine sends to the right human (Slack, email, Teams)
       |
       v
Human approves / rejects (in Slack, browser, or email link)
       |
       v
Webhook fires (or agent polls check_decision)
       |
       v
Agent verifies fingerprint matches -> proceeds (or handles rejection)
```

## Links

- [verdo.ink/agents](https://verdo.ink/agents) — The human decision layer for AI workflows
- [settle.ink/agents](https://settle.ink/agents) — External approvals without the email chase
- [npm: verdo-mcp](https://www.npmjs.com/package/verdo-mcp) — Verdo MCP client
- [npm: settle-mcp](https://www.npmjs.com/package/settle-mcp) — Settle MCP client

## Works with

Claude, ChatGPT, LangChain, CrewAI, n8n, Zapier, Asana, HubSpot, Jira, Linear, and any MCP client.

## License

MIT
