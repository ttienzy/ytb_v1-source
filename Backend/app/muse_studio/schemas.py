"""Mô hình dữ liệu Muse Studio.

Mỗi dự án có MỘT tài khoản Muse đang dùng (`muse_binding`) và nhớ Side Chat riêng của từng tài khoản đã dùng
(`muse_sessions`): đổi sang tài khoản mới thì mở chat mới, quay lại tài khoản cũ thì dùng tiếp chat cũ.
Số thứ tự tin nhắn (seq) chỉ có nghĩa TRONG một chat, nên mỗi lượt ghi lại tài khoản + Side Chat của nó.
"""
from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator, model_validator

SEGMENT_MIN_SECONDS = 5
SEGMENT_MAX_SECONDS = 15
DEFAULT_SEGMENT_SECONDS = 10
MAX_SEGMENTS = 30

TurnKind = Literal["segment", "chat", "edit"]
# sending: đang chuẩn bị, CHƯA gửi (chưa tốn lượt) · waiting: đã ghi biên nhận, đang/đã gửi và chờ Muse
# done · error · interrupted: app tắt giữa lúc waiting -> chỉ được "Đọc lại kết quả từ chat"
TurnStatus = Literal["sending", "waiting", "done", "error", "interrupted"]
MediaKind = Literal["video", "image", "audio", "file"]
OutputRole = Literal["segment", "merged", "unassigned", "asset"]


def clamp_seconds(v) -> int:
    try:
        n = int(round(float(v)))
    except (TypeError, ValueError):
        return DEFAULT_SEGMENT_SECONDS
    return max(SEGMENT_MIN_SECONDS, min(SEGMENT_MAX_SECONDS, n))


class ReferenceMedia(BaseModel):
    id: str
    name: str = ""
    path: str
    type: MediaKind = "image"
    preview_url: str = ""
    size: int = 0


class MediaFile(BaseModel):
    """Một video Muse đã tải về máy."""

    id: str
    turn_id: str = ""
    local_path: str = ""
    filename: str = ""
    preview_url: str = ""
    sandbox_path: str = ""
    duration_sec: Optional[float] = None
    file_size: int = 0
    message_id: str = ""
    seq: int = 0
    created_at: str = ""


class SegmentVersion(MediaFile):
    version: int = 1


class MergedVideo(MediaFile):
    label: str = ""


class TurnOutput(MediaFile):
    role: OutputRole = "unassigned"
    assigned_segment_id: Optional[str] = None
    media_kind: MediaKind = "video"
    mime: str = ""
    label: str = ""


class TurnReply(BaseModel):
    seq: int = 0
    message_id: str = ""
    text: str = ""
    options: list[str] = Field(default_factory=list)


class TurnCard(BaseModel):
    """Thẻ presentation không phải file (liên kết ngoài, Space build, tác vụ trình duyệt…)."""

    id: str = ""
    kind: str = "card"
    title: str = ""
    subtitle: Optional[str] = None
    url: Optional[str] = None
    status: Optional[str] = None
    seq: int = 0
    message_id: str = ""


class StudioSegment(BaseModel):
    id: str
    index: int = 1
    title: str = ""
    duration_sec: int = DEFAULT_SEGMENT_SECONDS
    prompt: str = ""
    active_version_id: Optional[str] = None
    versions: list[SegmentVersion] = Field(default_factory=list)

    @field_validator("duration_sec", mode="before")
    @classmethod
    def _dur(cls, v) -> int:
        return clamp_seconds(v)


class StudioTurn(BaseModel):
    id: str
    kind: TurnKind = "chat"
    segment_id: Optional[str] = None  # lượt gửi từ thẻ Đoạn k
    target_segment_id: Optional[str] = None  # lượt sửa đang trích clip của Đoạn k
    in_reply_to_message_id: Optional[str] = None
    in_reply_to_label: Optional[str] = None
    prompt: str = ""
    attachments: list[ReferenceMedia] = Field(default_factory=list)
    status: TurnStatus = "sending"
    sent: bool = False
    baseline_seq: int = 0
    last_seq: int = 0
    replies: list[TurnReply] = Field(default_factory=list)
    outputs: list[TurnOutput] = Field(default_factory=list)
    cards: list[TurnCard] = Field(default_factory=list)
    error: Optional[str] = None
    created_at: str = ""
    finished_at: Optional[str] = None
    # tài khoản + Side Chat của lượt (dự án có thể đổi tài khoản giữa các lượt)
    account_id: str = ""
    account_label: str = ""
    session_id: Optional[str] = None


class MuseBinding(BaseModel):
    """Tài khoản đang dùng của dự án và Side Chat của dự án trên tài khoản đó (None = lượt sau mở chat mới)."""

    account_id: str = ""
    account_label: str = ""
    session_id: Optional[str] = None
    session_title: str = ""
    last_synced_seq: int = 0


class MuseSession(MuseBinding):
    """Side Chat của dự án trên một tài khoản KHÔNG đang dùng — để quay lại tài khoản đó thì chat tiếp."""

    updated_at: str = ""


