"""Runner v4: xác nhận credit, trần ngân sách, dừng chuỗi nối ngay khi đoạn trước lỗi/unknown, chống gửi lặp."""
import pytest

from app.campaign.runner import ConfirmRequired, OverBudget, SubmittedUnknown

from .conftest import element_state, prime, run_and_wait


def test_paid_clip_requires_confirm_and_respects_budget_cap(svc):
    cid = prime(svc, duration_preset="15s")
    run_and_wait(svc, cid, target="script")
    with pytest.raises(ConfirmRequired) as exc:
        svc.run(cid, target="clip", tier="draft", confirm_credit=False)
    assert exc.value.plan.total_credit == 20

    svc.update_campaign(cid, credit_cap=10)
    with pytest.raises(OverBudget):
        svc.run(cid, target="clip", tier="draft", confirm_credit=True)


def test_sequential_chain_halts_immediately_when_seg1_fails(env):
    svc, calls, executors = env
    cid = prime(svc, duration_preset="30s")
    run_and_wait(svc, cid, target="script")

    def boom_seg1(ctx):
        calls.append(("clip", ctx.element_key, ctx.tier))
        raise RuntimeError("Flow temporary error")

    executors["clip"] = boom_seg1
    run_and_wait(svc, cid, target="clip", tier="draft", confirm=True)

    # Chỉ chạy seg:1 rồi dừng, tuyệt đối KHÔNG chạy seg:2
    assert [c for c in calls if c[0] == "clip"] == [("clip", "seg:1", "draft")]
    assert element_state(svc, cid, "clip", "seg:1")["last_run"]["state"] == "error"
    assert element_state(svc, cid, "clip", "seg:2")["state"] == "blocked"


def test_submitted_unknown_blocks_duplicate_paid_submission_until_resolved(env):
    svc, calls, executors = env
    cid = prime(svc, duration_preset="15s")
    run_and_wait(svc, cid, target="script")

    def unknown_exec(ctx):
        calls.append(("clip", ctx.element_key, ctx.tier))
        raise SubmittedUnknown("Mất kết nối sau khi gửi job Flow")

    orig = executors["clip"]
    executors["clip"] = unknown_exec
    run_and_wait(svc, cid, target="clip", tier="draft", confirm=True)

    st = element_state(svc, cid, "clip", "seg:1")
    assert st["state"] == "blocked" and st["last_run"]["state"] == "unknown"

    # Chạy lại lúc đang unknown -> bị chặn, không gọi executor lần 2
    out = run_and_wait(svc, cid, target="clip", tier="draft", confirm=True)
    assert out["exec_id"] is None
    assert len([c for c in calls if c[0] == "clip"]) == 1

    # Sau khi user kiểm tra Flow và xác nhận chưa gửi -> chạy được bình thường
    svc.resolve_run(st["last_run"]["id"], "not_sent")
    executors["clip"] = orig
    run_and_wait(svc, cid, target="clip", tier="draft", confirm=True)
    assert element_state(svc, cid, "clip", "seg:1")["state"] == "fresh"
