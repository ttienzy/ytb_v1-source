/** Hàm thuần dựng nhãn, dự tính credit Flow Omni 1.2 và chuẩn hóa kịch bản v4. */
import type {
  ArtifactView,
  AudioMode,
  BlockView,
  BoardStage,
  BundleMember,
  CampaignState,
  ElementState,
  FactoryBoardItem,
  Plan,
  PlanItem,
  ScriptDoc,
  ScriptSegment,
  StrategyParams,
  SubjectMode,
  Tier,
  WizardStep,
} from '../types.ts'

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'muted'
export interface Badge { label: string; tone: Tone; hint?: string }

export const DEFAULT_STRATEGY: StrategyParams = {
  product_name: '',
  category: 'general',
  usp: '',
  pain_points: '',
  audience: '',
  price: '',
  promo: '',
  visual_summary: '',
  subject_mode: 'product_only',
  angle_id: 'product_showcase',
  duration_preset: '15s',
  aspect: '9:16',
  audio_mode: 'flow_native',
  language: 'vi',
  platform: 'tiktok',
}

export const DURATION_PRESET_MAP: Record<string, number[]> = {
  '10s': [10],
  '15s': [15],
  '20s': [10, 10],
  '30s': [15, 15],
  '45s': [15, 15, 15],
}

export function isRunning(state: { active_exec: string | null; blocks: BlockView[]; intake?: { state?: string } | null } | null | undefined): boolean {
  if (!state) return false
  if (state.intake?.state === 'analyzing') return true
  return !!state.active_exec || state.blocks.some(b => b.steps.some(s => s.elements.some(e => !!e.active_run)))
}

export type StationState = 'done' | 'active' | 'warn' | 'idle'

export interface StageMeta {
  label: string
  tone: Tone
  busy: boolean
  stations: { assets: StationState; script: StationState; flow: StationState; assemble: StationState }
}

/** Chuyển stage của 1 sản phẩm trên Factory Board thành nhãn doanh nghiệp + 4 trạm dây chuyền. */
export function factoryStageMeta(item: Pick<FactoryBoardItem, 'stage' | 'product_count' | 'has_script' | 'clips_done' | 'clips_total' | 'has_final'>): StageMeta {
  const { stage, product_count, has_script, clips_done, clips_total, has_final } = item
  const assets: StationState = stage === 'analyzing' ? 'active' : product_count > 0 ? 'done' : 'idle'
  const script: StationState = stage === 'scripting' ? 'active' : has_script ? 'done' : 'idle'
  const flow: StationState =
    stage === 'rendering' || stage === 'queued_flow'
      ? 'active'
      : clips_total > 0 && clips_done >= clips_total
        ? (has_final ? 'done' : 'warn')
        : clips_done > 0
          ? 'warn'
          : 'idle'
  const assemble: StationState = stage === 'assembling' ? 'active' : has_final ? 'done' : 'idle'

  const MAP: Record<BoardStage, { label: string; tone: Tone; busy: boolean }> = {
    draft: { label: product_count > 0 ? 'Chờ viết kịch bản' : 'Chưa có ảnh SP', tone: 'muted', busy: false },
    analyzing: { label: 'AI phân tích ảnh…', tone: 'info', busy: true },
    scripting: { label: 'AI viết kịch bản…', tone: 'info', busy: true },
    scripted: { label: 'Sẵn sàng đẩy Flow', tone: 'info', busy: false },
    queued_flow: { label: 'Chờ lượt Flow', tone: 'info', busy: true },
    rendering: { label: 'Đang render Flow…', tone: 'info', busy: true },
    partial_clips: { label: `Đang nối (${clips_done}/${clips_total})`, tone: 'warn', busy: false },
    review_clips: { label: 'Chờ duyệt clip', tone: 'warn', busy: false },
    assembling: { label: 'Đang ghép FFmpeg…', tone: 'info', busy: true },
    ready: { label: 'Thành phẩm', tone: 'ok', busy: false },
  }
  const info = MAP[stage] ?? { label: stage, tone: 'muted' as Tone, busy: false }
  return { ...info, stations: { assets, script, flow, assemble } }
}

