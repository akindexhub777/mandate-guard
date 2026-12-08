// Same ownership rules through the MCP server.
//   BASE_URL=http://localhost:3000 npm run test:mcp
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const BASE = process.env.BASE_URL || "http://localhost:3000";
let failures = 0;
const check = (name, ok) => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}`); if (!ok) failures++; };
const connect = async () => { const c = new Client({ name: "t", version: "1" }); await c.connect(new StreamableHTTPClientTransport(new URL(BASE + "/api/mcp"))); return c; };
const call = async (c, name, args) => { const r = await c.callTool({ name, arguments: args }); let data = null; try { data = JSON.parse(r.content[0].text); } catch {} return { isError: !!r.isError, data, raw: r.content[0].text }; };

const agent1 = await connect(), agent2 = await connect();
const [m1, m2] = await Promise.all([
  call(agent1, "create_mandate", { text: "Buy sports news only, nothing else.", cap_usd: 5 }),
  call(agent2, "create_mandate", { text: "Buy sports news only, nothing else.", cap_usd: 5 }),
]);
check("two agents create mandates at the same time", !m1.isError && !m2.isError);
check("each gets its own mandate id and owner token", m1.data.mandate_id !== m2.data.mandate_id && m1.data.owner_token !== m2.data.owner_token);

const wrong = await call(agent2, "review_purchase", { mandate_id: m1.data.mandate_id, owner_token: m2.data.owner_token, merchant: "Hostile", item: "x", amount_usd: 1 });
check("agent 2 cannot review agent 1's mandate", wrong.isError);
const ok = await call(agent1, "review_purchase", { mandate_id: m1.data.mandate_id, owner_token: m1.data.owner_token, merchant: "SportsWire", item: "Live scores", amount_usd: 3 });
check("agent 1 can review its own mandate", !ok.isError && ok.data.reviews_count === 1);
const read = await call(agent2, "get_decision", { mandate_id: m1.data.mandate_id, owner_token: m2.data.owner_token });
check("agent 2 cannot read agent 1's mandate", read.isError);
await agent1.close(); await agent2.close();
console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
