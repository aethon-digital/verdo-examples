import { createHmac, timingSafeEqual } from "node:crypto";

// X-Verdo-Signature: sha256=HMAC-SHA256(secret, `${X-Verdo-Timestamp}.${rawBody}`), hex.
// Verify against the RAW body, before parsing. Reject old timestamps (replays).

export const MAX_SKEW_SECONDS = 300;

export function verifyVerdoSignature(args: {
  rawBody: string;
  signature: string | undefined;
  timestamp: string | undefined;
  secret: string;
  nowSeconds?: number;
}): boolean {
  const { rawBody, signature, timestamp, secret } = args;
  if (!signature || !timestamp || !/^\d+$/.test(timestamp)) return false;
  const now = args.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > MAX_SKEW_SECONDS) return false;
  const expected = `sha256=${createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex")}`;
  const a = Buffer.from(expected);
  const b = Buffer.from(signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function signForTests(secret: string, timestamp: number, rawBody: string): string {
  return `sha256=${createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex")}`;
}