export function isBoardItemActive(stage: BoardStage): boolean {
  return stage === 'analyzing' || stage === 'scripting' || stage === 'queued_flow' || stage === 'rendering' || stage === 'assembling'
}

export const STEP_NAME: Record<string, string> = {
  product_assets: 'ảnh sản phẩm',
  cast: 'ảnh nhân vật',
  strategy: 'thông tin & chiến lược',
  script: 'kịch bản',
  clip: 'video đoạn',
  voice: 'giọng đọc',
  assemble: 'video ghép',
}
const REASON: Record<string, string> = { 'chưa có kết quả': 'chưa có', 'chưa có danh sách phần tử': 'chưa có' }

export function depName(dep: string): string {
  if (dep.startsWith('prev:')) {
    const bits = dep.split(':')
    return `đoạn trước (${elementLabel(bits.slice(2).join(':'))})`
  }
  return STEP_NAME[dep.replace(/\[.*$/, '')] ?? dep
}

export function blockersText(blockers: { dep: string; reason: string }[]): string {
  return [...new Set(blockers.map(b => `${depName(b.dep)}: ${REASON[b.reason] ?? b.reason}`))].join(', ')
}

export function friendlyReason(text: string): string {
  return text
    .replace(new RegExp(`\\b(${Object.keys(STEP_NAME).join('|')})(?:\\[[^\\]]*\\])?:\\s*`, 'g'), (_, key: string) => `${STEP_NAME[key]} `)
    .replace(/chưa có (kết quả|danh sách phần tử)/g, 'chưa có')
}

const REASON_TEXT: Record<string, string> = {
  prompt: 'prompt',
  tier: 'độ phân giải 360p/720p',
  logic: 'phiên bản logic',
  'params.aspect': 'tỉ lệ khung hình',
  'params.duration': 'thời lượng',
  'params._nonce': 'yêu cầu tạo lại',
  'params.audio_mode': 'chế độ âm thanh',
  'params.ending_mode': 'kiểu kết video',
  'params.cta_text': 'chữ CTA',
  'inputs.product_assets': 'ảnh sản phẩm',
  'inputs.cast': 'ảnh nhân vật',
  'inputs.strategy': 'chiến lược',
  'inputs.script': 'kịch bản',
  'inputs.clip': 'video đoạn',
  'inputs.voice': 'giọng đọc',
}

export function reasonText(reason: string): string {
  if (reason.startsWith('inputs.prev_clip[')) {
    const m = /\[([^\]]+)\]/.exec(reason)
    return `frame cuối của ${m ? elementLabel(m[1]) : 'đoạn trước'}`
  }
  const m = /^(.*)\[([^\]]+)\]$/.exec(reason)
  if (m) return `${REASON_TEXT[m[1]] ?? m[1]} (${elementLabel(m[2])})`
  return REASON_TEXT[reason] ?? reason
}

export function elementLabel(key: string): string {
  const m = /^(seg|shot|scene):(\d+)$/.exec(key)
  if (!m) return key
  if (m[1] === 'seg') return `Đoạn ${m[2]}`
  return `${m[1] === 'scene' ? 'Cảnh' : 'Shot'} ${m[2]}`
}

export function describeElement(el: ElementState | undefined): Badge {
  if (!el) return { label: 'Chưa có', tone: 'muted' }
  if (el.active_run) return { label: 'Đang chạy', tone: 'info' }
  if (el.state === 'blocked') return { label: 'Chờ đoạn trước', tone: 'muted', hint: blockersText(el.blockers) }
  if (el.state === 'missing') return { label: 'Chưa tạo', tone: 'muted' }
  if (el.state === 'pinned') return { label: 'Đã khóa / Clip thật', tone: 'info' }
  if (el.state === 'stale') {
    return { label: 'Đầu vào đã đổi', tone: 'warn', hint: 'Đổi: ' + (el.reasons.map(reasonText).join(', ') || 'đầu vào') }
  }
  return { label: 'Đã xong', tone: 'ok' }
}

