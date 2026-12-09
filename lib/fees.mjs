// GenLayer Studio now enforces a fee policy (genlayer-js >= 2): every transaction must carry fees.
// Shared by the Next.js server (lib/genlayer.js) and the command-line scripts.

const toFees = (est) => {
  const fees = { distribution: est.distribution, feeValue: est.feeValue };
  if (est.messageAllocations) fees.messageAllocations = est.messageAllocations;
  return fees;
};

// Fees for a contract call. Studio simulates the call to recommend a budget.
export async function feesForWrite(client, { address, functionName, args }) {
  if (typeof client.estimateTransactionFeesForWrite !== "function") return undefined; // offline test client
  return toFees(await client.estimateTransactionFeesForWrite({ address, functionName, args }));
}

// Fees for a contract deployment (default budget from the chain's fee policy).
export async function feesForDeploy(client) {
  if (typeof client.estimateTransactionFees !== "function") return undefined;
  return toFees(await client.estimateTransactionFees());
}

export async function balanceOf(client, address) {
  return BigInt(await client.request({ method: "eth_getBalance", params: [address, "latest"] }));
}

// Best effort: the fee deposit is taken from the sender's balance. On Studio a throwaway account can be
// topped up with sim_fundAccount; if that is refused we carry on and let the transaction report the problem.
export async function ensureFunds(client, address, needed) {
  if (!client.chain?.isStudio || !address || !needed || needed <= 0n) return;
  try {
    if ((await balanceOf(client, address)) >= needed * 3n) return;
  } catch {
    return;
  }
  const amount = needed * 100n;
  for (const param of [Number(amount), "0x" + amount.toString(16)]) {
    try {
      await client.request({ method: "sim_fundAccount", params: [address, param] });
      return;
    } catch (e) {
      console.warn("sim_fundAccount refused:", String(e?.message || e).slice(0, 160));
    }
  }
}
