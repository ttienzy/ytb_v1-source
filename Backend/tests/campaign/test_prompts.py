import pytest

from app.campaign.prompts import PromptError, render_body


def lib(svc):
    return svc.prompts


def test_v4_system_templates_and_look_sheet_exist(svc):
    out = lib(svc).render(
        "system:clip_v4",
        variables={
            "duration": 15,
            "aspect_label": "9:16 vertical",
            "ref_legend": "- Image 1: real product",
            "continuation_rule": "",
            "product_summary": "Weilaiya shower gel",
            "subject_rule": "PRODUCT-ONLY COMMERCIAL",
            "visual_prompt": "[0-15s] Showcase",
            "audio_rule": "Natural SFX",
        },
        ref_paths=["a.png"],
    )
    assert "Weilaiya shower gel" in out["prompt"] and "15-second" in out["prompt"]
    assert out["template"]["read_only"] is True
    # system:look_sheet vẫn giữ cho Motion Control
    look = lib(svc).render("system:look_sheet", ref_paths=["a.jpg", "b.png"])
    assert "headless neck-down turnaround" in look["prompt"]


def test_variables_sections_and_missing():
    text, missing = render_body("A {{name}} / {{x}}\n{{#note}}NOTE {{note}}{{/note}}\n", {"name": "Weilaiya", "note": ""})
    assert "A Weilaiya /" in text and "NOTE" not in text
    assert missing == ["x"]


def test_user_templates_versioned_and_system_read_only(svc):
    mine = lib(svc).create(kind="clip", name="Custom Clip", base_id="system:clip_v4")
    assert mine.version == 1 and mine.owner == "user"
    v2 = lib(svc).update(mine.template_id, body="Custom {{visual_prompt}}")
    assert v2.version == 2 and [t.version for t in lib(svc).versions(mine.template_id)] == [2, 1]
    with pytest.raises(PromptError):
        lib(svc).update("system:clip_v4", body="x")
    with pytest.raises(PromptError):
        lib(svc).delete("system:clip_v4")
    lib(svc).delete(mine.template_id)
    assert lib(svc).get(mine.template_id) is None


def test_retired_template_ids_resolve_to_v4(svc):
    assert lib(svc).get("system:clip_v3").template_id == "system:clip_v4"
    assert lib(svc).get("system:script_v3").template_id == "system:script_v4"
    assert lib(svc).get("system:clip_ingredients").template_id == "system:clip_v4"
    assert lib(svc).get("system:cast_sheet") is None