/** Dự tính credit Google Flow Omni 1.2 (3–15s): 360p = 1cr/s tới 10s rồi 2cr/s; 720p = 3cr/s tới 10s rồi 6cr/s. */
export function estimateSegmentCredits(duration: number, tier: Tier): number {
  const n = Math.max(3, Math.min(15, Math.round(Number(duration) || 15)))
  const rate = tier === 'final' ? 3 : 1
  return rate * Math.min(n, 10) + 2 * rate * Math.max(n - 10, 0)
}

export function estimateChainCredits(durations: number[], tier: Tier): number {
  return durations.reduce((sum, d) => sum + estimateSegmentCredits(d, tier), 0)
}

export function resolveStrategyDurations(strategy: Partial<StrategyParams> | Record<string, any> | undefined): number[] {
  const preset = String(strategy?.duration_preset ?? '15s')
  if (preset === 'custom' && Array.isArray(strategy?.custom_segments) && strategy.custom_segments.length > 0) {
    return strategy.custom_segments
      .slice(0, 6)
      .map((x: unknown) => Math.max(3, Math.min(15, Math.round(Number(x) || 15))))
  }
  return DURATION_PRESET_MAP[preset] ?? [15]
}

export function planSummary(plan: Plan | null): string {
  if (!plan) return ''
  const parts: string[] = []
  if (plan.llm_calls) parts.push(`${plan.llm_calls} lượt AI viết`)
  const cr = plan.estimated_credit ?? plan.total_credit
  if (cr > 0) parts.push(`khoảng ${cr} credit Flow`)
  return plan.runnable ? `Sẽ chạy: ${parts.join(' · ') || 'xử lý cục bộ (0 credit)'}` : 'Không có gì cần chạy'
}

const NOT_RUNNABLE = ['waiting', 'blocked', 'skip_not_approved', 'input_missing']

export function planBlocker(plan: Plan | null, stepKey: string, elementKey: string): PlanItem | null {
  const item = plan?.items.find(i => i.step_key === stepKey && i.element_key === elementKey)
  return item && NOT_RUNNABLE.includes(item.action) ? item : null
}

export function nothingToRunMessage(plan: Plan, target: string): string {
  const reasons = plan.items.filter(i => i.step_key === target && NOT_RUNNABLE.includes(i.action)).map(i => friendlyReason(i.reason))
  return reasons.length
    ? `Chưa chạy được (${[...new Set(reasons)].join('; ')}).`
    : 'Không có gì cần chạy: kết quả hiện tại đã là mới nhất.'
}

export function bundleMembers(bundle: ArtifactView | undefined): BundleMember[] {
  const members = bundle?.meta?.members
  return Array.isArray(members) ? members.map((m: any) => ({ artifact_id: String(m.artifact_id), role: String(m.role ?? '') })) : []
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return typeof error === 'string' ? error : 'Có lỗi không xác định.'
}

export function parseServerTime(iso: string | null | undefined): Date | null {
  if (!iso) return null
  const hasZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(iso)
  const d = new Date(hasZone ? iso : `${iso.replace(' ', 'T')}Z`)
  return Number.isNaN(d.getTime()) ? null : d
}

export function shortDate(iso: string | null | undefined, now: Date = new Date()): string {
  const d = parseServerTime(iso)
  if (!d) return ''
  const dd = String(d.getDate()).padStart(2, '0')
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  return d.getFullYear() === now.getFullYear() ? `${dd}/${mm}` : `${dd}/${mm}/${d.getFullYear()}`
}

export const PLATFORM_LABEL: Record<string, string> = {
  tiktok: 'TikTok',
  reels: 'Reels',
  shopee: 'Shopee Video',
  shorts: 'YouTube Shorts',
}