class MuseStudioProject(BaseModel):
    id: str
    title: str = Field(..., min_length=1, max_length=120)
    created_at: str = ""
    updated_at: str = ""
    idea: str = ""
    style_note: str = ""
    segment_seconds: int = DEFAULT_SEGMENT_SECONDS
    target_segments: int = 3
    reference_media: list[ReferenceMedia] = Field(default_factory=list)
    bible: str = ""
    plan_warning: Optional[str] = None
    segments: list[StudioSegment] = Field(default_factory=list)
    muse_binding: MuseBinding = Field(default_factory=MuseBinding)
    muse_sessions: list[MuseSession] = Field(default_factory=list)
    merged_videos: list[MergedVideo] = Field(default_factory=list)
    turns: list[StudioTurn] = Field(default_factory=list)

    @field_validator("segment_seconds", mode="before")
    @classmethod
    def _seconds(cls, v) -> int:
        return clamp_seconds(v)

    @field_validator("target_segments", mode="before")
    @classmethod
    def _target(cls, v) -> int:
        try:
            n = int(v)
        except (TypeError, ValueError):
            return 3
        return max(1, min(MAX_SEGMENTS, n))

    @model_validator(mode="after")
    def _legacy_turn_sessions(self) -> "MuseStudioProject":
        """Dự án cũ (trước khi đổi được tài khoản): mọi lượt đã gửi thuộc Side Chat đang gắn."""
        b = self.muse_binding
        if b.session_id and not self.muse_sessions:
            for t in self.turns:
                if t.sent and not t.session_id:
                    t.session_id, t.account_id, t.account_label = b.session_id, b.account_id, b.account_label
        return self


class ProjectSummary(BaseModel):
    id: str
    title: str
    updated_at: str = ""
    account_id: str = ""
    account_label: str = ""
    has_session: bool = False
    # số tài khoản đã có Side Chat của dự án (kể cả tài khoản đang dùng)
    session_count: int = 0
    segment_count: int = 0
    merged_count: int = 0


class ProjectIndex(BaseModel):
    active_id: str = ""
    projects: list[ProjectSummary] = Field(default_factory=list)


# --------------------------------------------------------------------------- request / response


def _clean_title(v: str) -> str:
    title = " ".join((v or "").split())
    if not title:
        raise ValueError("Tên dự án không được để trống.")
    return title[:120]


class ProjectCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    account_id: str = ""
    segment_seconds: int = DEFAULT_SEGMENT_SECONDS

    @field_validator("title")
    @classmethod
    def _title(cls, v: str) -> str:
        return _clean_title(v)


class ProjectPatch(BaseModel):
    """Chỉ các trường người dùng được sửa tay. Đổi account_id = chuyển dự án sang tài khoản đó (dùng tiếp Side Chat
    cũ của dự án trên tài khoản đó nếu có, không thì lượt sau mở chat mới); bị chặn khi dự án đang chạy một lượt."""

    title: Optional[str] = None
    idea: Optional[str] = Field(default=None, max_length=20000)
    style_note: Optional[str] = Field(default=None, max_length=4000)
    segment_seconds: Optional[int] = None
    target_segments: Optional[int] = None
    bible: Optional[str] = Field(default=None, max_length=40000)
    segments: Optional[list[StudioSegment]] = None
    reference_media: Optional[list[ReferenceMedia]] = None
    account_id: Optional[str] = None

    @field_validator("title")
    @classmethod
    def _title(cls, v: Optional[str]) -> Optional[str]:
        return None if v is None else _clean_title(v)


class PlanRequest(BaseModel):
    idea: Optional[str] = Field(default=None, max_length=20000)
    style_note: Optional[str] = Field(default=None, max_length=4000)
    target_segments: Optional[int] = None
    segment_seconds: Optional[int] = None
    # các đoạn hiện tại đã có video: phải xác nhận mới thay toàn bộ kịch bản
    replace: bool = False


class ActiveVersionRequest(BaseModel):
    version_id: str


class RewriteRequest(BaseModel):
    instruction: str = Field(..., min_length=1, max_length=4000)


class ExtendRequest(BaseModel):
    count: int = Field(default=1, ge=1, le=10)
    instruction: str = Field(default="", max_length=4000)


class SendTurnRequest(BaseModel):
    kind: TurnKind = "chat"
    segment_id: Optional[str] = None
    prompt: str = Field(default="", max_length=20000)
    attachments: list[ReferenceMedia] = Field(default_factory=list)
    in_reply_to_message_id: Optional[str] = None
    # Đoạn k mà clip được trích thuộc về (lượt sửa)
    target_segment_id: Optional[str] = None
    in_reply_to_label: Optional[str] = None
    # Gửi kèm ảnh tham chiếu của dự án dù không phải lượt đầu
    include_project_refs: bool = False


class SyncRequest(BaseModel):
    turn_id: Optional[str] = None


class OutputPatch(BaseModel):
    role: Literal["segment", "merged"]
    segment_id: Optional[str] = None
    set_active: bool = True


class ResetSessionRequest(BaseModel):
    confirm: bool = False
    account_id: Optional[str] = None
