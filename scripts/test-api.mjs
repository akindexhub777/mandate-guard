// Two-user and simultaneous-creation checks against the HTTP API.
//   offline:  MANDATE_GUARD_FAKE_CHAIN=1 npm run dev   (then)   npm run test:api
//   live:     BASE_URL=https://mandate-guard-umber.vercel.app npm run test:api
import { randomBytes } from "node:crypto";

const BASE = process.env.BASE_URL || "http://localhost:3000";
const token = () => randomBytes(24).toString("hex");
const A = token(), B = token();
let failures = 0;
const check = (name, ok, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? "  " + extra : ""}`); if (!ok) failures++; };

async function post(path, body, tok) {
  const res = await fetch(BASE + path, { method: "POST", headers: { "Content-Type": "application/json", ...(tok ? { "x-owner-token": tok } : {}) }, body: JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
}
const create = (tok, i) => post("/api/mandate", { text: `Mandate ${i}: buy sports news only, nothing else.`, capUsd: 5 }, tok);
const review = (tok, mandateId, merchant) => post("/api/review", { mandateId, merchant, item: "Live scores", amountUsd: 3 }, tok);

// 1. Simultaneous creations by two users: every response must carry a distinct id.
const jobs = [];
for (let i = 0; i < 4; i++) { jobs.push(["A", create(A, i)]); jobs.push(["B", create(B, i)]); }
const created = await Promise.all(jobs.map(async ([who, p]) => ({ who, ...(await p) })));
check("8 simultaneous creations all succeed", created.every((c) => c.status === 200), created.map((c) => c.status).join(","));
const ids = created.map((c) => c.data.mandateId);
check("every creation returned a distinct mandate id", new Set(ids).size === ids.length);

// 2. Concurrent reviews by both users: each response contains only the caller's own history.
const mine = (who) => created.filter((c) => c.who === who).map((c) => c.data.mandateId);
const reviewed = await Promise.all([
  ...mine("A").map((id, i) => review(A, id, `A-shop-${i}`).then((r) => ({ who: "A", id, i, ...r }))),
  ...mine("B").map((id, i) => review(B, id, `B-shop-${i}`).then((r) => ({ who: "B", id, i, ...r }))),
]);
check("8 simultaneous reviews all succeed", reviewed.every((r) => r.status === 200));
check(
  "each review comes back attached to its own mandate",
  reviewed.every((r) => r.data.reviews?.length === 1 && r.data.reviews[0].merchant === `${r.who}-shop-${r.i}`)
);

// 3. Cross-user tampering is rejected and leaves the history untouched.
const target = mine("A")[0];
const hostile = await review(B, target, "B-hostile-purchase");
check("user B cannot review user A's mandate (403)", hostile.status === 403, `status ${hostile.status}`);
const after = await review(A, target, "A-second-purchase");
const merchants = (after.data.reviews || []).map((r) => r.merchant);
check("A's history contains no entry from B", after.status === 200 && !merchants.includes("B-hostile-purchase") && merchants.length === 2, merchants.join(","));

// 4. Missing token / unknown mandate.
check("no owner token is rejected (401)", (await review(null, target, "x")).status === 401);
check("unknown mandate is rejected (404)", (await review(A, "m_doesnotexist01", "x")).status === 404);

console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll checks passed");
process.exit(failures ? 1 : 0);
