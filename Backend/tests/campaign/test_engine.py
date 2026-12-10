"""Engine v4: product_only không cần cast, 15s mặc định, nối khung tuần tự prev_clip, tính tổng credit chuỗi."""
from .conftest import element_state, elements_of, prime, run_and_wait


def test_product_only_runs_15s_end_to_end_without_cast_or_voice(svc, calls):
    cid = prime(svc, subject_mode="product_only", duration_preset="15s")
    # Không cần ảnh nhân vật, không cần giọng đọc khi audio_mode = flow_native
    plan = svc.plan(cid, target="clip", tier="draft")
    assert [i["step_key"] for i in plan["items"]] == ["script", "clip"]
    assert all(i["action"] != "input_missing" for i in plan["items"])

    run_and_wait(svc, cid, target="script")
    assert elements_of(svc, cid, "clip") == ["seg:1"]
    assert element_state(svc, cid, "clip", "seg:1")["state"] == "missing"

    run_and_wait(svc, cid, target="clip", tier="draft", confirm=True)
    st = element_state(svc, cid, "clip", "seg:1")
    assert st["state"] == "fresh" and st["selected_artifact_id"]

    # Assemble với flow_native chạy thẳng không cần voice
    run_and_wait(svc, cid, target="assemble")
    assert element_state(svc, cid, "assemble")["state"] == "fresh"
    assert [c[0] for c in calls] == ["script", "clip", "assemble"]


def test_sequential_chaining_blocks_seg2_until_seg1_finishes_and_passes_last_frame(svc, calls):
    cid = prime(svc, duration_preset="30s")
    run_and_wait(svc, cid, target="script")
    assert elements_of(svc, cid, "clip") == ["seg:1", "seg:2"]

    # Trước khi seg:1 chạy, seg:2 bị chặn vì cần frame cuối của seg:1
    st1 = element_state(svc, cid, "clip", "seg:1")
    st2 = element_state(svc, cid, "clip", "seg:2")
    assert st1["state"] == "missing"
    assert st2["state"] == "blocked"
    assert any(b["dep"] == "prev:clip:seg:1" for b in st2["blockers"])

    # Nhưng plan toàn chuỗi "clip" phải dự trù chạy cả seg:1 và seg:2 tuần tự + cộng tổng credit
    chain_plan = svc.plan(cid, target="clip", tier="draft")
    clip_items = [i for i in chain_plan["items"] if i["step_key"] == "clip"]
    assert [(i["element_key"], i["action"]) for i in clip_items] == [("seg:1", "run"), ("seg:2", "run")]
    assert chain_plan["total_credit"] == 40  # 2 x 15s @ 360p = 40

    # Chạy liền một mạch -> seg:1 chạy trước, trích last_frame, rồi seg:2 nhận đúng last_frame_path đó!
    run_and_wait(svc, cid, target="clip", tier="draft", confirm=True)
    assert [(c[0], c[1]) for c in calls if c[0] == "clip"] == [("clip", "seg:1"), ("clip", "seg:2")]

    arts = svc.list_artifacts(cid, step_key="clip")
    v1 = next(a for a in arts if a["element_key"] == "seg:1" and a["kind"] == "video")
    v2 = next(a for a in arts if a["element_key"] == "seg:2" and a["kind"] == "video")
    assert v1["meta"].get("last_frame_artifact_id")
    assert v2["meta"]["is_continuation"] is True
    assert v2["meta"]["prev_last_frame"]


def test_with_cast_mode_requires_cast_image(svc):
    cid = prime(svc, subject_mode="with_cast", with_cast_file=False)
    svc.clear_input_files(cid, "cast")
    st = element_state(svc, cid, "script")
    assert st["state"] == "blocked" and any(b["dep"] == "cast" for b in st["blockers"])


def test_assemble_voice_bgm_mode_pulls_in_voice_automatically(svc, calls):
    cid = prime(svc, duration_preset="15s")
    run_and_wait(svc, cid, target="script")
    run_and_wait(svc, cid, target="clip", confirm=True)
    svc.set_params(cid, "assemble", {"audio_mode": "voice_bgm"})
    p = svc.plan(cid, target="assemble")
    assert [i["step_key"] for i in p["items"]] == ["voice", "assemble"]
    run_and_wait(svc, cid, target="assemble")
    assert ("voice", "", "draft") in calls and ("assemble", "", "draft") in calls
