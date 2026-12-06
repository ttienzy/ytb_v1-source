"""Muse Studio — GPT Planner: tách Bible / Đoạn (đúng mẫu và lệch mẫu) + gọi ChatGPT giả."""
from __future__ import annotations

from app.muse_studio import planner
from app.muse_studio.planner import parse_planner_output

DEMO = """```
=== BIBLE ===
Nhân vật: Mèo Trắng (ngồi bên trái, giọng trầm ấm), Mèo Vàng (ngồi bên phải, giọng lanh lảnh).
Bối cảnh & ánh sáng: sân thượng lúc hoàng hôn, ánh cam ấm.
Đạo cụ cố định: bàn gỗ nhỏ, hai ly trà.
Âm thanh tổng thể: gió nhẹ, xe cộ xa xa.
=== END BIBLE ===

=== SEGMENT 1 | 10s | Mở đầu — Than thở áp lực ===
Thời lượng: 10 giây.

Thiết lập cảnh mở đầu: Mèo Trắng ngồi bên trái, Mèo Vàng bên phải, giữa là bàn gỗ.

[00–05s]
Mèo Trắng thở dài.
Mèo Trắng (mệt mỏi): “Dạo này áp lực quá.”

[05–06s]
Mèo Vàng quay sang.

[06–10s]
Mèo Vàng (trêu): “Thì nghỉ một bữa đi.”

Âm thanh: gió nhẹ.

Yêu cầu: Biểu cảm rõ ràng, chuyển động tự nhiên. Không thay đổi ngoại hình nhân vật hoặc bối cảnh.
=== END SEGMENT 1 ===

=== SEGMENT 2 | 12s | Lời khuyên ===
Thời lượng: 12 giây.

Tiếp nối trực tiếp cảnh trước. Giữ nguyên hai nhân vật, vị trí ngồi, bàn ghế, ánh hoàng hôn.

[00–06s]
Mèo Vàng (ân cần): “Uống trà đi.”

Âm thanh: tiếng rót trà.

Yêu cầu: Không thay đổi bối cảnh.
=== END SEGMENT 2 ===
```"""


def test_parse_demo_format():
    plan = parse_planner_output(DEMO, 10)
    assert plan.warning is None
    assert plan.bible.startswith("Nhân vật: Mèo Trắng") and "END BIBLE" not in plan.bible
    assert [(s.title, s.duration_sec) for s in plan.segments] == [("Mở đầu — Than thở áp lực", 10), ("Lời khuyên", 12)]
    assert plan.segments[0].prompt.startswith("Thời lượng: 10 giây.")
    assert plan.segments[0].prompt.endswith("Không thay đổi ngoại hình nhân vật hoặc bối cảnh.")
    assert "END SEGMENT" not in plan.segments[1].prompt and "```" not in plan.segments[1].prompt


def test_parse_missing_end_tags_and_header_without_title():
    raw = ("=== BIBLE ===\nNhân vật: A\n=== SEGMENT 1 ===\nThời lượng: 8 giây.\n[00–08s] A đi.\n"
           "=== SEGMENT 2 | 30s ===\nThời lượng: 10 giây.\n[00–10s] A chạy.")
    plan = parse_planner_output(raw, 10)
    assert plan.bible == "Nhân vật: A"
    assert [(s.title, s.duration_sec) for s in plan.segments] == [("Đoạn 1", 8), ("Đoạn 2", 15)]  # 30s kẹp về 15
    assert plan.segments[0].prompt == "Thời lượng: 8 giây.\n[00–08s] A đi."


def test_parse_loose_doan_headers():
    raw = ("Hồ sơ khóa\nNhân vật: Bé Na tóc ngắn.\n\n**Đoạn 1: Gặp nhau**\nThời lượng: 10 giây.\n[00–10s] Na vẫy tay.\n\n"
           "## Đoạn 2 — Chia tay\n[00–10s] Na quay đi.")
    plan = parse_planner_output(raw, 10)
    assert plan.warning and "Đoạn" in plan.warning
    assert plan.bible == "Nhân vật: Bé Na tóc ngắn."
    assert [s.title for s in plan.segments] == ["Gặp nhau", "Chia tay"]
    assert plan.segments[1].duration_sec == 10


def test_parse_unstructured_keeps_full_text():
    plan = parse_planner_output("Một đoạn văn không có cấu trúc gì cả.", 7)
    assert plan.warning and len(plan.segments) == 1
    assert plan.segments[0].prompt == "Một đoạn văn không có cấu trúc gì cả." and plan.segments[0].duration_sec == 7


class FakeClient:
    def __init__(self, reply):
        self.reply, self.calls = reply, []

    def chat_text(self, prompt, system="", ref_paths=None, **kw):
        self.calls.append({"prompt": prompt, "system": system, "refs": ref_paths, **kw})
        return self.reply, "gpt@acc"


def test_plan_project_uses_pool_once_with_system_prompt(tmp_path):
    ref = tmp_path / "meo.png"
    ref.write_bytes(b"x")
    client = FakeClient(DEMO)
    plan, account = planner.plan_project("Hai con mèo than áp lực", "hài hước", 2, 10,
                                         [str(ref), str(tmp_path / "missing.png")], client=client)
    assert account == "gpt@acc" and len(plan.segments) == 2
    call = client.calls[0]
    assert len(client.calls) == 1 and call["failover"] is True and call["respect_cooldown"] is True
    assert "ĐỊNH DẠNG BẮT BUỘC" in call["system"] and "đúng 2 đoạn, mỗi đoạn 10 giây" in call["prompt"]
    assert call["refs"] == [str(ref)]


def test_rewrite_and_extend_build_context():
    plan = parse_planner_output(DEMO, 10)
    one = "=== SEGMENT 2 | 12s | Lời khuyên (sửa) ===\nThời lượng: 12 giây.\nTiếp nối trực tiếp cảnh trước.\n=== END SEGMENT 2 ==="
    client = FakeClient(one)
    seg, warning, _ = planner.rewrite_segment(plan.bible, plan.segments[1], 2, plan.segments[0], "thêm tiếng cười", client=client)
    assert seg.title == "Lời khuyên (sửa)" and warning is None
    p = client.calls[0]["prompt"]
    assert "Đoạn liền trước" in p and "=== SEGMENT 1 |" in p and "Yêu cầu sửa: thêm tiếng cười" in p

    client = FakeClient(one.replace("SEGMENT 2", "SEGMENT 3"))
    ext, _ = planner.extend_segments(plan.bible, [(1, plan.segments[0]), (2, plan.segments[1])],
                                     ["Ánh sáng đoạn 2 hơi sáng"], 1, 10, "kết có hậu", client=client)
    assert len(ext.segments) == 1
    p = client.calls[0]["prompt"]
    assert "đánh số từ 3" in p and "Ánh sáng đoạn 2 hơi sáng" in p and "kết có hậu" in p


def test_plan_requires_idea():
    try:
        planner.plan_project("  ", "", 3, 10, [], client=FakeClient(""))
    except ValueError as e:
        assert "ý tưởng" in str(e)
    else:
        raise AssertionError("phải báo thiếu ý tưởng")
