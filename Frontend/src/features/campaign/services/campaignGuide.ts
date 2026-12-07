/**
 * Dẫn đường trong một chiến dịch: còn việc gì, việc nào tiếp theo, từng mục đang ở đâu.
 * Hàm thuần, suy ra từ trạng thái backend trả về; không lưu cờ riêng.
 */
import type { CampaignState, ElementState, StepView } from '../types.ts'
import { depName, sceneItems } from './campaignView.ts'

export type StageId = 1 | 2 | 3
export type SectionId = 'product' | 'strategy' | 'cast' | 'scenes' | 'anchors' | 'script' | 'clips' | 'final'

export interface SectionDef {
  id: SectionId
  stage: StageId
  title: string
  /** Bước quyết định mục này xong hay chưa, và các bước phụ chỉ để biết mục có đang chạy không. */
  steps: string[]
  extraSteps?: string[]
}

export const SECTIONS: SectionDef[] = [
  { id: 'product', stage: 1, title: 'Sản phẩm', steps: ['garment_source', 'fact_sheet'] },
  { id: 'strategy', stage: 1, title: 'Brief và kiểu video', steps: ['format'], extraSteps: ['brief'] },
  { id: 'cast', stage: 2, title: 'Nhân vật', steps: ['cast', 'cast_sheet'], extraSteps: ['cast_profile'] },
  { id: 'scenes', stage: 2, title: 'Cảnh quay', steps: ['scene_set'], extraSteps: ['style', 'scene_plate'] },
  { id: 'anchors', stage: 2, title: 'Khung chốt cảnh', steps: ['scene_anchor'] },
  { id: 'script', stage: 2, title: 'Kịch bản', steps: ['script'] },
  { id: 'clips', stage: 3, title: 'Clip', steps: ['clip'] },
  { id: 'final', stage: 3, title: 'Ghép và xuất', steps: ['assemble'], extraSteps: ['voice', 'export_pack'] },
]
export const STAGES: { id: StageId; title: string }[] = [
  { id: 1, title: 'Sản phẩm' },
  { id: 2, title: 'Nhân vật và kịch bản' },
  { id: 3, title: 'Clip và video' },
]

export const sectionDef = (id: SectionId): SectionDef => SECTIONS.find(s => s.id === id)!
export const sectionsOf = (stage: StageId): SectionDef[] => SECTIONS.filter(s => s.stage === stage)

/**
 * check    phải kiểm tra trước khi làm gì khác (lệnh có thể đã tốn credit)
 * do       việc còn thiếu
 * approve  chờ bạn duyệt
 * redo     kết quả vẫn dùng được nhưng đầu vào đã đổi: làm lại hay không tùy bạn
 */
export type TaskKind = 'check' | 'do' | 'approve' | 'redo'
export interface GuideTask { section: SectionId; stage: StageId; kind: TaskKind; text: string }

type GuideState = Pick<CampaignState, 'blocks' | 'active_exec'>

const stepOf = (state: GuideState, key: string): StepView | undefined => state.blocks.flatMap(b => b.steps).find(s => s.key === key)
const elementsOf = (state: GuideState, key: string): ElementState[] => stepOf(state, key)?.elements ?? []
/** Khác mỗi độ phân giải đang xem (360p/720p) thì không phải "đầu vào đã đổi". */
const reallyStale = (e: ElementState): boolean => e.state === 'stale' && !(e.reasons.length === 1 && e.reasons[0] === 'tier')
const failed = (els: ElementState[]): string => (els.some(e => e.last_run?.state === 'error') ? ' (lần trước lỗi)' : '')
const num = (n: number, total: number): string => (total > 1 || n > 1 ? `${n} ` : '')

