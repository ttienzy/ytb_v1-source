from app.campaign import formats, graph
from app.campaign.fingerprint import canonical, diff_parts, make_fingerprint


def test_fingerprint_ignores_key_order_but_not_values():
    a = make_fingerprint({"step": "x", "params": {"b": 1, "a": 2}})
    b = make_fingerprint({"params": {"a": 2, "b": 1}, "step": "x"})
    c = make_fingerprint({"params": {"a": 2, "b": 2}, "step": "x"})
    assert a == b != c
    assert canonical({"b": [1, 2], "a": "x"}) == '{"a":"x","b":[1,2]}'


def test_diff_parts_names_what_changed():
    old = {"params": {"duration": 10, "aspect": "16:9"}, "inputs": {"product_assets": "h1"}, "prompt": {"hash": "p1"}, "tier": "draft"}
    new = {"params": {"duration": 15, "aspect": "16:9"}, "inputs": {"product_assets": "h2"}, "prompt": {"hash": "p1"}, "tier": "final"}
    assert diff_parts(old, new) == ["inputs.product_assets", "params.duration", "tier"]


def test_graph_v4_is_clean_topological_and_sequential():
    seen = set()
    for s in graph.STEPS:
        assert all(d in seen for d in s.deps), s.key
        seen.add(s.key)
    assert [s.key for s in graph.STEPS] == ["product_assets", "cast", "strategy", "script", "clip", "voice", "assemble"]
    assert len(graph.BLOCKS) == 3
    assert [s.key for s in graph.STEPS if s.gate] == []
    clip = graph.get_step("clip")
    assert clip.paid and clip.lane == "flow" and clip.map_from == "script" and clip.sequential is True
    assert all(graph.get_step(k).isolated for k in ("voice", "assemble"))
    for removed in ("fact_sheet", "cast_sheet", "scene_plate", "scene_anchor", "export_pack", "garment_source"):
        assert removed not in graph.STEP_BY_KEY


def test_clip_cost_verified_and_estimated():
    assert graph.clip_cost({"duration": 15}, "draft") == 20
    assert graph.clip_cost({"duration": 6}, "draft") == 6
    assert graph.clip_cost({"duration": 10}, "final") == 30
    assert graph.clip_cost({"duration": 15}, "final") == 60
    assert graph.clip_cost({"duration": 12}, "final") is None
    assert graph.clip_cost_estimate({"duration": 12}, "final") == 42
    assert graph.clip_cost({"duration": 99}, "draft") is None


def test_formats_v4_presets_and_durations():
    presets = formats.list_presets()
    assert len(presets["angles"]) == 7
    assert [d["id"] for d in presets["duration_presets"]] == ["10s", "15s", "20s", "30s", "45s"]
    assert formats.resolve_segment_durations({}) == [15]
    assert formats.resolve_segment_durations({"duration_preset": "20s"}) == [10, 10]
    assert formats.resolve_segment_durations({"duration_preset": "30s"}) == [15, 15]
    assert formats.resolve_segment_durations({"duration_preset": "custom", "custom_segments": [8, 12, 99]}) == [8, 12, 15]
    assert formats.resolve({"angle_id": "unknown"})["id"] == "product_showcase"
