import { createHmac, timingSafeEqual } from "node:crypto";

// X-Settle-Signature: sha256=HMAC-SHA256(notify_secret, `${X-Settle-Timestamp}.${rawBody}`), hex.
// Verify the RAW body, before parsing, and reject old timestamps (replays).
export const MAX_SKEW_SECONDS = 300;

export function verifySettleSignature(args: { rawBody: string; signature: string | undefined; timestamp: string | undefined; secret: string; nowSeconds?: number }): boolean {
  const { rawBody, signature, timestamp, secret } = args;
  if (!signature || !timestamp || !/^\d+$/.test(timestamp)) return false;
  const now = args.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > MAX_SKEW_SECONDS) return false;
  const expected = Buffer.from(`sha256=${createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex")}`);
  const got = Buffer.from(signature);
  return expected.length === got.length && timingSafeEqual(expected, got);
}

export function signForTests(secret: string, timestamp: number, rawBody: string): string {
  return `sha256=${createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex")}`;
}
