# Approval loop

An agent asks a person before it deploys, waits, and goes ahead only on a yes to exactly what
it asked.

## What it does

1. Creates a decision, "Deploy v2.4.1 to production?", tagged `exception` and `deployment`.
2. Your routing rule makes one person the approver. They make the call in Verdo.
3. The agent checks the decision every five seconds until it closes.
4. It deploys only if the approver chose the approve option, the request fingerprint still
   matches the one from creation, and the approval hasn't run out. Anything else (a vote with no
   approver, declined, rejected, cancelled, expired, edited) stops it, with a non-zero exit code.

## Run it offline (no key)

```bash
npm install
npm run demo     # a local stand-in for Verdo
npm test         # the rules above, as tests
```

## Run it against Verdo

In [Settings](https://verdo.ink/dashboard/settings):

1. Under **Decision routing**, add a rule with the tag `deployment` and choose the approver
   (yourself, to try it).
2. Under **Developer**, create a **full-access** API key.

Then:

```bash
export VERDO_API_KEY=vdok_your_key_here
npm start
```

Open the link it prints as the approver. Under "Make the call", choose an option and click
**Decide**.

**Without a rule, it never deploys.** The decision then goes to a vote, and anyone with the voter
link can vote. Verdo reports that as a preference, not an approval (`authorization.level`), so
the agent stops.

Each version is its own request. Running the script again for the same version returns the same
decision, even after it closed. For a new one, set `DEPLOY_VERSION=v2.4.2`.

## Who gets told

- **The approver:** Verdo emails them when the rule assigns the decision.
- **A Slack channel (optional):** set `SLACK_CHANNEL_ID` and Verdo posts the decision there. Verdo's
  Slack app must be able to post in that channel.

## Files

| File | What it does |
|---|---|
| `src/verdo.ts` | Creates a decision and reads it back |
| `src/loop.ts` | Waits, then checks the outcome, the fingerprint and who approved it |
| `src/report.ts` | What each ending means, and the exit code |
| `mock/verdo-mock.ts` | A local stand-in for Verdo, for the demo and tests |

To carry out an approved action once and record what changed, with signed webhooks instead of
polling, see [agent-exception-approval](../agent-exception-approval/).
