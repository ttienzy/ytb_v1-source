/** Kiểu dữ liệu Chiến dịch AI v4 (đa ngành, Flow Omni 1.2 mặc định 15s + nối frame cuối tuần tự). */

export type StepStateName = 'blocked' | 'missing' | 'fresh' | 'stale' | 'pinned'
export type GateState = 'approved' | 'need_approval' | 'rejected' | null
export type Tier = 'draft' | 'final'
export type SubjectMode = 'product_only' | 'with_cast'
export type AudioMode = 'flow_native' | 'voice_bgm' | 'music_only' | 'silent'
export type EndingMode = 'cta_overlay' | 'loop' | 'end_card'
export type WizardStep = 1 | 2 | 3

export interface CampaignSummary {
  id: string
  name: string
  niche: string
  platform: string
  credit_cap: number | null
  created_at: string
  updated_at: string
}

export interface Blocker { dep: string; reason: string }

export interface LastRun {
  id: string
  state: string
  error: string
  attempt: number
  credit_actual: number | null
  external_ref: string
}

export interface ElementProgress { message: string; started_at: number }

export interface ElementState {
  step_key: string
  element_key: string
  state: StepStateName
  reasons: string[]
  blockers: Blocker[]
  selected_artifact_id: string | null
  fingerprint: string | null
  cached_artifact_id: string | null
  pinned: boolean
  stale: boolean
  gate: GateState
  active_run: string | null
  last_run: LastRun | null
  progress?: ElementProgress | null
  params?: Record<string, unknown>
}

export interface StepView {
  key: string
  title: string
  kind: 'input_files' | 'input_params' | 'compute'
  lane: string
  paid: boolean
  gate: boolean
  advisory: boolean
  map: boolean
  params: Record<string, any>
  elements: ElementState[]
}

export interface BlockView {
  block: number
  title: string
  state: string
  steps: StepView[]
}

export interface CampaignState {
  campaign: CampaignSummary | null
  tier: Tier
  spent_credit: number
  blocks: BlockView[]
  active_exec: string | null
}

export interface PlanItem {
  step_key: string
  element_key: string
  action: string
  reason: string
  fingerprint: string | null
  lane: string
  credit: number | null
  credit_estimate?: number | null
  images: number
  llm_calls: number
  estimate: boolean
  blockers: Blocker[]
}

export interface Plan {
  items: PlanItem[]
  total_credit: number
  unknown_cost_items: number
  estimated_credit?: number
  images: number
  llm_calls: number
  credit_cap: number | null
  spent_credit: number
  over_budget: boolean
  needs_confirm: boolean
  runnable: number
}

export interface RunResponse { exec_id: string | null; plan: Plan }

export interface ArtifactView {
  id: string
  kind: string
  content_hash: string
  step_key: string | null
  element_key: string
  fingerprint: string | null
  meta: Record<string, any>
  parent_ids: string[]
  created_at: string
}

export interface PromptWarning { code: string; message: string }

export interface RunView {
  id: string
  step_key: string
  element_key: string
  state: string
  attempt: number
  credit_est: number | null
  credit_actual: number | null
  external_ref: string
  error: string
  artifact_id: string | null
  created_at: string
  finished_at: string | null
}

export interface StrategyParams {
  product_name: string
  category: string
  usp: string
  pain_points: string
  audience: string
  price: string
  promo: string
  visual_summary: string
  subject_mode: SubjectMode
  angle_id: string
  duration_preset: string
  custom_segments?: number[]
  aspect: '9:16' | '16:9'
  audio_mode: AudioMode
  language: 'vi' | 'en'
  platform: 'tiktok' | 'reels' | 'shopee' | 'shorts'
}

export interface AdAnglePreset {
  id: string
  name_vi: string
  tagline_vi: string
  desc_vi: string
  best_for_vi: string
  structure_hint: string
}

export interface DurationPreset {
  id: string
  label: string
  segments: number[]
  total_seconds: number
  desc_vi: string
  default?: boolean
  chained: boolean
  credit_360p: number
  credit_720p: number
}

export interface CategoryOption {
  id: string
  label: string
}

export interface CampaignPresets {
  angles: AdAnglePreset[]
  duration_presets: DurationPreset[]
  categories: CategoryOption[]
}

export interface ProductAnalyzeResult {
  suggestion: Partial<StrategyParams> & {
    product_name?: string
    category?: string
    usp?: string
    pain_points?: string
    audience?: string
    price?: string
    promo?: string
    visual_summary?: string
  }
  provider: string
  image_count: number
}

export interface ScriptSegment {
  key: string
  index: number
  title: string
  duration: number
  ref_roles: string[]
  camera_style: string
  visual_prompt: string
  summary_vi: string
  voiceover: string
  on_screen_text: string
  max_syllables: number
  continuation: boolean
}

export interface ScriptDoc {
  angle_id: string
  angle_vi: string
  subject_mode: SubjectMode
  product_summary: string
  hook: { type: string; on_screen_text: string }
  items: ScriptSegment[]
  caption: string
  hashtags: string[]
  cta: string
  total_seconds: number
  chained: boolean
}

export interface ClipPreview {
  prompt: string
  ref_order: { role: string; label?: string; path: string; artifact_id?: string }[]
  warnings: PromptWarning[]
  template: { template_id: string; version: number; name: string }
  tier: Tier
  resolution: string
  aspect: string
  duration: number
  audio_mode: AudioMode
  subject_mode: SubjectMode
  is_continuation: boolean
  model: string
  credit: number | null
  credit_known: boolean
  credit_estimate: number | null
  shot: string
}

export interface CastItem { id: string; name: string; filename: string; content_hash: string; created_at: string }
export interface BundleMember { artifact_id: string; role: string }

/** Lỗi 409 khi chạy cần xác nhận credit hoặc vượt trần. */
export class RunNeedsConfirmation extends Error {
  kind: 'confirm_required' | 'over_budget'
  plan: Plan
  constructor(kind: 'confirm_required' | 'over_budget', plan: Plan, message: string) {
    super(message)
    this.kind = kind
    this.plan = plan
  }
}

export type ExportVariant = 'clean' | 'no_bgm' | 'clean_no_bgm'
export interface ExportVariantState { state: 'none' | 'running' | 'ready' | 'error'; label: string; message?: string; error?: string; bytes?: number }
export interface ExportStatus {
  artifact_id: string | null
  fresh: boolean
  has_bgm: boolean
  watermark_removed?: boolean
  variants: Partial<Record<ExportVariant, ExportVariantState>>
  reason: string
}

export interface HookVariantItem {
  id: string
  angle: string
  opening_text: string
  cta_text: string
  audio_mode?: AudioMode | ''
  ending_mode?: EndingMode
  state?: 'none' | 'ready' | 'running' | 'error'
  bytes?: number
}

export interface HookVariantsStatus {
  artifact_id: string | null
  fresh: boolean
  state: 'idle' | 'running' | 'ready' | 'error'
  message?: string
  error?: string
  variants: HookVariantItem[]
  reason: string
}
