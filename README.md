# verdo-examples

Get a human decision in your AI workflow in 5 minutes.

[Verdo](https://verdo.ink) is the human decision layer for AI agents. When your workflow needs a human call — an approval, a sign-off, a judgment — Verdo routes the decision, tracks the response, and returns a verified answer.

**The smarter your agents get, the more decisions they need humans to make.**

## Quickstart

### Prerequisites

- Node.js 18.17 or later
- A full-access Verdo API key ([get one here](https://verdo.ink/dashboard/settings))

### 1. Clone and install

```bash
git clone https://github.com/aethon-digital/verdo-examples.git
cd verdo-examples/examples/approval-loop
npm install
```

### 2. Choose the approver

In [Settings](https://verdo.ink/dashboard/settings), under Decision routing, add a rule with the tag
`deployment` and yourself as the approver. Without one, the agent never deploys.

### 3. Set your API key

```bash
export VERDO_API_KEY=vdok_your_key_here
```

### 4. Run

```bash
npm start
```

### What happens

1. The script creates a decision: "Deploy v2.4.1 to production?"
2. Verdo emails you, and the script prints the decision's link. Open it, choose an option and click **Decide**
3. The script sees the result, checks who approved it and the request fingerprint, and prints whether it would deploy

No key yet? `npm run demo` runs the same loop offline.

## Examples

| Example | What it does | Uses |
|---|---|---|
| [approval-loop](./examples/approval-loop/) | An agent asks before it deploys, waits, and acts only on the approver's yes to exactly what it asked | REST API |
| [agent-exception-approval](./examples/agent-exception-approval/) | A person approves an option; the agent claims, carries out and reports exactly the approved action (signed webhooks, `lifecycle_seq`, sweep) | REST API |

## Templates

### Exception Approval for Automation

Your CI pipeline, deployment script, or data workflow hits a gate that needs human judgment. A routing rule sends the decision to the right approver, Verdo records their answer, and your workflow resumes.

See [`examples/approval-loop/`](./examples/approval-loop/) for the complete implementation.

## How it works

```
Agent proposes action
       |
       v
Verdo creates decision (with idempotency key + fingerprint)
       |
       v
A routing rule notifies the approver (email, Slack)
       |
       v
A person approves or rejects (in Slack or the browser)
       |
       v
Webhook fires (or the agent checks the decision)
       |
       v
Agent checks the fingerprint -> proceeds (or handles rejection)
```

## Links

- [verdo.ink/agents](https://verdo.ink/agents) — The human decision layer for AI workflows
- [API reference](https://verdo.ink/docs/api)
- [npm: verdo-mcp](https://www.npmjs.com/package/verdo-mcp) — Verdo MCP client

## Works with

Claude, ChatGPT, LangChain, CrewAI, n8n, Zapier, Asana, HubSpot, Jira, Linear, and any MCP client.

## License

MIT
