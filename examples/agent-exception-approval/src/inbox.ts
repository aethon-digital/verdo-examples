import type { VerdoEvent } from "./types.js";

// Webhooks can arrive twice (retries) and out of order. Two rules:
//   1. A delivery id seen before is a duplicate: ignore it.
//   2. Per decision, a lifecycle_seq at or below the highest already processed is stale:
//      ignore it.
// An accepted event is only a prompt to re-check the decision; the claim decides.

export interface InboxStore {
  seenDelivery(id: string): Promise<boolean>;
  markDelivery(id: string): Promise<void>;
  lastSeq(decisionId: string): Promise<number>;
  setLastSeq(decisionId: string, seq: number): Promise<void>;
}

export function memoryInboxStore(): InboxStore {
  const deliveries = new Set<string>();
  const seqs = new Map<string, number>();
  return {
    seenDelivery: async (id) => deliveries.has(id),
    markDelivery: async (id) => void deliveries.add(id),
    lastSeq: async (d) => seqs.get(d) ?? 0,
    setLastSeq: async (d, s) => void seqs.set(d, s),
  };
}

export type InboxVerdict = "accepted" | "duplicate_delivery" | "stale";

export async function acceptEvent(store: InboxStore, deliveryId: string, event: VerdoEvent): Promise<InboxVerdict> {
  if (await store.seenDelivery(deliveryId)) return "duplicate_delivery";
  await store.markDelivery(deliveryId);
  if (event.lifecycle_seq <= (await store.lastSeq(event.decision_id))) return "stale";
  await store.setLastSeq(event.decision_id, event.lifecycle_seq);
  return "accepted";
}
