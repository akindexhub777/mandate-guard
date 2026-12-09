# Mandate Guard

**GenLayer × MetaMask × Internet Court**: an AI agent spends under a MetaMask (ERC-7710) delegation.
GenLayer validators check every purchase against the agent's natural-language mandate and decide:
`continue`, `warn`, `constrain`, `revoke` or `escalate`.

Built for the Internet Court Builders Working Group mission.

## Why GenLayer is needed
"Does this purchase fit the mandate *sports news only*?" is a judgement, not a number. A normal smart
contract can't answer it. Here each purchase is judged by GenLayer validators running different LLMs;
the verdict (`in_scope`, `borderline`, `out_of_scope`) only counts when they all agree. Plain,
unit-tested code then turns verdicts into a decision.

## What is in this repo
| Path | What it is |
|------|------------|
| `contracts/mandate_guard.py` | The GenLayer Intelligent Contract |
| `app/` | Next.js app: the demo page and the API routes (`/api/mandate`, `/api/review`, `/api/state`) |
| `app/api/mcp/route.js` | MCP server (3 tools) so any AI agent can use Mandate Guard |
| `lib/` | GenLayer client helper and the decision policy mirror |
| `scripts/deploy.mjs`, `scripts/demo.mjs` | Deploy the contract and replay the demo from the command line |
| `skills/mandate-guard/SKILL.md` | Agent skill so other agents can reuse it |
| `tests/test_policy.py` | Unit tests of the decision policy |
| `docs/DESIGN.md` | Design and honest scope |

## Run it
Requires Node 20+ and Python 3.10+.
```bash
npm install
npm run deploy:contract   # deploys to GenLayer StudioNet, writes .env with a throwaway key + address
npm run demo              # one mandate, four purchases, decisions printed in order
npm run dev               # http://localhost:3000, live mode when .env is set
```
Without `.env` the page runs in a clearly labeled **sample mode** (keyword stand-in, not on-chain).

### GenLayer SDK and fees
`genlayer-js` is pinned to `2.2.0`. GenLayer Studio now enforces a fee policy: every transaction must carry fees and
the sender needs a balance to cover the deposit. `lib/fees.mjs` asks Studio for a fee estimate before each transaction
and tops up the throwaway account with `sim_fundAccount` when its balance is low (best effort). Older `genlayer-js`
1.x clients are rejected by Studio ("EVM tx ... to consensus contract ... was reverted").

## Deploy on Vercel
1. Import this repo in Vercel (framework: Next.js, nothing to configure).
2. Add two environment variables: `GENLAYER_PRIVATE_KEY` (a **throwaway testnet key**, never a real wallet)
   and `MANDATE_GUARD_ADDRESS` (printed by `npm run deploy:contract`).
3. Deploy. The server signs the transactions, so visitors need no wallet. The key never reaches the browser.

API routes allow up to 60 s because validator consensus can take a while; check your Vercel plan's limit.

## Use it from an AI agent (MCP)
The deployed site exposes an MCP server (stateless Streamable HTTP) at `/api/mcp`.

```bash
claude mcp add --transport http mandate-guard https://mandate-guard-umber.vercel.app/api/mcp
```
Tools (`create_mandate` returns a secret `owner_token`; the other tools require it):
| Tool | What it does |
|------|--------------|
| `create_mandate` | Register a plain-language mandate and a per-purchase cap (sends a GenLayer transaction) |
| `review_purchase` | Validators judge a purchase; returns `continue / warn / escalate / constrain / revoke` and the transaction link |
| `get_decision` | Read-only: mandate, current decision and every reviewed purchase (needs the owner token) |

Notes: calls are signed by the server's throwaway testnet key, so anyone with the URL can use it and there is no
rate limiting yet. The decision is advisory; nothing here revokes a MetaMask delegation by itself.

## Checks
```bash
pip install genvm-linter pytest "genlayer-test==0.29.2"
npm run lint:contract          # GenLayer linter
npm test                       # decision policy + two-user isolation (GenLayer direct mode, no network)

MANDATE_GUARD_FAKE_CHAIN=1 npm run dev    # terminal 1: API with an in-memory stand-in for the chain
npm run test:api                          # terminal 2: 2 users, 8 simultaneous creations and reviews
npm run test:mcp                          #             same rules through the MCP server
npm run test:chain                        # against the real deployed contract (needs .env)
```
`MANDATE_GUARD_FAKE_CHAIN=1` is for tests only: it replaces GenLayer with an in-memory copy of the contract rules.
Never set it on a real deployment.

## Multi-user safety (v2)
The site and the MCP server send every transaction from one shared signer, so the chain cannot tell users apart.
v2 handles that explicitly:
- **Only the operator can write.** The account that deployed the contract is stored as `operator`; anyone else who
  calls a write method directly is rejected (`not_operator`).
- **Every mandate belongs to an owner.** The caller holds a secret token (the web app keeps one per browser, MCP
  returns one from `create_mandate`). The server turns it into an owner id with a keyed HMAC and the contract stores
  it. `review_purchase` must carry the same owner id, otherwise it is rejected (`not_owner`). The API also checks
  ownership **before** the shared signer submits anything.
- **Ids come from the creation, not from a counter.** The server picks a unique id, the contract refuses duplicates
  (`mandate_exists`), and the id returned to the caller is the one that creation stored. There is no global mandate
  count, so simultaneous creations cannot be mixed up.

- **One signer, many requests.** Transactions from the shared signer need consecutive nonces. `lib/tx.mjs` queues submissions
  and retries on a nonce conflict, so simultaneous creations all succeed (`npm run test:api` fires 8 at once; without the queue
  they fail with `NonceTooLow`, as `npm run test:chain` showed on StudioNet).
- **Wrong server key is detected.** `/api/state` compares the server signer with the contract operator and the page shows
  a warning if they differ.

Set `OWNER_SECRET` (any long random string) in your environment to key the HMAC; if it is missing the server key is used.

## Decision policy
| Verdicts so far | Decision |
|---|---|
| none out of scope, none borderline, none over cap | `continue` |
| 1 borderline, or 1 purchase over the cap | `warn` |
| 2+ borderline | `escalate` |
| 1 out of scope, or 2+ over the cap | `constrain` |
| 2+ out of scope, or 1 out of scope plus 1 over the cap | `revoke` (sticky) |

## Honest scope
- GenLayer produces the **decision**. This repo does **not** include the EVM relay that makes a MetaMask
  delegation reject spending after `revoke`. Internet Court's `genlayer-erc7710-connector` describes
  that path (relayer → `RevocationController` → delegation manager). See `docs/DESIGN.md`.
- Purchases are reported by the agent; production use needs receipts from the payment rail.
- The contract passes `genvm-lint`, the policy and the isolation rules have tests, and the Next.js app builds.
  A live run on StudioNet is the thing to verify first with the commands above.
- Anyone who can reach the deployed site can send reviews through the server key; keep it a throwaway
  testnet key and expect to rate-limit before any public launch.

## License
MIT
