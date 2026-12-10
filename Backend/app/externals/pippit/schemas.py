from typing import Literal

from pydantic import BaseModel, Field


class FacebookPageSlot(BaseModel):
    page_id: str = Field(default="", description="ID của Fanpage Facebook (platform_user_id)")
    page_name: str = Field(default="", description="Tên hiển thị của Fanpage (nickname)")
    avatar_url: str = Field(default="", description="Avatar của Fanpage")
    status: str = Field(default="empty", description="Trạng thái slot: connected | empty | expired")
    un_expired: bool = Field(default=True, description="Token ủy quyền còn hạn hay không")


class TikTokChannelSlot(BaseModel):
    channel_id: str = Field(default="", description="ID của kênh TikTok (platform_user_id)")
    nickname: str = Field(default="", description="Tên hiển thị của kênh TikTok")
    handle: str = Field(default="", description="Handle/username TikTok (nếu có)")
    avatar_url: str = Field(default="", description="Avatar của kênh TikTok")
    status: str = Field(default="empty", description="Trạng thái: connected | empty | expired")
    un_expired: bool = Field(default=True, description="Token ủy quyền còn hạn hay không")


class InstagramChannelSlot(BaseModel):
    channel_id: str = Field(default="", description="ID của tài khoản Instagram (platform_user_id)")
    nickname: str = Field(default="", description="Tên hiển thị của tài khoản Instagram")
    handle: str = Field(default="", description="Username Instagram (nếu có)")
    avatar_url: str = Field(default="", description="Avatar của tài khoản Instagram")
    status: str = Field(default="empty", description="Trạng thái: connected | empty | expired")
    un_expired: bool = Field(default=True, description="Token ủy quyền còn hạn hay không")


class PippitAccountOut(BaseModel):
    id: str
    mailtm_id: str | None = None
    email: str
    password: str = ""
    user_id: str | None = None
    workspace_id: str | None = None
    proxy: str = ""
    status: str = "active"
    created_at: str
    media_limit: int = 3
    facebook_pages: list[FacebookPageSlot] = Field(default_factory=list)
    tiktok_channels: list[TikTokChannelSlot] = Field(default_factory=list)
    instagram_channels: list[InstagramChannelSlot] = Field(default_factory=list)


class PippitOAuthSessionRequest(BaseModel):
    platform: Literal["facebook", "tiktok", "instagram"] = Field(
        ..., description="Nền tảng cần kết nối OAuth: facebook | tiktok | instagram"
    )


class PippitOtherBoundChannel(BaseModel):
    platform: Literal["facebook", "tiktok", "instagram"]
    account_id: str
    account_email: str
    name: str
    avatar_key: str = ""


class PippitOAuthSessionOut(BaseModel):
    account_id: str
    email: str
    platform: Literal["facebook", "tiktok", "instagram"]
    oauth_url: str
    cookie_header: str
    proxy: str = ""
    media_limit: int = 3
    connected_count: int = 0
    other_bound_channels: list[PippitOtherBoundChannel] = Field(default_factory=list)


class PippitUnbindChannelRequest(BaseModel):
    platform: Literal["facebook", "tiktok", "instagram"] = Field(
        ..., description="Nền tảng của kênh cần gỡ liên kết"
    )
    platform_user_id: str = Field(..., min_length=1, description="ID kênh (page_id / channel_id)")


class PippitLoginSyncRequest(BaseModel):
    email: str = Field(..., description="Email tài khoản Pippit")
    password: str = Field(..., description="Mật khẩu tài khoản Pippit")
    proxy: str = Field(default="", description="Proxy riêng dạng host:port hoặc user:pass@host:port")
    mailtm_id: str | None = Field(default=None, description="ID liên kết từ bảng Mail.tm nếu có")


class PippitUpdateFbPagesRequest(BaseModel):
    facebook_pages: list[FacebookPageSlot]