export function budgetView(spent: number, cap: number | null | undefined): { pct: number | null; tone: Tone; label: string } {
  const used = Math.max(0, Number(spent) || 0)
  if (cap == null) return { pct: null, tone: 'muted', label: `${used} credit · không giới hạn` }
  const limit = Math.max(0, Number(cap) || 0)
  const pct = limit === 0 ? 100 : Math.min(100, Math.round((used / limit) * 100))
  const tone: Tone = used >= limit ? 'bad' : pct >= 80 ? 'warn' : 'ok'
  return { pct, tone, label: `${used} / ${limit} credit` }
}

export function campaignInitial(name: string): string {
  const ch = (name.trim()[0] ?? '?').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
  return ch.toUpperCase()
}

export function formatTime(iso: string | null | undefined): string {
  if (!iso) return ''
  return parseServerTime(iso)?.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) ?? ''
}

export function runStateBadge(state: string): Badge {
  switch (state) {
    case 'done': return { label: 'Xong', tone: 'ok' }
    case 'cached': return { label: 'Dùng lại', tone: 'ok' }
    case 'running': case 'queued': return { label: 'Đang chạy', tone: 'info' }
    case 'error': return { label: 'Lỗi', tone: 'bad' }
    case 'cancelled': return { label: 'Đã hủy', tone: 'muted' }
    case 'unknown': return { label: 'Chưa rõ kết quả', tone: 'warn' }
    default: return { label: state, tone: 'muted' }
  }
}

