import crypto from "node:crypto";

export function verifySecret(req) {
  const expected = process.env.VOICE_BACKEND_SECRET || "";
  if (!expected) return false;

  const supplied =
    req.headers["x-vapi-secret"] ||
    req.headers["x-voice-backend-secret"] ||
    (req.headers.authorization || "").replace(/^Bearer\s+/i, "");

  if (typeof supplied !== "string" || !supplied) return false;

  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);

  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
