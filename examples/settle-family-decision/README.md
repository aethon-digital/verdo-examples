# Settle family decision

A family assistant asks the family where to eat, hears back when the vote closes, and
**asks its user before booking anything**.

1. **Ask.** The agent creates a Settle guest poll (no account, no key) and gives its user a
   ready-to-paste message for the family chat. The family votes in the browser, with no app.
   - The first poll returns a `guest_token`; the agent keeps it. Every later poll sends it with an
     `idempotency_key`, so a retry returns the same poll instead of a second one.
   - With a `notify_url`, Settle returns a `notify_secret` (once) and calls back when the poll closes.
2. **Hear back.** Settle POSTs one signed `poll.closed`. The agent verifies `X-Settle-Signature`
   (HMAC-SHA256 of `timestamp.body` with the poll's `notify_secret`), ignores a repeated
   `X-Settle-Delivery`, and re-reads the result (`GET /api/v1/polls/{code}/status`, the same as
   `check_results`). A callback is a notification; the result is the truth.
3. **Catch what was missed.** If no callback arrives (or there is no `notify_url`), checking the
   open polls finds the closed one. Each poll is acted on once.
4. **Ask before acting.** Every Settle result says `authorization.level: "preference"`: a family
   vote never authorizes spending. The agent tells its user what the family picked and books only
   if the user says yes.

## Run it offline

```bash
npm install
npm run demo     # a local stand-in for Settle
npm test         # the rules above, as tests
```

## Run it against Settle

```bash
npm start                                    # checks the poll every minute
NOTIFY_URL=https://your-host.example/settle PORT=8788 npm start   # with a callback
```

The callback URL must be https on port 443 and resolve to a public address; Settle checks it
when the poll is created and again before it calls. Replace `book` in `run.ts` with your
booking integration: it runs only after your user says yes.

## Files

| File | What it does |
|---|---|
| `src/settle.ts` | Create a guest poll (token, idempotency key, notify_url) and read its status |
| `src/signature.ts` | Verifies `X-Settle-Signature` and rejects old timestamps |
| `src/family-agent.ts` | Ask, hear back, re-read, ask the user, book once |
| `src/server.ts` | Receives the callback (raw body) |
| `mock/settle-mock.ts` | A local stand-in for Settle's guest poll API |
