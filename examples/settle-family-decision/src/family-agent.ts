import type { SettleClient } from "./settle.js";
import type { PollStatus, PollClosedEvent } from "./types.js";
import { verifySettleSignature } from "./signature.js";

// A family assistant. It asks the family to vote on Settle and hears back when the vote
// closes. Then it tells its user what the family chose and ASKS before booking anything.
//
// The rules it shows:
//   - A family vote is a preference. Settle says so on every result (authorization.level
//     "preference", valid false). The agent never books, buys or pays on a vote alone: only
//     after its own user says yes.
//   - A callback is a notification. The agent verifies its signature, ignores a repeated
//     delivery, then re-reads the result (check_results) and acts on that.
//   - A lost callback is caught by checking open polls (the same status call).
//   - A retried create (with the same idempotency_key) returns the same poll, not a second one.

export interface UserChannel {
  tell(message: string): Promise<void>;
  /** The user's own yes or no. */
  ask(question: string): Promise<boolean>;
}
export type Booker = (choice: string) => Promise<{ reference: string }>;

export interface AgentStore {
  guestToken: string | null;
  /** Polls this agent started, by short code: the callback secret and whether it is handled. */
  polls: Map<string, { notifySecret: string | null; handled: boolean; busy?: boolean }>;
  deliveries: Set<string>;
}
export const memoryStore = (): AgentStore => ({ guestToken: null, polls: new Map(), deliveries: new Set() });

export type Outcome = "booked" | "declined" | "no_decision" | "already_handled" | "still_open";

export class FamilyAgent {
  constructor(
    private readonly deps: { settle: SettleClient; user: UserChannel; book: Booker; store: AgentStore; notifyUrl?: string | null },
  ) {}

  /**
   * Ask the family. `requestRef` names this request (e.g. "dinner-2026-12-05"): retries with the
   * same ref return the same poll. The first poll ever has no guest_token yet, so it can't use
   * an idempotency key; every later one does.
   */
  async ask(question: string, options: string[], requestRef: string, deadlineMinutes = 120): Promise<string> {
    const { settle, user, store } = this.deps;
    const poll = await settle.createPoll({
      question,
      options,
      deadlineMinutes,
      guestToken: store.guestToken,
      idempotencyKey: store.guestToken ? `family:${requestRef}` : null,
      notifyUrl: this.deps.notifyUrl ?? null,
    });
    store.guestToken = poll.guest_token;
    const known = store.polls.get(poll.short_code);
    // The secret comes back once, on the first create; a replay keeps the one already saved.
    store.polls.set(poll.short_code, { notifySecret: poll.notify_secret ?? known?.notifySecret ?? null, handled: known?.handled ?? false });
    await user.tell(poll.replayed ? `That poll already exists:\n${poll.share_message}` : `Paste this in the family chat:\n${poll.share_message}`);
    return poll.short_code;
  }

  /** A Settle callback. Returns the HTTP status to answer with. */
  async onWebhook(rawBody: string, headers: Record<string, string | undefined>): Promise<number> {
    const deliveryId = headers["x-settle-delivery"];
    if (!deliveryId) return 400;
    let shortCode: string;
    try {
      shortCode = String((JSON.parse(rawBody) as PollClosedEvent).short_code);
    } catch {
      return 400;
    }
    // The short code only picks which secret to check with; nothing is trusted before that.
    const secret = this.deps.store.polls.get(shortCode)?.notifySecret;
    if (!secret || !verifySettleSignature({ rawBody, signature: headers["x-settle-signature"], timestamp: headers["x-settle-timestamp"], secret })) return 401;
    if (this.deps.store.deliveries.has(deliveryId)) return 200; // a retry of one already handled
    this.deps.store.deliveries.add(deliveryId);
    // A notification: re-read the result now, and act on that.
    void this.settle(shortCode);
    return 200;
  }

  /** Catch what a lost callback would have said: check every poll not yet handled. */
  async checkOpenPolls(): Promise<Record<string, Outcome>> {
    const out: Record<string, Outcome> = {};
    for (const [code, p] of this.deps.store.polls) if (!p.handled) out[code] = await this.settle(code);
    return out;
  }

  /** Read the result (check_results) and, once it is closed, act on it exactly once. */
  async settle(shortCode: string): Promise<Outcome> {
    const rec = this.deps.store.polls.get(shortCode);
    // Taken before the first await, so a callback and a check at the same moment can't both
    // reach the user.
    if (!rec || rec.handled || rec.busy) return "already_handled";
    rec.busy = true;
    try {
      const status = await this.deps.settle.status(shortCode);
      if (status.status === "open") return "still_open";
      rec.handled = true;
      return await this.onResult(status);
    } finally {
      rec.busy = false;
    }
  }

  private async onResult(s: PollStatus): Promise<Outcome> {
    const { user, book } = this.deps;
    if (!s.winner) {
      await user.tell(`${s.question}: ${s.outcome_message ?? "No decision"}.`);
      return "no_decision";
    }
    // Whatever the result says, a family vote is a preference: ask the user before acting.
    await user.tell(`The family picked ${s.winner.label} (${s.winner.yes} yes from ${s.total_voters} ${s.total_voters === 1 ? "voter" : "voters"}). That's their preference, not a booking.`);
    if (!(await user.ask(`Do you want me to book ${s.winner.label}?`))) {
      await user.tell("OK, I won't book anything.");
      return "declined";
    }
    const r = await book(s.winner.label);
    await user.tell(`Booked ${s.winner.label} (${r.reference}).`);
    return "booked";
  }
}
