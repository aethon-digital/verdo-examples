# Approval loop

An agent asks a person before it deploys, waits, and goes ahead only on a yes to exactly what
it asked.

## What it does

1. Creates a decision, "Deploy v2.4.1 to production?", tagged `exception` and `deployment`.
2. A person decides in Verdo.
3. The agent checks the decision every five seconds until it closes.
4. It deploys only if the approve option won **and** the request fingerprint still matches the
   one it got at creation. Anything else (declined, rejected, cancelled, expired, edited) stops
   it, with a non-zero exit code.

## Run it offline (no key)

```bash
npm install
npm run demo     # a local stand-in for Verdo
npm test         # the rules above, as tests
```

## Run it against Verdo

Create a **full-access** API key at
[verdo.ink/dashboard/settings](https://verdo.ink/dashboard/settings), then:

```bash
export VERDO_API_KEY=vdok_your_key_here
npm start
```

Open the link it prints, click "Open voter page" and vote. Then go back and click "Settle
decision". Settling before anyone votes closes it with no winner.

Each version is its own request. Running the script again for the same version returns the same
decision, even after it closed. For a new one, set `DEPLOY_VERSION=v2.4.2`.

## Who gets told

- **With a routing rule:** add one in Settings with the tag `deployment` and an approver. Verdo
  emails that person.
- **With a Slack channel:** set `SLACK_CHANNEL_ID` and Verdo posts the decision there. Verdo's
  Slack app must be able to post in that channel.
- **With neither:** nobody is notified. Send the approver the link yourself.

Before using this for real, add a routing rule with an approver. Without one, the majority vote
decides and anyone with the voter link can vote.

## Files

| File | What it does |
|---|---|
| `src/verdo.ts` | Creates a decision and reads it back |
| `src/loop.ts` | Waits, then checks the outcome and the fingerprint |
| `src/report.ts` | What each ending means, and the exit code |
| `mock/verdo-mock.ts` | A local stand-in for Verdo, for the demo and tests |

To carry out an approved action once and record what changed, with signed webhooks instead of
polling, see [agent-exception-approval](../agent-exception-approval/).
