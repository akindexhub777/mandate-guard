// Deploys contracts/mandate_guard.py to GenLayer StudioNet and writes .env with the address.
// The deploying account becomes the contract's operator: only it can write to the contract.
import { readFileSync, writeFileSync } from "node:fs";
import { createClient, createAccount, generatePrivateKey } from "genlayer-js";
import { studionet } from "genlayer-js/chains";
import { TransactionStatus } from "genlayer-js/types";
import { feesForDeploy, ensureFunds, balanceOf } from "../lib/fees.mjs";

const key = process.env.GENLAYER_PRIVATE_KEY || generatePrivateKey();
const account = createAccount(key);
const client = createClient({ chain: studionet, account });
const code = readFileSync(new URL("../contracts/mandate_guard.py", import.meta.url), "utf8");
const show = (o) => JSON.stringify(o, (k, v) => (typeof v === "bigint" ? v.toString() : v), 2);

const fees = await feesForDeploy(client);
console.log("deployer:", account.address);
console.log("fee deposit for this deployment:", fees?.feeValue?.toString(), "| balance before:", (await balanceOf(client, account.address).catch(() => "unknown")).toString());
await ensureFunds(client, account.address, fees?.feeValue);
console.log("balance after funding step:", (await balanceOf(client, account.address).catch(() => "unknown")).toString());

const hash = await client.deployContract({ code, args: [], leaderOnly: false, ...(fees ? { fees } : {}) });
console.log("deploy tx:", hash);
const receipt = await client.waitForTransactionReceipt({ hash, status: TransactionStatus.ACCEPTED, retries: 60 });

// Receipt shapes differ between genlayer-js versions, so collect every address-like value and probe each one.
const seen = new Set();
const walk = (v) => {
  if (typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v)) seen.add(v);
  else if (v && typeof v === "object") for (const x of Object.values(v)) walk(x);
};
walk(receipt);
const skip = new Set([account.address.toLowerCase(), String(client.chain.consensusMainContract?.address || "").toLowerCase()]);
const candidates = [receipt?.data?.contract_address, receipt?.txDataDecoded?.contractAddress, receipt?.to_address, receipt?.recipient, ...seen]
  .filter((a) => a && !skip.has(String(a).toLowerCase()))
  .slice(0, 14);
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
