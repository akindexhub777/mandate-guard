import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { getClient, liveConfig, write, assertOperator } from "../../../lib/genlayer";
import { ownerFromToken, newMandateId, newOwnerToken, assertOwner } from "../../../lib/owner";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

const EXPLORER = "https://explorer-studio.genlayer.com";
const text = (obj) => ({ content: [{ type: "text", text: JSON.stringify(obj, null, 2) }] });
const fail = (msg) => ({ isError: true, content: [{ type: "text", text: msg }] });

function buildServer() {
  const server = new McpServer({ name: "mandate-guard", version: "0.1.0" });

  server.registerTool(
    "create_mandate",
    {
      title: "Create a spending mandate",
      description:
        "Register a plain-language mandate for an AI agent (what it may buy) and a per-purchase cap in USD. Returns a mandate_id and a secret owner_token to use with review_purchase. Sends a transaction to the MandateGuard contract on GenLayer StudioNet.",
      inputSchema: {
        text: z.string().min(10).max(1000).describe("What the agent may buy, in plain words"),
        cap_usd: z.number().positive().describe("Maximum amount per purchase in USD"),
      },
    },
    async ({ text: mandate, cap_usd }) => {
      const cfg = liveConfig();
      if (!cfg) return fail("Mandate Guard is not configured with a contract on this deployment.");
      try {
        const { client, account } = getClient(cfg.key);
        await assertOperator(client, cfg.address, account);
        const ownerToken = newOwnerToken(); // secret returned once; proves ownership later
        const owner = ownerFromToken(ownerToken, process.env.OWNER_SECRET || cfg.key);
        const mandateId = newMandateId();
        const tx = await write(client, cfg.address, "create_mandate", [mandateId, owner, mandate.trim(), Math.round(cap_usd * 100)]);
        return text({ mandate_id: mandateId, owner_token: ownerToken, tx, explorer: `${EXPLORER}/tx/${tx}`, note: "Keep owner_token secret: it is required by review_purchase and get_decision." });
      } catch (e) {
        return fail(String(e?.message || e));
      }
    }
  );

  server.registerTool(
    "review_purchase",
    {
      title: "Review an agent purchase against its mandate",
      description:
        "Ask GenLayer validators whether a purchase fits the mandate. They must reach consensus on a verdict (in_scope, borderline, out_of_scope). Returns the decision: continue, warn, escalate, constrain or revoke. The decision is advisory: nothing here revokes a MetaMask delegation by itself.",
      inputSchema: {
        mandate_id: z.string().regex(/^[a-z0-9_]{8,64}$/).describe("Id returned by create_mandate"),
        owner_token: z.string().min(16).describe("Secret token returned by create_mandate"),
        merchant: z.string().min(1).max(200),
        item: z.string().min(1).max(600).describe("What was bought"),
        amount_usd: z.number().min(0),
      },
    },
    async ({ mandate_id, owner_token, merchant, item, amount_usd }) => {
      const cfg = liveConfig();
      if (!cfg) return fail("Mandate Guard is not configured with a contract on this deployment.");
      try {
        const { client, account } = getClient(cfg.key);
        await assertOperator(client, cfg.address, account);
        const owner = ownerFromToken(owner_token, process.env.OWNER_SECRET || cfg.key);
        if (!owner) return fail("invalid owner_token");
        await assertOwner(client.readContract.bind(client), cfg.address, mandate_id, owner); // before the shared signer acts
        const tx = await write(client, cfg.address, "review_purchase", [mandate_id, owner, merchant, item, Math.round(amount_usd * 100)]);
        const decision = await client.readContract({ address: cfg.address, functionName: "get_decision", args: [mandate_id] });
        const reviews = JSON.parse(await client.readContract({ address: cfg.address, functionName: "get_reviews", args: [mandate_id] }));
        return text({ decision, last_review: reviews[reviews.length - 1], reviews_count: reviews.length, tx, explorer: `${EXPLORER}/tx/${tx}` });
      } catch (e) {
        return fail(String(e?.message || e));
      }
    }
  );

  server.registerTool(
    "get_decision",
    {
      title: "Read the current decision for a mandate",
      description: "Read-only. Returns the mandate, its current decision and every reviewed purchase. Requires the owner_token.",
      inputSchema: { mandate_id: z.string().regex(/^[a-z0-9_]{8,64}$/), owner_token: z.string().min(16) },
    },
    async ({ mandate_id, owner_token }) => {
      const cfg = liveConfig();
      if (!cfg) return fail("Mandate Guard is not configured with a contract on this deployment.");
      try {
        const { client } = getClient(cfg.key);
        const owner = ownerFromToken(owner_token, process.env.OWNER_SECRET || cfg.key);
        if (!owner) return fail("invalid owner_token");
        await assertOwner(client.readContract.bind(client), cfg.address, mandate_id, owner);
        const decision = await client.readContract({ address: cfg.address, functionName: "get_decision", args: [mandate_id] });
        const mandate = JSON.parse(await client.readContract({ address: cfg.address, functionName: "get_mandate", args: [mandate_id] }));
        const reviews = JSON.parse(await client.readContract({ address: cfg.address, functionName: "get_reviews", args: [mandate_id] }));
        return text({ decision, mandate: { text: mandate.text, max_usd_cents: mandate.max_usd_cents }, reviews, contract: `${EXPLORER}/contracts/${cfg.address}` });
      } catch (e) {
        return fail(String(e?.message || e));
      }
    }
  );

  return server;
}

// Stateless Streamable HTTP: a fresh server + transport per request (works on serverless).
async function handle(req) {
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  const server = buildServer();
  await server.connect(transport);
  return transport.handleRequest(req);
}

export async function POST(req) { return handle(req); }
export async function GET(req) { return handle(req); }
export async function DELETE(req) { return handle(req); }