export const SYLLABLES_PER_SECOND = 3.7
export const maxSyllables = (seconds: number): number => Math.max(1, Math.round(Math.max(0, Number(seconds) || 0) * SYLLABLES_PER_SECOND * 1.15))
export const countSyllables = (text: string): number => (text.match(/[\p{L}\p{N}'’-]+/gu) ?? []).length

const asStr = (v: unknown, d = ''): string => (typeof v === 'string' ? v : v == null ? d : String(v))
const asNum = (v: unknown, d: number): number => (Number.isFinite(Number(v)) && v !== '' && v != null ? Number(v) : d)

/** Chuẩn hóa kịch bản v4 đọc từ artifact (tương thích mềm với kịch bản thiếu trường). */
export function adaptScriptDoc(raw: unknown): ScriptDoc | null {
  if (!raw || typeof raw !== 'object') return null
  const doc = raw as Record<string, unknown>
  const rawItems = Array.isArray(doc.items) ? (doc.items as Record<string, unknown>[]).filter(x => x && typeof x === 'object') : []
  if (rawItems.length === 0) return null
  const rawHook = doc.hook
  const hook = typeof rawHook === 'object' && rawHook !== null
    ? { type: asStr((rawHook as Record<string, unknown>).type, 'direct') || 'direct', on_screen_text: asStr((rawHook as Record<string, unknown>).on_screen_text) }
    : { type: 'direct', on_screen_text: asStr(rawHook) }
  const items: ScriptSegment[] = rawItems.map((x, i) => {
    const duration = Math.max(3, Math.min(15, Math.round(asNum(x.duration, 15))))
    const beatsText = Array.isArray(x.beats) ? x.beats.map(b => asStr(b)).filter(Boolean).join(' ') : ''
    return {
      key: asStr(x.key) || `seg:${i + 1}`,
      index: asNum(x.index, i + 1),
      title: asStr(x.title) || `Đoạn ${i + 1}`,
      duration,
      ref_roles: Array.isArray(x.ref_roles) ? x.ref_roles.map(r => asStr(r)).filter(Boolean) : ['main'],
      camera_style: asStr(x.camera_style),
      visual_prompt: asStr(x.visual_prompt) || beatsText,
      summary_vi: asStr(x.summary_vi) || asStr(x.on_screen_text),
      voiceover: asStr(x.voiceover),
      on_screen_text: asStr(x.on_screen_text),
      max_syllables: asNum(x.max_syllables, maxSyllables(duration)),
      continuation: i > 0,
    }
  })
  const totalSeconds = items.reduce((sum, seg) => sum + seg.duration, 0)
  return {
    angle_id: asStr(doc.angle_id) || asStr(doc.format_id) || 'problem_solution',
    angle_vi: asStr(doc.angle_vi),
    subject_mode: (asStr(doc.subject_mode) === 'with_cast' ? 'with_cast' : 'product_only') as SubjectMode,
    product_summary: asStr(doc.product_summary),
    hook,
    items,
    caption: asStr(doc.caption),
    hashtags: Array.isArray(doc.hashtags) ? doc.hashtags.map(h => asStr(h)).filter(Boolean) : [],
    cta: asStr(doc.cta),
    total_seconds: asNum(doc.total_seconds, totalSeconds) || totalSeconds,
    chained: items.length > 1,
  }
}

export function readStrategy(state: CampaignState | null | undefined): StrategyParams {
  const raw = state?.blocks.flatMap(b => b.steps).find(s => s.key === 'strategy')?.params ?? {}
  const audioRaw = String(raw.audio_mode ?? 'flow_native')
  const audioMode = (['flow_native', 'voice_bgm', 'music_only', 'silent'].includes(audioRaw) ? audioRaw : 'flow_native') as AudioMode
  return {
    ...DEFAULT_STRATEGY,
    ...raw,
    subject_mode: raw.subject_mode === 'with_cast' ? 'with_cast' : 'product_only',
    aspect: raw.aspect === '16:9' ? '16:9' : '9:16',
    audio_mode: audioMode,
    language: raw.language === 'en' ? 'en' : 'vi',
  }
}

/** Gợi ý bước nên mở khi người dùng vừa mở một chiến dịch. */
export function initialWizardStep(state: CampaignState | null | undefined): WizardStep {
  if (!state) return 1
  const steps = state.blocks.flatMap(b => b.steps)
  const hasProducts = !!steps.find(s => s.key === 'product_assets')?.elements[0]?.selected_artifact_id
  if (!hasProducts) return 1
  const clipEls = steps.find(s => s.key === 'clip')?.elements.filter(e => e.element_key) ?? []
  const allClipsDone = clipEls.length > 0 && clipEls.every(e => !!e.selected_artifact_id)
  if (allClipsDone) return 3
  return 2
}

export function httpErrorMessage(status: number, detail: string, action: string): string {
  if (status === 404 && detail.trim().toLowerCase() === 'not found') {
    return `Backend đang chạy chưa có chức năng này (${action}). Hãy khởi động lại Backend để nạp bản mới rồi thử lại.`
  }
  return detail || `${action} thất bại (HTTP ${status})`
}

export function progressText(progress: { message: string; started_at: number } | null | undefined, nowMs: number = Date.now()): string {
  if (!progress) return ''
  const seconds = Math.max(0, Math.round(nowMs / 1000 - progress.started_at))
  const mins = Math.floor(seconds / 60)
  const elapsed = mins > 0 ? `${mins} phút ${seconds % 60} giây` : `${seconds} giây`
  return `${progress.message} · đã ${elapsed}`
}

export const EXPECTED_EXECUTORS = ['script', 'clip', 'voice', 'assemble']

export interface BackendMeta { executors: string[]; gated_steps?: string[]; features?: string[] }

export function backendMismatch(meta: BackendMeta | null): string | null {
  const fix = 'Khởi động lại Backend để nạp bản Chiến dịch AI v4 mới nhất.'
  if (!meta) return `Backend đang chạy là bản cũ (chưa có /api/campaigns/meta). ${fix}`
  const missingExec = EXPECTED_EXECUTORS.filter(k => !meta.executors.includes(k))
  const missingV4 = Array.isArray(meta.features) && !meta.features.includes('v4')
  if (!missingExec.length && !missingV4) return null
  const parts = [
    missingExec.length ? `thiếu bước chạy: ${missingExec.join(', ')}` : '',
    missingV4 ? 'chưa có tính năng Chiến dịch AI v4' : '',
  ].filter(Boolean)
  return `Backend đang chạy là bản cũ (${parts.join('; ')}). ${fix}`
}
