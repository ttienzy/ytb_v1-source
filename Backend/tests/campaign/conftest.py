"""Fixture dùng chung cho Chiến dịch AI v4: DB SQLite tạm + executor giả (0 credit)."""
from __future__ import annotations

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.campaign import formats
from app.campaign.executors import common, script
from app.campaign.models import ALL_TABLES
from app.campaign.runner import ArtifactSpec, ExecContext, ExecResult
from app.campaign.service import CampaignService
from app.db import Base


def make_executors(calls: list[tuple[str, str, str]]) -> dict:
    """Mỗi executor ghi (step, element, tier) vào `calls` và trả artifact giả chuẩn v4."""

    def script_exec(ctx: ExecContext) -> ExecResult:
        calls.append(("script", ctx.element_key, ctx.tier))
        strategy = common.load_input(ctx.inputs, "strategy")
        durations = formats.resolve_segment_durations(strategy)
        items = [
            {
                "key": f"seg:{i + 1}",
                "title": f"Đoạn {i + 1}",
                "duration": sec,
                "ref_roles": ["main", "detail"],
                "visual_prompt": f"[0-{sec}s] Product showcase segment {i + 1}",
                "summary_vi": f"Mô tả đoạn {i + 1}",
                "voiceover": f"Lời thoại đoạn {i + 1}",
                "on_screen_text": f"Chữ nổi {i + 1}",
            }
            for i, sec in enumerate(durations)
        ]
        doc = script.normalize_script(
            {
                "angle_id": strategy.get("angle_id") or "problem_solution",
                "angle_vi": "Góc bán hàng thử nghiệm",
                "product_summary": "Chai sữa tắm cánh hoa Weilaiya 450ml",
                "hook": {"type": "direct", "on_screen_text": "Hook mở màn"},
                "items": items,
                "caption": "Caption bán hàng",
                "hashtags": ["#weilaiya", "#skincare"],
                "cta": "Bấm giỏ hàng ngay",
            },
            ctx.inputs,
            ctx.params,
        )
        return ExecResult([ArtifactSpec("json", json=doc)])

    def clip_exec(ctx: ExecContext) -> ExecResult:
        calls.append(("clip", ctx.element_key, ctx.tier))
        credit = 20 if ctx.tier == "draft" else 60
        prev_refs = ctx.inputs.get("prev_clip") or []
        meta = {
            "shot": ctx.element_key,
            "tier": ctx.tier,
            "is_continuation": bool(prev_refs),
            "prev_last_frame": prev_refs[0].get("last_frame_path") if prev_refs else "",
        }
        return ExecResult(
            [
                ArtifactSpec("video", ext="mp4", data=f"mp4:{ctx.element_key}:{ctx.fingerprint}".encode(), meta=meta),
                ArtifactSpec(
                    "image",
                    ext="jpg",
                    data=f"jpg-last-frame:{ctx.element_key}:{ctx.fingerprint}".encode(),
                    meta={"role": "last_frame", "source_shot": ctx.element_key},
                ),
            ],
            credit_actual=credit,
            primary=0,
        )

    def voice_exec(ctx: ExecContext) -> ExecResult:
        calls.append(("voice", ctx.element_key, ctx.tier))
        return ExecResult([ArtifactSpec("json", json={"step": "voice", "fp": ctx.fingerprint})])

    def assemble_exec(ctx: ExecContext) -> ExecResult:
        calls.append(("assemble", ctx.element_key, ctx.tier))
        return ExecResult([ArtifactSpec("video", ext="mp4", data=f"final:{ctx.fingerprint}".encode(), meta={"bgm": []})])

    return {
        "script": script_exec,
        "clip": clip_exec,
        "voice": voice_exec,
        "assemble": assemble_exec,
    }


@pytest.fixture
def env(tmp_path):
    engine = create_engine(
        f"sqlite:///{(tmp_path / 't.db').as_posix()}",
        connect_args={"check_same_thread": False, "timeout": 30},
    )
    Base.metadata.create_all(engine, tables=ALL_TABLES)
    factory = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    calls: list[tuple[str, str, str]] = []
    executors = make_executors(calls)
    svc = CampaignService(factory, tmp_path / "campaigns", engine_bind=engine, executors=executors)
    yield svc, calls, executors
    engine.dispose()


@pytest.fixture
def svc(env):
    return env[0]


@pytest.fixture
def calls(env):
    return env[1]


def prime(
    svc: CampaignService,
    name: str = "Sữa tắm Weilaiya",
    *,
    subject_mode: str = "product_only",
    duration_preset: str = "15s",
    angle_id: str = "problem_solution",
    with_cast_file: bool = False,
) -> str:
    """Tạo chiến dịch v4 đủ đầu vào (mặc định không cần mặt nhân vật, 15s)."""
    cid = svc.create_campaign(name)["id"]
    p1 = svc.upload_image(cid, "bottle_front.png", b"img-product-1")
    p2 = svc.upload_image(cid, "bottle_detail.png", b"img-product-2")
    p3 = svc.upload_image(cid, "bottle_angle.png", b"img-product-3")
    svc.set_input_files(
        cid,
        "product_assets",
        [
            {"artifact_id": p1["id"], "role": "main"},
            {"artifact_id": p2["id"], "role": "detail"},
            {"artifact_id": p3["id"], "role": "angle"},
        ],
    )
    if with_cast_file or subject_mode == "with_cast":
        person = svc.upload_image(cid, "koc.jpg", b"img-koc")
        svc.set_input_files(cid, "cast", [{"artifact_id": person["id"], "role": "identity"}])
    svc.set_params(
        cid,
        "strategy",
        {
            "product_name": name,
            "category": "beauty",
            "usp": "Cánh hoa tươi thật, lưu hương 12 giờ, mềm da",
            "pain_points": "Da khô, nhanh bay mùi",
            "audience": "Nữ 22-35 tuổi",
            "subject_mode": subject_mode,
            "duration_preset": duration_preset,
            "angle_id": angle_id,
            "aspect": "9:16",
            "audio_mode": "flow_native",
            "language": "vi",
        },
    )
    return cid


def run_and_wait(svc: CampaignService, cid: str, target=None, tier="draft", only_approved=None, confirm=False, elements=None):
    out = svc.run(cid, target, tier, only_approved, confirm, elements)
    if out["exec_id"]:
        assert svc.runner.wait(out["exec_id"], timeout=30)
    return out


def element_state(svc: CampaignService, cid: str, step: str, element: str = "", tier: str = "draft") -> dict:
    state = svc.state(cid, tier)
    for block in state["blocks"]:
        for st in block["steps"]:
            if st["key"] == step:
                for e in st["elements"]:
                    if e["element_key"] == element:
                        return e
    raise AssertionError(f"không thấy {step}[{element}]")


def elements_of(svc: CampaignService, cid: str, step: str) -> list[str]:
    return [e["element_key"] for b in svc.state(cid)["blocks"] for st in b["steps"] if st["key"] == step for e in st["elements"]]
