// The parts of Verdo's API this example uses (https://verdo.ink/docs/api, "Agent execution").

export type AuthorizationReason =
  | "group_preference_only"
  | "meeting_record"
  | "no_recorded_approval"
  | "authority_not_held"
  | "fingerprint_changed"
  | "restricted_category"
  | "no_action_attached"
  | "decision_not_decided"
  | "decision_reversed"
  | "decision_superseded"
  | "decision_cancelled"
  | "approval_expired"
  | "already_executed"
  | "execution_in_progress"
  | "reconciliation_required";

export interface Authorization {
  level: "none" | "preference" | "recorded_outcome" | "approval";
  valid: boolean;
  valid_until: string | null;
  reason: AuthorizationReason | null;
  /** The approved action itself. Carry out this, not a local copy. */
  action: { id: string; option_id: string; proposal_version: number; version: string; category: string; action_type: string; summary: string; params: Record<string, unknown> } | null;
}

export interface OptionAction {
  category: string;
  summary: string;
  action_type: string;
  params: Record<string, unknown>;
}

export interface Decision {
  id: string;
  title: string;
  status: string;
  authorization?: Authorization;
  execution?: { status: string; execution_id: string; reporter_kind: string; external_ref: string | null } | null;
}

export interface Execution {
  id: string;
  status: "started" | "executed" | "failed" | "unknown";
  action_version: string;
  idempotency_key: string | null;
  external_ref: string | null;
  created_at?: string;
}

/** A signed outbox event (event_version 2). */
export interface VerdoEvent {
  event: string;
  event_version: number;
  decision_id: string;
  idempotency_key: string;
  timestamp: string;
  proposal_version: number;
  lifecycle_seq: number;
  data: Record<string, unknown>;
}
