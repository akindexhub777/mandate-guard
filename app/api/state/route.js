import { NextResponse } from "next/server";
import { getClient, liveConfig } from "../../../lib/genlayer";

export const dynamic = "force-dynamic";

// GET -> whether live mode is configured and whether the server key is the contract operator.
// Only public addresses are returned, never the key.
export async function GET() {
  const cfg = liveConfig();
  if (!cfg) return NextResponse.json({ live: false, contract: null });
  let signer = null, operator = null, operatorOk = null;
  try {
    const { client, account } = getClient(cfg.key);
    signer = account.address;
    operator = await client.readContract({ address: cfg.address, functionName: "get_operator", args: [] });
    operatorOk = String(operator).toLowerCase() === String(signer).toLowerCase();
  } catch { /* leave null: the page will just not show a warning */ }
  return NextResponse.json({ live: true, contract: cfg.address, signer, operator, operatorOk });
}