class PippitPublishRequest(BaseModel):
    account_id: str = Field(..., description="ID tài khoản Pippit trong config")
    page_id: str = Field(..., description="ID Facebook Page hoặc TikTok Channel (platform_user_id)")
    platform: str = Field(default="facebook", description="Nền tảng đăng: 'facebook' (301) hoặc 'tiktok' (1)")
    video_path: str = Field(..., description="Đường dẫn file video local cần upload và đăng")
    caption: str = Field(default="", description="Nội dung mô tả bài viết")
    title: str = Field(default="", description="Tiêu đề bài viết (tùy chọn)")
    when_minutes_ahead: int = Field(default=1, description="Hẹn giờ đăng sau bao nhiêu phút (tối thiểu 1)")
    job_id: str | None = Field(default=None, description="ID của Video Studio Job liên kết nếu có")
    # TikTok specific
    privacy_level: int = Field(default=1, description="Mức độ riêng tư TikTok: 1 (Công khai/Public), 2 (Bạn bè), 3 (Riêng tư)")
    allow_comment: bool = Field(default=True, description="Cho phép bình luận trên TikTok")
    allow_duet: bool = Field(default=True, description="Cho phép Duet trên TikTok")
    allow_stitch: bool = Field(default=True, description="Cho phép Stitch trên TikTok")


class PippitPublishResponse(BaseModel):
    ok: bool = True
    task_id: str
    asset_id: str
    schedule_time_ms: int
    platform: str = "facebook"
    message: str


class PippitScheduleTaskOut(BaseModel):
    task_id: str | None = None
    status: int | None = None
    published: bool = False
    platform: str = "facebook"
    post_id: str = ""
    post_url: str = ""
    page_id: str = ""
    page_name: str = ""
    handle: str = ""
    cover_url: str = ""
    schedule_time_ms: int = 0
    title: str = ""
    description: str = ""
    failed_reason: str = ""


class PippitSyncAccountStatus(BaseModel):
    account_id: str = ""
    account_email: str = ""
    ok: bool = False
    error: str = ""
    relogged: bool = False
    task_count: int = 0


class PippitTasksOverview(BaseModel):
    # Task là bản ghi tự do trong pippit_tasks.json (job_id, source, file_name…), giữ nguyên dạng dict.
    tasks: list[dict] = Field(default_factory=list)
    accounts: list[PippitSyncAccountStatus] = Field(default_factory=list)
    synced_at: str | None = None


class PippitBulkScheduleItem(BaseModel):
    file_id: str | None = Field(default=None, description="Google Drive file ID nếu lấy từ Drive")
    file_path: str | None = Field(default=None, description="Đường dẫn file local nếu có sẵn")
    file_name: str = Field(..., description="Tên hiển thị của file video")
    title: str = Field(default="", description="Tiêu đề video")
    caption: str = Field(default="", description="Caption / mô tả bài viết")
    schedule_time_ms: int = Field(..., description="Timestamp thời gian hẹn giờ đăng (ms)")
    page_id: str = Field(..., description="ID Facebook Fanpage hoặc TikTok Channel đích")
    platform: str = Field(default="facebook", description="Nền tảng đích: facebook | tiktok")
    source_type: str = Field(default="drive", description="Nguồn video: drive | campaign | ai_library | recap | local")
    source_id: str = Field(default="", description="ID ổn định của video trong nguồn (để chống đăng trùng)")
    prepend_title: bool = Field(default=False, description="True = ghép tiêu đề lên đầu caption (hành vi cũ)")
    privacy_level: int = Field(default=1, description="TikTok: 1 công khai, 2 bạn bè, 3 riêng tư")
    allow_comment: bool = True
    allow_duet: bool = True
    allow_stitch: bool = True


class CaptionGenerateItemIn(BaseModel):
    uid: str
    title: str = ""
    context_text: str = ""
    existing_caption: str = ""
    platform: str = "tiktok"


class CaptionGenerateRequest(BaseModel):
    items: list[CaptionGenerateItemIn]
    tone: str = "sales_tiktok"
    extra_brief: str = Field(default="", max_length=1000)
    include_ai_disclosure: bool = False
    language: str = "vi"


class PippitBulkScheduleRequest(BaseModel):
    account_id: str = Field(default="", description="ID tài khoản Pippit trong config (tùy chọn)")
    items: list[PippitBulkScheduleItem] = Field(..., description="Danh sách các video và lịch hẹn cần đăng")


class PippitBulkScheduleResultItem(BaseModel):
    file_name: str
    page_id: str
    page_name: str = ""
    platform: str = "facebook"
    task_id: str = ""
    asset_id: str = ""
    schedule_time_ms: int = 0
    ok: bool = True
    error: str = ""


class PippitBulkScheduleResponse(BaseModel):
    ok: bool = True
    total: int = 0
    success_count: int = 0
    failed_count: int = 0
    results: list[PippitBulkScheduleResultItem] = []
    message: str = ""
