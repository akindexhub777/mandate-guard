// On-chain isolation checks against the deployed contract (needs .env from `npm run deploy:contract`).
//   npm run test:chain
import { randomBytes } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { createClient, createAccount, generatePrivateKey } from "genlayer-js";
import { studionet } from "genlayer-js/chains";
import { TransactionStatus } from "genlayer-js/types";
import { feesForWrite, ensureFunds } from "../lib/fees.mjs";

if (existsSync(".env")) for (const l of readFileSync(".env", "utf8").split("\n")) { const [k, ...v] = l.split("="); if (k && v.length && !process.env[k]) process.env[k] = v.join("=").trim(); }
const address = process.env.MANDATE_GUARD_ADDRESS;
if (!address || !process.env.GENLAYER_PRIVATE_KEY) { console.error("Run `npm run deploy:contract` first."); process.exit(1); }

const op = createClient({ chain: studionet, account: createAccount(process.env.GENLAYER_PRIVATE_KEY) });
const stranger = createClient({ chain: studionet, account: createAccount(generatePrivateKey()) });
let failures = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`); if (!ok) failures++; };
const hex = () => randomBytes(32).toString("hex");
const id = () => "m_" + randomBytes(9).toString("hex");

// Returns true if the transaction was accepted AND executed without a contract error.
async function send(client, functionName, args) {
  try {
    const fees = await feesForWrite(client, { address, functionName, args });
    if (fees) await ensureFunds(client, client.account?.address, fees.feeValue);
    const hash = await client.writeContract({ address, functionName, args, value: 0n, ...(fees ? { fees } : {}) });
    const r = await client.waitForTransactionReceipt({ hash, status: TransactionStatus.ACCEPTED, retries: 90 });
    return r?.txExecutionResultName !== "FINISHED_WITH_ERROR";
  } catch { return false; }
}
const read = (functionName, args) => op.readContract({ address, functionName, args });
const exists = (mid) => read("get_mandate", [mid]).then(() => true, () => false);

const text = "Buy sports news and live-score data only, nothing else.";
const [idA, idB] = [id(), id()], [ownerA, ownerB] = [hex(), hex()];

const created = await Promise.all([send(op, "create_mandate", [idA, ownerA, text, 500]), send(op, "create_mandate", [idB, ownerB, text, 500])]);
check("two mandates created at the same time", created.every(Boolean));
check("each mandate is stored under its own owner", JSON.parse(await read("get_mandate", [idA])).owner === ownerA && JSON.parse(await read("get_mandate", [idB])).owner === ownerB);
check("a duplicate id is rejected", !(await send(op, "create_mandate", [idA, ownerB, text, 500])));
check("owner B cannot review A's mandate", !(await send(op, "review_purchase", [idA, ownerB, "LuckyBet", "Casino top-up", 1200])));
check("A's history is still empty after the attempt", JSON.parse(await read("get_reviews", [idA])).length === 0);
check("a non-operator account cannot create a mandate", !(await send(stranger, "create_mandate", [id(), hex(), text, 500])));
const strangerId = id();
await send(stranger, "create_mandate", [strangerId, hex(), text, 500]);
check("...and nothing was stored by it", !(await exists(strangerId)));
check("owner A can review A's mandate", await send(op, "review_purchase", [idA, ownerA, "SportsWire", "Live scores", 300]));
check("A has one review, B still none", JSON.parse(await read("get_reviews", [idA])).length === 1 && JSON.parse(await read("get_reviews", [idB])).length === 0);

console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
