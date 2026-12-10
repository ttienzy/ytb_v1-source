"""Executor của Chiến dịch AI v4: script, clip (Flow Omni 1.2 tuần tự), voice (TTS), assemble (FFmpeg)."""
from __future__ import annotations

from typing import Any, Callable

from ..runner import register_executor
from . import assemble, clip, script, voice

PREVIEWERS: dict[str, Callable[..., dict[str, Any]]] = {
    "script": script.build_request,
    "clip": clip.build_request,
}

NORMALIZERS: dict[str, Callable[[dict[str, Any], dict[str, Any], dict[str, Any]], dict[str, Any]]] = {
    "script": script.normalize_script,
}


def register_all() -> None:
    register_executor("script", script.run_script)
    register_executor("clip", clip.run_clip)
    register_executor("voice", voice.run_voice)
    register_executor("assemble", assemble.run_assemble)
