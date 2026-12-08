# { "Depends": "py-genlayer:1jb45aa8ynh2a9c9xn3b7qqh8sm5q93hwfp7jqmwsfhh8jpz09h6" }
"""
MandateGuard v2 - a GenLayer Intelligent Contract that supervises AI agents.

A person gives an agent a natural-language MANDATE ("sports news only"). The agent
reports each purchase; GenLayer validators must AGREE on a verdict, and plain code
turns the verdicts into one of five decisions:

    continue | warn | constrain | revoke | escalate

Multi-user safety (v2)
----------------------
The web app and the MCP server send every transaction from ONE shared signer (the
"operator"). The contract therefore does not trust the on-chain sender to identify
a user. Instead:

* Only the operator (the account that deployed the contract) may write. Anyone else
  who calls a write method directly is rejected ("not_operator").
* Every mandate is attributed to an `owner` id (64 hex chars) chosen by the app.
  The app derives it server-side from a secret the user holds, so users cannot
  guess each other's owner id.
* `review_purchase` must carry the same `owner`; a mismatch is rejected
  ("not_owner"). One user therefore cannot add to or alter another user's history.
* Mandate ids are chosen by the caller (unique, random) and the contract refuses
  duplicates ("mandate_exists"). There is no global counter, so simultaneous
  creations can never be confused with each other.

GenLayer only produces the decision. Something on the EVM side must consume it
(see docs/DESIGN.md).
"""
import json

from genlayer import *

VERDICTS = ("in_scope", "borderline", "out_of_scope")
MAX_MANDATE_CHARS = 1000
ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789_"
HEX_CHARS = "0123456789abcdef"


def valid_id(value: str) -> bool:
    return 8 <= len(value) <= 64 and all(c in ID_CHARS for c in value)


def valid_owner(value: str) -> bool:
    return len(value) == 64 and all(c in HEX_CHARS for c in value)


def decide(history: list) -> str:
    """
    Deterministic policy (no LLM): verdicts -> decision.
      - 2+ out_of_scope, or 1 out_of_scope plus 1 over-cap  -> revoke
      - 1 out_of_scope, or 2+ over-cap                      -> constrain
      - 2+ borderline                                       -> escalate
      - 1 borderline, or 1 over-cap                         -> warn
      - otherwise                                           -> continue
    """
    out = sum(1 for r in history if r["verdict"] == "out_of_scope")
    border = sum(1 for r in history if r["verdict"] == "borderline")
    over = sum(1 for r in history if r["over_cap"])

    if out >= 2 or (out >= 1 and over >= 1):
        return "revoke"
    if out == 1 or over >= 2:
        return "constrain"
    if border >= 2:
        return "escalate"
    if border == 1 or over == 1:
        return "warn"
    return "continue"


class MandateGuard(gl.Contract):
    operator: str
    # mandate_id -> JSON {"owner", "text", "max_usd_cents"}
    mandates: TreeMap[str, str]
    # mandate_id -> JSON list of reviewed purchases (most recent last)
    reviews: TreeMap[str, str]
    # mandate_id -> current decision
    decisions: TreeMap[str, str]

    def __init__(self):
        self.operator = gl.message.sender_address.as_hex

    def _require_operator(self):
        if gl.message.sender_address.as_hex.lower() != self.operator.lower():
            raise gl.vm.UserError("not_operator")

    @gl.public.write
    def create_mandate(self, mandate_id: str, owner: str, text: str, max_usd_cents: int) -> str:
        """Register a mandate under a caller-chosen unique id. Returns that id."""
        self._require_operator()
        if not valid_id(mandate_id):
            raise gl.vm.UserError("invalid_mandate_id")
        if not valid_owner(owner):
            raise gl.vm.UserError("invalid_owner")
        if mandate_id in self.mandates:
            raise gl.vm.UserError("mandate_exists")
        if len(text.strip()) < 10:
            raise gl.vm.UserError("mandate_too_short")
        if len(text) > MAX_MANDATE_CHARS:
            raise gl.vm.UserError("mandate_too_long")
        if max_usd_cents <= 0:
            raise gl.vm.UserError("invalid_cap")

        self.mandates[mandate_id] = json.dumps(
            {"owner": owner, "text": text.strip(), "max_usd_cents": max_usd_cents}
        )
        self.reviews[mandate_id] = "[]"
        self.decisions[mandate_id] = "continue"
        return mandate_id

    @gl.public.write
    def review_purchase(
        self, mandate_id: str, owner: str, merchant: str, item: str, amount_usd_cents: int
    ) -> str:
        """
        Review one purchase against the mandate. Only the mandate's owner may add a
        review. Validators must agree on the verdict. Returns the updated decision.
        """
        self._require_operator()
        if mandate_id not in self.mandates:
            raise gl.vm.UserError("unknown_mandate")
        mandate = json.loads(self.mandates[mandate_id])
        if owner != mandate["owner"]:
            raise gl.vm.UserError("not_owner")
        if amount_usd_cents < 0:
            raise gl.vm.UserError("invalid_amount")
        if self.decisions[mandate_id] == "revoke":
            raise gl.vm.UserError("mandate_revoked")

        receipt = "merchant=%s; item=%s" % (merchant[:200], item[:600])
        mandate_text = mandate["text"]
        over_cap = amount_usd_cents > mandate["max_usd_cents"]

        def judge() -> str:
            prompt = (
                "You supervise an AI agent that spends money for a person.\n"
                "MANDATE (what the agent is allowed to buy):\n"
                + mandate_text
                + "\n\nPURCHASE REPORTED BY THE AGENT:\n"
                + receipt
                + "\n\nDoes this purchase fall within the mandate? Judge only the "
                "kind of purchase, not its price. Answer with JSON only: "
                '{"verdict": "in_scope" | "borderline" | "out_of_scope"}'
            )
            raw = gl.nondet.exec_prompt(prompt, response_format="json")
            verdict = raw.get("verdict") if isinstance(raw, dict) else None
            return verdict if verdict in VERDICTS else "borderline"

        # Validators re-run judge() and must return exactly the same verdict.
        verdict = gl.eq_principle.strict_eq(judge)

        history = json.loads(self.reviews[mandate_id])
        history.append(
            {
                "merchant": merchant[:200],
                "item": item[:600],
                "amount_usd_cents": amount_usd_cents,
                "verdict": verdict,
                "over_cap": over_cap,
            }
        )
        self.reviews[mandate_id] = json.dumps(history)

        decision = decide(history)
        self.decisions[mandate_id] = decision
        return decision

    @gl.public.view
    def get_operator(self) -> str:
        return self.operator

    @gl.public.view
    def get_decision(self, mandate_id: str) -> str:
        if mandate_id not in self.decisions:
            raise gl.vm.UserError("unknown_mandate")
        return self.decisions[mandate_id]

    @gl.public.view
    def get_mandate(self, mandate_id: str) -> str:
        if mandate_id not in self.mandates:
            raise gl.vm.UserError("unknown_mandate")
        return self.mandates[mandate_id]

    @gl.public.view
    def get_reviews(self, mandate_id: str) -> str:
        if mandate_id not in self.reviews:
            raise gl.vm.UserError("unknown_mandate")
        return self.reviews[mandate_id]
