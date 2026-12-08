"""
Multi-user isolation tests for MandateGuard v2 (GenLayer direct mode, no network).

Run with:  pytest -q tests/test_isolation.py

The shared server signer ("operator") sends every transaction. These tests check that:
  * a mandate belongs to one owner and nobody else can add to its history,
  * ids are caller-chosen, unique and never confused between creations,
  * only the operator can write at all.
"""
import json

import pytest

OWNER_A = "a" * 64
OWNER_B = "b" * 64
CONTRACT = "contracts/mandate_guard.py"
SDK_VERSION = "v0.2.16"  # GenVM release that ships the runner pinned in the contract header


@pytest.fixture
def guard(direct_vm, direct_deploy, direct_alice):
    direct_vm.sender = direct_alice  # alice deploys => alice is the operator
    direct_vm.mock_llm(r".*SportsWire.*", json.dumps({"verdict": "in_scope"}))
    direct_vm.mock_llm(r".*LuckyBet.*", json.dumps({"verdict": "out_of_scope"}))
    return direct_deploy(CONTRACT, sdk_version=SDK_VERSION)


def reviews(guard, mandate_id):
    return json.loads(guard.get_reviews(mandate_id))


def test_user_b_cannot_review_user_a_mandate(guard, direct_vm):
    guard.create_mandate("m_user_a_0001", OWNER_A, "Buy sports news only, nothing else.", 500)
    guard.create_mandate("m_user_b_0001", OWNER_B, "Buy cloud storage only, nothing else.", 500)

    with direct_vm.expect_revert("not_owner"):
        guard.review_purchase("m_user_a_0001", OWNER_B, "LuckyBet", "Casino top-up", 1200)

    # A's history is untouched, and B's own mandate is independent.
    assert reviews(guard, "m_user_a_0001") == []
    assert guard.get_decision("m_user_a_0001") == "continue"

    guard.review_purchase("m_user_a_0001", OWNER_A, "SportsWire", "Live scores", 300)
    assert len(reviews(guard, "m_user_a_0001")) == 1
    assert reviews(guard, "m_user_b_0001") == []
    assert guard.get_decision("m_user_b_0001") == "continue"


def test_reviews_stay_with_the_right_mandate_for_two_users(guard):
    guard.create_mandate("m_user_a_0002", OWNER_A, "Buy sports news only, nothing else.", 500)
    guard.create_mandate("m_user_b_0002", OWNER_B, "Buy sports news only, nothing else.", 500)

    guard.review_purchase("m_user_a_0002", OWNER_A, "LuckyBet", "Casino top-up", 1200)
    guard.review_purchase("m_user_b_0002", OWNER_B, "SportsWire", "Live scores", 300)

    assert guard.get_decision("m_user_a_0002") == "revoke"
    assert guard.get_decision("m_user_b_0002") == "continue"
    assert reviews(guard, "m_user_a_0002")[0]["merchant"] == "LuckyBet"
    assert reviews(guard, "m_user_b_0002")[0]["merchant"] == "SportsWire"


def test_many_creations_each_return_their_own_id(guard):
    ids = [f"m_batch_{i:04d}" for i in range(6)]
    owners = [("%064x" % (i + 1)) for i in range(6)]
    returned = [
        guard.create_mandate(mid, own, f"Mandate number {i}: sports news only.", 100 + i)
        for i, (mid, own) in enumerate(zip(ids, owners))
    ]
    assert returned == ids  # the id returned by the creation is the one stored
    for i, (mid, own) in enumerate(zip(ids, owners)):
        stored = json.loads(guard.get_mandate(mid))
        assert stored["owner"] == own
        assert stored["max_usd_cents"] == 100 + i
        assert stored["text"] == f"Mandate number {i}: sports news only."


def test_duplicate_mandate_id_is_rejected(guard, direct_vm):
    guard.create_mandate("m_dupe_0001", OWNER_A, "Buy sports news only, nothing else.", 500)
    with direct_vm.expect_revert("mandate_exists"):
        guard.create_mandate("m_dupe_0001", OWNER_B, "Try to take over this id please.", 500)
    assert json.loads(guard.get_mandate("m_dupe_0001"))["owner"] == OWNER_A


def test_only_operator_can_write(guard, direct_vm, direct_bob):
    guard.create_mandate("m_op_00001", OWNER_A, "Buy sports news only, nothing else.", 500)
    direct_vm.sender = direct_bob  # someone calling the contract directly
    with direct_vm.expect_revert("not_operator"):
        guard.create_mandate("m_op_00002", OWNER_B, "Buy sports news only, nothing else.", 500)
    with direct_vm.expect_revert("not_operator"):
        guard.review_purchase("m_op_00001", OWNER_A, "SportsWire", "Live scores", 300)


def test_input_validation(guard, direct_vm):
    with direct_vm.expect_revert("invalid_mandate_id"):
        guard.create_mandate("BAD ID!", OWNER_A, "Buy sports news only, nothing else.", 500)
    with direct_vm.expect_revert("invalid_owner"):
        guard.create_mandate("m_valid_001", "short", "Buy sports news only, nothing else.", 500)
    with direct_vm.expect_revert("invalid_cap"):
        guard.create_mandate("m_valid_002", OWNER_A, "Buy sports news only, nothing else.", 0)


def test_revoked_mandate_accepts_no_more_reviews(guard, direct_vm):
    guard.create_mandate("m_rev_00001", OWNER_A, "Buy sports news only, nothing else.", 500)
    guard.review_purchase("m_rev_00001", OWNER_A, "LuckyBet", "Casino top-up", 1200)
    assert guard.get_decision("m_rev_00001") == "revoke"
    with direct_vm.expect_revert("mandate_revoked"):
        guard.review_purchase("m_rev_00001", OWNER_A, "SportsWire", "Live scores", 300)
