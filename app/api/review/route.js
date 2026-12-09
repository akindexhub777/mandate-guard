import { NextResponse } from "next/server";
import { getClient, liveConfig, write, assertOperator } from "../../../lib/genlayer";
import { ownerFromToken, assertOwner, HttpError } from "../../../lib/owner";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

// POST { mandateId, merchant, item, amountUsd } with header x-owner-token -> { mode, decision, reviews, tx }
export async function POST(req) {
  const { mandateId, merchant, item, amountUsd } = await req.json();
  if (!merchant || !item || !(amountUsd >= 0)) {
    return NextResponse.json({ error: "invalid_input" }, { status: 400 });
  }
  const cfg = liveConfig();
  if (!cfg) return NextResponse.json({ error: "live_mode_not_configured" }, { status: 400 });

  const owner = ownerFromToken(req.headers.get("x-owner-token"), process.env.OWNER_SECRET || cfg.key);
  if (!owner) return NextResponse.json({ error: "missing_owner_token" }, { status: 401 });

  try {
    const { client, account } = getClient(cfg.key);
    await assertOperator(client, cfg.address, account);
    // Attribution is checked BEFORE the shared signer submits a review.
    await assertOwner(client.readContract.bind(client), cfg.address, mandateId, owner);
    const tx = await write(client, cfg.address, "review_purchase", [
      mandateId, owner, String(merchant).slice(0, 200), String(item).slice(0, 600), Math.round(amountUsd * 100),
    ]);
    const decision = await client.readContract({ address: cfg.address, functionName: "get_decision", args: [mandateId] });
    const reviews = JSON.parse(await client.readContract({ address: cfg.address, functionName: "get_reviews", args: [mandateId] }));
    return NextResponse.json({ mode: "live", decision, reviews, tx });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 502;
    return NextResponse.json({ error: String(e?.message || e) }, { status });
  }
}
