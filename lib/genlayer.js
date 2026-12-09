import { createClient, createAccount } from "genlayer-js";
import { studionet } from "genlayer-js/chains";
import { decide, sampleVerdict } from "./policy";
import { sendWrite } from "./tx.mjs";

const FAKE = process.env.MANDATE_GUARD_FAKE_CHAIN === "1";

export function liveConfig() {
  const address = process.env.MANDATE_GUARD_ADDRESS || (FAKE ? "0xFAKE000000000000000000000000000000000000" : undefined);
  const key = process.env.GENLAYER_PRIVATE_KEY || (FAKE ? "fake-key-used-only-by-offline-api-tests" : undefined);
  return address && key ? { address, key } : null;
}

export function getClient(key) {
  if (FAKE) return { account: { address: "0xFAKEOPERATOR" }, client: fakeClient() };
  const account = createAccount(key);
  return { account, client: createClient({ chain: studionet, account }) };
}

// Sends a transaction (fees, nonce queue and rejection check included) and returns its hash.
export async function write(client, address, functionName, args) {
  return (await sendWrite(client, { address, functionName, args })).hash;
}

// The contract only accepts writes from the account that deployed it. Fail with a clear message if the
// server key is a different account (a common setup mistake) instead of a confusing "execution failed".
const operatorChecked = new Map();
export async function assertOperator(client, address, account) {
  const id = `${address}:${account.address}`;
  if (operatorChecked.get(id)) return;
  const operator = await client.readContract({ address, functionName: "get_operator", args: [] });
  if (String(operator).toLowerCase() !== String(account.address).toLowerCase()) {
    throw new Error(
      `GENLAYER_PRIVATE_KEY is not the account that deployed this contract (server signer ${account.address}, contract operator ${operator}). Use the key written to .env by "npm run deploy:contract".`
    );
  }
  operatorChecked.set(id, true);
}

// ---------------------------------------------------------------------------------------------
// Offline mode for API tests ONLY (MANDATE_GUARD_FAKE_CHAIN=1). It mimics the contract's rules in
// memory (operator-only writes are implied: there is one signer) so the HTTP layer can be tested
// without a network. It never runs unless that variable is set.
// ---------------------------------------------------------------------------------------------
function fakeClient() {
  const st = (globalThis.__mgFake ??= { mandates: new Map(), reviews: new Map(), decisions: new Map(), results: new Map(), n: 0, nonce: 0 });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  return {
    async writeContract({ functionName, args }) {
      // Emulate the real network: the nonce is read first; if another transaction from the same signer lands
      // before this one is submitted, the node answers NonceTooLow.
      const nonce = st.nonce;
      await sleep(Math.random() * 30); // let concurrent calls interleave
      if (nonce !== st.nonce) throw new Error(`NonceTooLow(expected=${st.nonce},actual=${nonce})`);
      st.nonce = nonce + 1;
      const hash = "0x" + (++st.n).toString(16).padStart(64, "0");
      let ok = true;
      if (functionName === "create_mandate") {
        const [id, owner, text, cap] = args;
        if (st.mandates.has(id)) ok = false;
        else { st.mandates.set(id, JSON.stringify({ owner, text, max_usd_cents: cap })); st.reviews.set(id, "[]"); st.decisions.set(id, "continue"); }
      } else if (functionName === "review_purchase") {
        const [id, owner, merchant, item, cents] = args;
        const m = st.mandates.get(id) && JSON.parse(st.mandates.get(id));
        if (!m || m.owner !== owner || st.decisions.get(id) === "revoke") ok = false;
        else {
          const h = JSON.parse(st.reviews.get(id));
          h.push({ merchant, item, amount_usd_cents: cents, verdict: sampleVerdict(merchant, item), over_cap: cents > m.max_usd_cents });
          st.reviews.set(id, JSON.stringify(h)); st.decisions.set(id, decide(h));
        }
      } else ok = false;
      st.results.set(hash, ok ? "FINISHED_WITH_RETURN" : "FINISHED_WITH_ERROR");
      return hash;
    },
    async waitForTransactionReceipt({ hash }) { return { txExecutionResultName: st.results.get(hash) }; },
    async readContract({ functionName, args }) {
      const [id] = args;
      if (functionName === "get_operator") return "0xFAKEOPERATOR";
      const map = { get_mandate: st.mandates, get_reviews: st.reviews, get_decision: st.decisions }[functionName];
      if (!map || !map.has(id)) throw new Error("unknown_mandate");
      return map.get(id);
    },
  };
}
