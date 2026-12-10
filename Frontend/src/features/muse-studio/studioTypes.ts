/** Khớp 1-1 với Backend/app/muse_studio/schemas.py (thuần TS để node:test nạp được). */

export type TurnKind = 'segment' | 'chat' | 'edit'
export type TurnStatus = 'sending' | 'waiting' | 'done' | 'error' | 'interrupted'
export type MediaKind = 'video' | 'image' | 'audio' | 'file'
export type OutputRole = 'segment' | 'merged' | 'unassigned' | 'asset'

export const SEGMENT_MIN_SECONDS = 5
export const SEGMENT_MAX_SECONDS = 15
export const DEFAULT_SEGMENT_SECONDS = 10

export interface ReferenceMedia {
  id: string
  name: string
  path: string
  type: MediaKind
  preview_url: string
  size: number
}

export interface MediaFile {
  id: string
  turn_id: string
  local_path: string
  filename: string
  preview_url: string
  sandbox_path: string
  duration_sec: number | null
  file_size: number
  message_id: string
  seq: number
  created_at: string
}

export interface SegmentVersion extends MediaFile {
  version: number
}

export interface MergedVideo extends MediaFile {
  label: string
}

export interface TurnOutput extends MediaFile {
  role: OutputRole
  assigned_segment_id: string | null
  media_kind?: MediaKind
  mime?: string
  label?: string
}

export interface TurnReply {
  seq: number
  message_id: string
  text: string
  options?: string[]
}

export interface TurnCard {
  id: string
  kind: string
  title: string
  subtitle: string | null
  url: string | null
  status: string | null
  seq: number
  message_id: string
}

export interface StudioSegment {
  id: string
  index: number
  title: string
  duration_sec: number
  prompt: string
  active_version_id: string | null
  versions: SegmentVersion[]
}

export interface StudioTurn {
  id: string
  kind: TurnKind
  segment_id: string | null
  target_segment_id: string | null
  in_reply_to_message_id: string | null
  in_reply_to_label: string | null
  prompt: string
  attachments: ReferenceMedia[]
  status: TurnStatus
  sent: boolean
  baseline_seq: number
  last_seq: number
  replies: TurnReply[]
  outputs: TurnOutput[]
  cards?: TurnCard[]
  error: string | null
  created_at: string
  /** Tài khoản + Side Chat của lượt (dự án đổi tài khoản được giữa các lượt). */
  account_id?: string
  account_label?: string
  session_id?: string | null
  finished_at: string | null
}

export interface MuseBinding {
  account_id: string
  account_label: string
  session_id: string | null
  session_title: string
  last_synced_seq: number
}

/** Side Chat của dự án trên một tài khoản KHÔNG đang dùng (quay lại tài khoản đó thì chat tiếp). */
export interface MuseSession extends MuseBinding {
  updated_at: string
}

export interface ActiveProgress {
  job: string
  message: string
  elapsed_seconds: number
}

export interface MuseStudioProject {
  id: string
  title: string
  created_at: string
  updated_at: string
  idea: string
  style_note: string
  segment_seconds: number
  target_segments: number
  reference_media: ReferenceMedia[]
  bible: string
  plan_warning: string | null
  segments: StudioSegment[]
  muse_binding: MuseBinding
  muse_sessions?: MuseSession[]
  merged_videos: MergedVideo[]
  turns: StudioTurn[]
  /** Việc đang chạy trong RAM của backend (gửi lượt / đọc lại) — null nếu rảnh. */
  active_progress: ActiveProgress | null
}

export interface ProjectSummary {
  id: string
  title: string
  updated_at: string
  account_id: string
  account_label: string
  has_session: boolean
  session_count?: number
  segment_count: number
  merged_count: number
  busy: boolean
}

export interface GptPoolStatus {
  total: number
  free: number
  busy?: number
  cooldown?: number
  retry_after_seconds?: number
}

export interface ProjectList {
  active_id: string
  projects: ProjectSummary[]
  gpt_pool: GptPoolStatus
}

export interface GptResult {
  project: MuseStudioProject
  account_label: string
  warning: string | null
}

/** Rút gọn từ /api/settings/muse/accounts. */
export interface MuseAccountLite {
  id: string
  label: string
  status: string
  busy: boolean
}

export interface SendTurnBody {
  kind: TurnKind
  segment_id?: string | null
  prompt?: string
  attachments?: ReferenceMedia[]
  in_reply_to_message_id?: string | null
  target_segment_id?: string | null
  in_reply_to_label?: string | null
  include_project_refs?: boolean
}

export interface ProjectPatch {
  title?: string
  idea?: string
  style_note?: string
  segment_seconds?: number
  target_segments?: number
  bible?: string
  segments?: StudioSegment[]
  reference_media?: ReferenceMedia[]
  account_id?: string
}
