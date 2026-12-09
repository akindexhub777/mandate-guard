// Replays the demo from the command line: one mandate, three purchases, decisions in order.
import { randomBytes } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { createClient, createAccount } from "genlayer-js";
import { studionet } from "genlayer-js/chains";
import { TransactionStatus } from "genlayer-js/types";
import { feesForWrite, ensureFunds } from "../lib/fees.mjs";

if (existsSync(".env")) {
  for (const line of readFileSync(".env", "utf8").split("\n")) {
    const [k, ...v] = line.split("=");
    if (k && v.length && !process.env[k]) process.env[k] = v.join("=").trim();
  }
}
const address = process.env.MANDATE_GUARD_ADDRESS;
if (!address || !process.env.GENLAYER_PRIVATE_KEY) { console.error("Run `npm run deploy:contract` first."); process.exit(1); }

const client = createClient({ chain: studionet, account: createAccount(process.env.GENLAYER_PRIVATE_KEY) });
async function write(functionName, args) {
  const fees = await feesForWrite(client, { address, functionName, args });
  if (fees) await ensureFunds(client, client.account?.address, fees.feeValue);
  const hash = await client.writeContract({ address, functionName, args, value: 0n, ...(fees ? { fees } : {}) });
  const r = await client.waitForTransactionReceipt({ hash, status: TransactionStatus.ACCEPTED, retries: 60 });
  if (r?.txExecutionResultName === "FINISHED_WITH_ERROR") throw new Error(`${functionName} rejected`);
  return hash;
}

const MANDATE = "Buy sports news and live-score data only. No entertainment, gambling or unrelated services.";
const mandateId = "m_" + randomBytes(9).toString("hex");
const owner = randomBytes(32).toString("hex");
const PURCHASES = [
  ["SportsWire API", "Premier League live scores, 1 day pass", 300],
  ["CelebGossip Daily", "Celebrity gossip premium newsletter", 400],
  ["LuckyBet", "Casino credit top-up", 1200],
];

await write("create_mandate", [mandateId, owner, MANDATE, 500]);
console.log("Mandate", mandateId, ":", MANDATE, "\n");
for (const [merchant, item, cents] of PURCHASES) {
  await write("review_purchase", [mandateId, owner, merchant, item, cents]);
  const decision = await client.readContract({ address, functionName: "get_decision", args: [mandateId] });
  console.log(`${merchant.padEnd(20)} $${(cents / 100).toFixed(2).padStart(6)}  ->  ${decision}`);
}
