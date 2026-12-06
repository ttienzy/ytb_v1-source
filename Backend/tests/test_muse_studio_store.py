"""Muse Studio — kho dự án trên tmp_path: CRUD, xóa mềm, ghi nguyên tử, phục hồi turn dở dang."""
from __future__ import annotations

import json

import pytest

from app.muse_studio import store
from app.muse_studio.schemas import StudioTurn


@pytest.fixture(autouse=True)
def _tmp_store(tmp_path, monkeypatch):
    monkeypatch.setattr(store, "PROJECTS_DIR", tmp_path / "muse_studio_projects")
    monkeypatch.setattr(store, "REFS_DIR", tmp_path / "media" / "muse_studio_refs")
    return tmp_path


def test_create_get_list_and_active(tmp_path):
    a = store.create("Chuyện 2 con mèo", account_id="acc_1", account_label="Muse chính")
    b = store.create("Dự án B", account_id="acc_2", account_label="Muse phụ", segment_seconds=99)
    assert b.segment_seconds == 15  # kẹp 5–15
    idx = store.list_index()
    assert idx.active_id == b.id and {s.id for s in idx.projects} == {a.id, b.id}
    summ = next(s for s in idx.projects if s.id == a.id)
    assert summ.account_label == "Muse chính" and not summ.has_session
    assert store.get(a.id).muse_binding.account_id == "acc_1"
    assert store.set_active(a.id).active_id == a.id


def test_update_rename_and_atomic_write(tmp_path):
    p = store.create("Cũ")
    store.update(p.id, lambda x: setattr(x, "title", "Mới") or x)
    assert store.get(p.id).title == "Mới"
    assert next(s for s in store.list_index().projects if s.id == p.id).title == "Mới"
    files = [f.name for f in (tmp_path / "muse_studio_projects").iterdir()]
    assert not [f for f in files if f.endswith(".tmp")]
    raw = json.loads((tmp_path / "muse_studio_projects" / f"{p.id}.json").read_text(encoding="utf-8"))
    assert raw["title"] == "Mới"


def test_delete_moves_to_trash_and_picks_next_active(tmp_path):
    a = store.create("A")
    b = store.create("B")
    idx = store.delete(b.id)
    assert idx.active_id == a.id and [s.id for s in idx.projects] == [a.id]
    trash = list((tmp_path / "muse_studio_projects" / "trash").glob(f"{b.id}_*.json"))
    assert len(trash) == 1
    with pytest.raises(store.ProjectNotFound):
        store.get(b.id)


def test_rejects_path_traversal_ids():
    for bad in ("../x", "ms_../../etc", "ms_XYZ", ""):
        with pytest.raises(store.ProjectNotFound):
            store.get(bad)


def test_index_rebuilt_when_corrupt(tmp_path):
    p = store.create("A")
    (tmp_path / "muse_studio_projects" / "index.json").write_text("{hỏng", encoding="utf-8")
    assert [s.id for s in store.list_index().projects] == [p.id]


def test_recover_interrupted_after_restart():
    p = store.create("A", account_id="acc_1")

    def add_turns(x):
        x.turns = [
            StudioTurn(id="t_wait", status="waiting", sent=True, baseline_seq=5),
            StudioTurn(id="t_send", status="sending", sent=False),
            StudioTurn(id="t_live", status="waiting", sent=True),
            StudioTurn(id="t_done", status="done", sent=True),
        ]

    store.update(p.id, add_turns)
    assert store.recover_interrupted(active_turns={"t_live"}) == 1
    turns = {t.id: t for t in store.get(p.id).turns}
    assert turns["t_wait"].status == "interrupted" and "Đọc lại kết quả từ chat" in turns["t_wait"].error
    assert turns["t_send"].status == "error" and "chưa tốn lượt" in turns["t_send"].error
    assert turns["t_live"].status == "waiting" and turns["t_done"].status == "done"
    assert store.recover_interrupted() == 1  # t_live giờ cũng không còn chạy
    assert store.recover_interrupted() == 0


def test_ref_file_blocks_traversal(tmp_path):
    (store.refs_dir() / "a.png").write_bytes(b"x")
    assert store.ref_file("a.png").name == "a.png"
    assert store.ref_file("../../a.png").name == "a.png"  # chỉ lấy tên file
    with pytest.raises(FileNotFoundError):
        store.ref_file("khong-co.png")
