# Agent exception approval

An agent proposes what to do about an exception, a person approves one option in Verdo, and
the agent carries out **exactly the approved action**, once, and reports what it changed.

A supplier slipped seven days. The agent proposes two options, and the first carries an action:
move the launch milestone in Asana. A routing rule on the tag `vendor-exception` sends the
decision to your ops lead, who approves in Slack or the dashboard. Then:

1. **Wake up.** Verdo sends a signed `decision.settled` webhook. The agent verifies the signature
   against the raw body, drops duplicate deliveries, and drops events whose `lifecycle_seq` is at
   or below one it has already processed (out of order or stale).
2. **Re-check.** It never acts on a webhook's payload. It reads the decision now
   (`GET /api/v1/decisions/{id}`): `authorization.valid` says whether a recorded approval of the
   current version covers the chosen option's action, and `authorization.action` carries that
   action itself.
3. **Claim.** `POST /api/v1/decisions/{id}/executions` with the action's `version` and an
   idempotency key made of the decision, the version and an attempt number. Verdo re-checks at
   that moment. The agent acts **only on a claim it created** (`created: true`): the same key
   from another worker returns the existing receipt, and that worker skips. After a `failed`
   attempt the next run moves to the next attempt number, so a failure can be retried. A claim
   left `started` longer than the action could take (a crashed run) is reported `unknown`.
4. **Act, then report.** It moves the Asana task, then reports `executed` with the task's link
   and its `modified_at`. The report is retried if Verdo is unreachable, and kept to send later
   if it still can't get through; a completed action is never reported `failed`. Only a refusal
   before sending, or an HTTP error from Asana, is `failed`. A timeout or a dropped connection
   after sending is `unknown`: nobody knows whether it happened, so Verdo blocks new claims
   until someone checks.
5. **Sweep.** Every minute it asks `GET /api/v1/decisions?awaiting_execution=true` and runs
   anything approved and not yet carried out, so a lost webhook never loses an approval.

Verdo records each step. It never carries out an action itself, and it never undoes one: if the
decision is later reversed, `decision.reversed` says `"external_effects": "unchanged"`. Undoing
the Asana change would be a new decision with its own approval.

## Run it offline (no keys)

```bash
npm install
npm run demo     # local stand-ins for Verdo and Asana
npm test         # the rules above, as tests
```

## Run it against Verdo

1. In Verdo, add a routing rule: tag `vendor-exception`, the approver your ops lead.
2. Create a **full-access** API key (draft-only keys cannot attach actions, claim or report).
3. Expose this process over https (port 443) and subscribe to `decision.settled`:
   `POST /api/v1/webhooks/subscribe { "url": "https://…", "event_type": "decision.settled" }`.
   Keep the `signing_secret` it returns; it is shown once.
4. Run:

```bash
export VERDO_API_KEY=vdok_...
export VERDO_WEBHOOK_SECRET=whsec_...
export ASANA_TOKEN=...
export ASANA_TASK_GID=...
npm start
```

The script proposes the decision and waits. Approve it in Verdo and watch the agent move the
task and report it; the decision page shows the receipt.

## Files

| File | What it does |
|---|---|
| `src/signature.ts` | Verifies `X-Verdo-Signature` (HMAC-SHA256 of `timestamp.body`) and rejects old timestamps |
| `src/inbox.ts` | Drops duplicate deliveries and stale `lifecycle_seq` |
| `src/executor.ts` | Re-check, claim (only act on a claim it created), act, report (executed with retries, failed only when it did not happen, otherwise unknown) |
| `src/sweep.ts` | Sends any report still owed, then the `awaiting_execution` safety net |
| `src/actions.ts` | Asana and Slack runners |
| `mock/` | Local stand-ins for Verdo and Asana, for the demo and tests |

API reference: https://verdo.ink/docs/api