export function pendingTasks(state: GuideState): GuideTask[] {
  const out: GuideTask[] = []
  const add = (section: SectionId, kind: TaskKind, text: string) => out.push({ section, stage: sectionDef(section).stage, kind, text })

  /** Bước tạo ảnh/clip có cổng duyệt; trả các việc còn lại của bước đó. */
  const gated = (section: SectionId, key: string, noun: string, makeNote = '') => {
    const els = elementsOf(state, key)
    const pick = (fn: (e: ElementState) => boolean) => els.filter(e => !e.active_run && fn(e))
    const n = (list: ElementState[]) => num(list.length, els.length)
    const unknown = pick(e => e.last_run?.state === 'unknown')
    if (unknown.length) add(section, 'check', `Kiểm tra ${n(unknown)}${noun} chưa rõ kết quả trong Flow, đừng gửi lại`)
    const known = (e: ElementState) => e.last_run?.state !== 'unknown'
    const missing = pick(e => known(e) && e.state === 'missing')
    if (missing.length) add(section, 'do', `Tạo ${n(missing)}${noun}${makeNote}${failed(missing)}`)
    const rejected = pick(e => known(e) && e.gate === 'rejected' && e.state !== 'missing')
    if (rejected.length) add(section, 'do', `Tạo lại ${n(rejected)}${noun} đã từ chối${makeNote}`)
    const waiting = pick(e => known(e) && e.gate === 'need_approval' && !!e.selected_artifact_id)
    if (waiting.length) add(section, 'approve', `Duyệt ${n(waiting)}${noun}`)
    const stale = pick(e => known(e) && e.gate !== 'rejected' && e.gate !== 'need_approval' && reallyStale(e))
    if (stale.length) add(section, 'redo', `${n(stale)}${noun} dùng đầu vào cũ`.replace(/^./, c => c.toUpperCase()))
  }
  const single = (section: SectionId, key: string, make: string, redo: string) => {
    const el = elementsOf(state, key)[0]
    if (!el || el.active_run) return
    if (el.state === 'missing') add(section, 'do', `${make}${failed([el])}`)
    else if (reallyStale(el)) add(section, 'redo', redo)
  }

  if (elementsOf(state, 'garment_source')[0]?.state === 'missing') add('product', 'do', 'Tải ảnh sản phẩm rồi bấm Lưu ảnh')
  single('product', 'fact_sheet', 'Phân tích ảnh áo bằng Gemini', 'Hồ sơ áo dùng ảnh cũ')
  if (stepOf(state, 'format') && !stepOf(state, 'format')!.params.format_id) add('strategy', 'do', 'Chọn kiểu video')

  if (elementsOf(state, 'cast')[0]?.state === 'missing') add('cast', 'do', 'Chọn ảnh nhân vật rồi bấm Lưu ảnh')
  gated('cast', 'cast_sheet', 'ảnh mẫu nhân vật')
  if (stepOf(state, 'scene_set') && sceneItems(stepOf(state, 'scene_set')!.params).length === 0) add('scenes', 'do', 'Thêm cảnh quay')
  gated('anchors', 'scene_anchor', 'khung chốt cảnh')
  single('script', 'script', 'Viết kịch bản', 'Kịch bản dùng đầu vào cũ')

  gated('clips', 'clip', 'clip', ' (tốn credit Flow)')
  const assemble = elementsOf(state, 'assemble')[0]
  const onlyVoiceMissing = assemble?.state === 'blocked' && assemble.blockers.length > 0 && assemble.blockers.every(b => b.dep === 'voice')
  if (onlyVoiceMissing && !assemble.active_run && !elementsOf(state, 'voice')[0]?.active_run) {
    add('final', 'do', stepOf(state, 'voice')?.params.voice_id ? 'Đọc lời thoại' : 'Chọn giọng đọc, hoặc chuyển sang chế độ không lời')
  } else single('final', 'assemble', 'Ghép video hoàn chỉnh', 'Video dùng clip hoặc tùy chọn cũ')
  return out
}

/** Việc nên làm ngay: kiểm tra lệnh mơ hồ trước, rồi việc còn thiếu / chờ duyệt theo thứ tự. "Làm lại" không chặn ai nên không tính. */
export function nextTask(tasks: GuideTask[]): GuideTask | null {
  return tasks.find(t => t.kind === 'check') ?? tasks.find(t => t.kind !== 'redo') ?? null
}

