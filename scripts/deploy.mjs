// Deploys contracts/mandate_guard.py to GenLayer StudioNet and writes .env with the address.
// The deploying account becomes the contract's operator: only it can write to the contract.
import { readFileSync, writeFileSync } from "node:fs";
import { createClient, createAccount, generatePrivateKey } from "genlayer-js";
import { studionet } from "genlayer-js/chains";
import { TransactionStatus } from "genlayer-js/types";

const key = process.env.GENLAYER_PRIVATE_KEY || generatePrivateKey();
const account = createAccount(key);
const client = createClient({ chain: studionet, account });
const code = readFileSync(new URL("../contracts/mandate_guard.py", import.meta.url), "utf8");
const show = (o) => JSON.stringify(o, (k, v) => (typeof v === "bigint" ? v.toString() : v), 2);

const hash = await client.deployContract({ code, args: [], leaderOnly: false });
console.log("deploy tx:", hash);
const receipt = await client.waitForTransactionReceipt({ hash, status: TransactionStatus.ACCEPTED, retries: 60 });

const candidates = [receipt?.data?.contract_address, receipt?.txDataDecoded?.contractAddress, receipt?.to_address, receipt?.recipient].filter(Boolean);
let found = null;
for (const address of [...new Set(candidates)]) {
  try {
    const operator = await client.readContract({ address, functionName: "get_operator", args: [] });
    console.log("operator on chain:", operator);
    found = address;
    break;
  } catch (e) {
    console.log("not an active contract:", address, "-", String(e?.message || e).slice(0, 120));
  }
}
if (!found) { console.error("No address answered. Receipt:\n" + show(receipt).slice(0, 3000)); process.exit(1); }

console.log("MandateGuard deployed at:", found);
console.log("Explorer: https://explorer-studio.genlayer.com/contracts/" + found);
writeFileSync(".env", `GENLAYER_PRIVATE_KEY=${key}\nMANDATE_GUARD_ADDRESS=${found}\n`);
console.log(".env written. Put BOTH values in your hosting environment variables.");
