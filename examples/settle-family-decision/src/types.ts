// The parts of Settle's guest poll API this example uses (POST /api/v1/polls/guest,
// GET /api/v1/polls/{short_code}/status, and the poll.closed callback).

export interface Counts {
  label: string;
  yes: number;
  no: number;
  maybe: number;
}

/** GET /status, and the `data` of a poll.closed callback: the same body. */
export interface PollStatus {
  short_code: string;
  poll_url: string;
  question: string;
  status: "open" | "settled" | "expired" | string;
  expires_at: string;
  total_voters: number;
  winner: Counts | null;
  outcome_message: string | null;
  options: Counts[];
  /** Always a preference: a family's vote never authorizes spending. */
  authorization: { level: "preference"; valid: false; reason: "group_preference_only" };
}

export interface CreatedPoll {
  short_code: string;
  poll_url: string;
  status_url: string;
  guest_token: string;
  expires_at: string;
  share_message: string;
  created: boolean;
  replayed?: boolean;
  /** Returned once, on the first create. */
  creator_secret?: string;
  notify_url?: string;
  notify_secret?: string;
}

export interface PollClosedEvent {
  event: "poll.closed";
  event_version: number;
  lifecycle_seq: number;
  short_code: string;
  idempotency_key: string;
  timestamp: string;
  data: PollStatus;
}