/** Các mục đang có việc chạy thật (không tính "cả chiến dịch đang bận"). */
export function runningSections(state: GuideState): SectionDef[] {
  return SECTIONS.filter(def => [...def.steps, ...(def.extraSteps ?? [])].some(k => elementsOf(state, k).some(e => !!e.active_run)))
}

// ── trạng thái từng mục / từng chặng ─────────────────────────────────────────
export type SectionTone = 'run' | 'check' | 'do' | 'approve' | 'redo' | 'wait' | 'done'
export interface SectionStatus { tone: SectionTone; text: string }

function doneText(state: GuideState, id: SectionId, formatName: string): string {
  const approved = (key: string) => elementsOf(state, key).filter(e => e.gate === 'approved').length
  switch (id) {
    case 'product': return 'Đã có hồ sơ áo'
    case 'strategy': return formatName || 'Đã chọn kiểu video'
    case 'cast': return 'Đã duyệt ảnh mẫu'
    case 'scenes': return sceneItems(stepOf(state, 'scene_set')?.params).map((s, i) => s.name || `Cảnh ${i + 1}`).join(', ')
    case 'anchors': return `${approved('scene_anchor')} cảnh đã duyệt`
    case 'script': return 'Đã viết'
    case 'clips': return `${approved('clip')} clip đã duyệt`
    case 'final': return 'Đã ghép video'
  }
}

export function sectionStatus(state: GuideState, id: SectionId, tasks: GuideTask[], formatName = ''): SectionStatus {
  if (runningSections(state).some(s => s.id === id)) return { tone: 'run', text: 'Đang chạy' }
  const mine = tasks.filter(t => t.section === id)
  const task = nextTask(mine) ?? mine[0]
  if (task) return { tone: task.kind, text: task.text }
  const def = sectionDef(id)
  for (const key of def.steps) {
    const els = elementsOf(state, key)
    if (els.length === 0) return { tone: 'wait', text: key === 'scene_anchor' ? 'Chờ cảnh quay' : 'Chờ bước trước' }
    const blocked = els.find(e => e.state === 'blocked' && !e.selected_artifact_id)
    if (blocked) return { tone: 'wait', text: `Chờ ${[...new Set(blocked.blockers.map(b => depName(b.dep)))].join(', ') || 'bước trước'}` }
  }
  return { tone: 'done', text: doneText(state, id, formatName) }
}

const TONE_ORDER: SectionTone[] = ['run', 'check', 'approve', 'do', 'wait', 'redo', 'done']

export function stageStatus(state: GuideState, stage: StageId, tasks: GuideTask[]): SectionStatus {
  const all = sectionsOf(stage).map(s => sectionStatus(state, s.id, tasks))
  if (all.every(s => s.tone === 'done')) return { tone: 'done', text: 'Xong' }
  const run = all.find(s => s.tone === 'run')
  if (run) return run
  const next = nextTask(tasks.filter(t => t.stage === stage))
  if (next) return { tone: next.kind, text: next.text }
  return TONE_ORDER.map(tone => all.find(s => s.tone === tone)).find(Boolean)!
}

/** Mục nên mở sẵn khi vào một chặng: mục đang chạy, rồi mục có việc, rồi mục chưa xong, cuối cùng là mục chót. */
export function focusSection(state: GuideState, stage: StageId, tasks: GuideTask[]): SectionId {
  const mine = sectionsOf(stage)
  return runningSections(state).find(s => s.stage === stage)?.id
    ?? nextTask(tasks.filter(t => t.stage === stage))?.section
    ?? mine.find(s => sectionStatus(state, s.id, tasks).tone !== 'done')?.id
    ?? mine[mine.length - 1].id
}

/** Chặng nên mở khi vào chiến dịch lần đầu. */
export function focusStage(state: GuideState, tasks: GuideTask[]): StageId {
  return runningSections(state)[0]?.stage ?? nextTask(tasks)?.stage ?? 3
}
