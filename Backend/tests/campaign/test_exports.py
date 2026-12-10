"""Bản tải phụ (xóa watermark / tách nhạc nền) và Hook Multiplier đa ngành (0 credit Flow)."""
import pytest

from app.campaign import exports
from app.campaign.executors import assemble
from app.campaign.runner import ArtifactSpec, ExecResult

from .conftest import prime, run_and_wait


@pytest.fixture
def done(env):
    svc, _, executors = env
    svc.runner.executors["assemble"] = lambda ctx: ExecResult([ArtifactSpec("video", ext="mp4", data=b"FINAL", meta={"bgm": ["Nhạc thử"]})])
    cid = prime(svc, duration_preset="30s")
    run_and_wait(svc, cid, "script")
    run_and_wait(svc, cid, "clip", confirm=True)
    run_and_wait(svc, cid, "assemble")
    return svc, cid, executors


def fake_executor(seen):
    def run(ctx):
        seen.append({
            "clean": ctx.params.get(assemble.EXPORT_CLEAN),
            "no_bgm": ctx.params.get(assemble.EXPORT_NO_BGM),
            "clips": len(ctx.inputs.get("clip") or []),
        })
        return ExecResult([ArtifactSpec("video", ext="mp4", data=f"V:{ctx.params[assemble.EXPORT_CLEAN]}:{ctx.params[assemble.EXPORT_NO_BGM]}".encode())])
    return run


def test_status_and_variants_work_on_v4_chained_clips(done):
    svc, cid, _ = done
    st = exports.status(svc, cid)
    assert st["artifact_id"] and st["fresh"] is True and st["has_bgm"] is True

    seen: list[dict] = []
    st = exports.start(svc, cid, "clean", executor=fake_executor(seen), wait=True)
    assert st["variants"]["clean"]["state"] == "ready"
    assert seen == [{"clean": True, "no_bgm": False, "clips": 2}]
    path, name = exports.file_path(svc, cid, "clean")
    assert path.read_bytes() == b"V:True:False" and name.endswith("khong-watermark.mp4")

    exports.start(svc, cid, "no_bgm", executor=fake_executor(seen), wait=True)
    assert exports.file_path(svc, cid, "no_bgm")[0].read_bytes() == b"V:False:True"


def test_stale_video_or_unknown_variant_is_refused(done):
    svc, cid, _ = done
    with pytest.raises(exports.ExportError, match="Không có kiểu tải"):
        exports.start(svc, cid, "lạ")
    svc.set_params(cid, "assemble", {"caption_style": "box"})
    assert exports.status(svc, cid)["fresh"] is False
    with pytest.raises(exports.ExportError, match="ghép lại"):
        exports.start(svc, cid, "clean", executor=fake_executor([]))


def test_multi_niche_hook_multiplier_suggest_and_render(done, monkeypatch):
    from app.campaign.executors import llm
    svc, cid, _ = done

    monkeypatch.setattr(
        llm,
        "call_llm_json",
        lambda prompt, image_paths=None, retries=1: (
            {
                "variants": [
                    {"id": "pain", "angle": "Nỗi đau da khô", "opening_text": "Tắm xong vẫn khô da?", "cta_text": "Bấm giỏ hàng xem ưu đãi"},
                    {"id": "proof", "angle": "Cánh hoa thật", "opening_text": "Cánh hoa tươi trong từng giọt", "cta_text": "Chốt ngay hôm nay"},
                ]
            },
            "{}",
            "gemini",
        ),
    )

    sug = exports.suggest_hook_variants(svc, cid)
    assert sug["provider"] == "gemini" and len(sug["variants"]) == 2
    assert sug["variants"][0]["opening_text"] == "Tắm xong vẫn khô da?"

    seen: list[dict] = []

    def fake_hook_exec(ctx):
        seen.append({
            "opening": ctx.params.get(assemble.EXPORT_OPENING_TEXT),
            "cta": ctx.params.get(assemble.EXPORT_CTA_TEXT),
            "audio_mode": ctx.params.get(assemble.EXPORT_AUDIO_MODE),
        })
        return ExecResult([ArtifactSpec("video", ext="mp4", data=f"HOOK:{ctx.params[assemble.EXPORT_OPENING_TEXT]}".encode())])

    st = exports.render_hook_variants(
        svc,
        cid,
        [{"id": "pain", "angle": "Nỗi đau", "opening_text": "Hook A", "cta_text": "CTA A", "audio_mode": "flow_native"}],
        executor=fake_hook_exec,
        wait=True,
    )
    assert st["state"] == "ready"
    assert seen == [{"opening": "Hook A", "cta": "CTA A", "audio_mode": "flow_native"}]
    fp, fname = exports.hook_variant_file_path(svc, cid, "pain")
    assert fp.read_bytes() == b"HOOK:Hook A" and fname.endswith("pain.mp4")
