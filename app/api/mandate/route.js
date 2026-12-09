import { NextResponse } from "next/server";
import { getClient, liveConfig, write, assertOperator } from "../../../lib/genlayer";
import { ownerFromToken, newMandateId } from "../../../lib/owner";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// POST { text, capUsd } with header x-owner-token -> { mode, mandateId, tx }
export async function POST(req) {
  const { text, capUsd } = await req.json();
  if (typeof text !== "string" || text.trim().length < 10 || !(capUsd > 0)) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const cfg = liveConfig();
  if (!cfg) return NextResponse.json({ mode: "sample", mandateId: "sample" });

  const owner = ownerFromToken(req.headers.get("x-owner-token"), process.env.OWNER_SECRET || cfg.key);
  if (!owner) return NextResponse.json({ error: "missing_owner_token" }, { status: 401 });

  try {
    const { client, account } = getClient(cfg.key);
    await assertOperator(client, cfg.address, account);
    // The id is chosen here and enforced unique by the contract: no global counter is involved.
    const mandateId = newMandateId();
    const tx = await write(client, cfg.address, "create_mandate", [mandateId, owner, text.trim().slice(0, 1000), Math.round(capUsd * 100)]);
    const stored = JSON.parse(await client.readContract({ address: cfg.address, functionName: "get_mandate", args: [mandateId] }));
    if (stored.owner !== owner) throw new Error("created mandate does not match the caller");
    return NextResponse.json({ mode: "live", mandateId, tx });
  } catch (e) {
    return NextResponse.json({ error: String(e?.message || e) }, { status: 502 });
  }
}
