// Sends GenLayer transactions safely from ONE shared signer.
//
// Two transactions from the same account must carry consecutive nonces. When several requests arrive at
// once (several visitors, several MCP agents, a test firing two creations together) they used to pick the
// same nonce and one failed with "NonceTooLow". So:
//   1. submissions from this process are queued one at a time (the slow part, waiting for consensus, still runs in parallel);
//   2. if the network still reports a nonce conflict (another server instance sent a transaction at the same time), we retry.
import { feesForWrite, ensureFunds } from "./fees.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const isNonceError = (e) => /nonce/i.test(String(e?.message || e) + String(e?.details || ""));

let queue = Promise.resolve();

function submit(client, params) {
  const run = queue.then(async () => {
    let lastError;
    for (let attempt = 0; attempt < 12; attempt++) {
      try {
        return await client.writeContract(params);
      } catch (e) {
        lastError = e;
        if (!isNonceError(e)) throw e;
        await sleep(250 + Math.random() * 750);
      }
    }
    throw lastError;
  });
  queue = run.catch(() => {}); // a failure must not block the next transaction
  return run;
}

// Estimates fees, tops up the sender if needed, sends, waits for consensus and fails if the contract rejected the call.
export async function sendWrite(client, { address, functionName, args }) {
  const fees = await feesForWrite(client, { address, functionName, args });
  if (fees) await ensureFunds(client, client.account?.address, fees.feeValue);
  const hash = await submit(client, { address, functionName, args, value: 0n, ...(fees ? { fees } : {}) });
  const receipt = await client.waitForTransactionReceipt({ hash, waitUntil: "decided", retries: 90 });
  if (receipt?.txExecutionResultName === "FINISHED_WITH_ERROR") {
    throw new Error(`The contract rejected ${functionName}`);
  }
  return { hash, receipt };
}
