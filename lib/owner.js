import { createHmac, randomBytes } from "node:crypto";

// The server signs every transaction with ONE shared key, so the chain cannot tell users apart.
// Each caller therefore holds a secret token; the server derives a stable, unguessable owner id
// from it (HMAC keyed with a server-only secret) and the contract binds every mandate to it.
export function ownerFromToken(token, secret) {
  if (typeof token !== "string" || token.length < 16 || token.length > 256) return null;
  return createHmac("sha256", secret).update("mandate-guard:owner:v1:" + token).digest("hex");
}

export const newMandateId = () => "m_" + randomBytes(9).toString("hex"); // unique, caller-chosen
export const newOwnerToken = () => randomBytes(24).toString("hex");
export const isMandateId = (s) => typeof s === "string" && /^[a-z0-9_]{8,64}$/.test(s);

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// Attribution check done BEFORE the shared signer submits anything for a mandate.
export async function assertOwner(readContract, address, mandateId, owner) {
  if (!isMandateId(mandateId)) throw new HttpError(400, "invalid_mandate_id");
  let stored;
  try {
    stored = JSON.parse(await readContract({ address, functionName: "get_mandate", args: [mandateId] }));
  } catch {
    throw new HttpError(404, "unknown_mandate");
  }
  if (stored.owner !== owner) throw new HttpError(403, "not_owner");
  return stored;
}
