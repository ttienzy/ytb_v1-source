import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { SECTIONS, STAGES, focusSection, focusStage, nextTask, pendingTasks, runningSections, sectionStatus, stageStatus } from '../services/campaignGuide.ts'
import { blockersText, friendlyReason } from '../services/campaignView.ts'
import type { CampaignState, ElementState, StepView } from '../types.ts'

const el = (over: Partial<ElementState> = {}): ElementState => ({
  step_key: '', element_key: '', state: 'fresh', reasons: [], blockers: [], selected_artifact_id: 'a', fingerprint: null, cached_artifact_id: null,
  pinned: false, stale: false, gate: null, active_run: null, last_run: null, ...over,
})
const run = (state: string) => ({ id: 'r', state, error: '', attempt: 1, credit_actual: null, external_ref: '' })
const blocked = (...deps: string[]) => el({ state: 'blocked', selected_artifact_id: null, blockers: deps.map(dep => ({ dep, reason: 'chưa có kết quả' })) })
const missing = (over: Partial<ElementState> = {}) => el({ state: 'missing', selected_artifact_id: null, ...over })

/** Chiến dịch đã xong hết; `over` đổi từng bước. */
function campaign(over: Record<string, { elements?: ElementState[]; params?: Record<string, unknown> }> = {}): CampaignState {
  const base: Record<string, { elements: ElementState[]; params: Record<string, unknown> }> = {
    garment_source: { elements: [el()], params: {} }, fact_sheet: { elements: [el()], params: {} },
    cast: { elements: [el()], params: {} }, cast_profile: { elements: [el()], params: {} },
    cast_sheet: { elements: [el({ gate: 'approved' })], params: {} },
    scene_set: { elements: [el()], params: { items: [{ key: 'scene:1', name: 'Phố', place: 'x' }, { key: 'scene:2', name: 'Cafe', place: 'y' }] } },
    style: { elements: [el()], params: {} }, scene_plate: { elements: [missing({ element_key: 'scene:1' })], params: {} },
    brief: { elements: [el()], params: {} }, format: { elements: [el()], params: { format_id: 'fit_check' } }, script: { elements: [el()], params: {} },
    scene_anchor: { elements: [el({ element_key: 'scene:1', gate: 'approved' }), el({ element_key: 'scene:2', gate: 'approved' })], params: {} },
    clip: { elements: [1, 2, 3].map(i => el({ element_key: `shot:${i}`, gate: 'approved' })), params: {} },
    voice: { elements: [missing()], params: {} }, assemble: { elements: [el()], params: {} }, export_pack: { elements: [missing()], params: {} },
  }
  const steps = Object.entries(base).map(([key, v]) => ({ key, title: key, kind: 'compute', lane: '', paid: false, gate: false, advisory: false, map: false, ...v, ...over[key] }) as StepView)
  return { campaign: null, tier: 'draft', spent_credit: 0, active_exec: null, blocks: [{ block: 1, title: '', state: '', steps }] }
}
const texts = (s: CampaignState) => pendingTasks(s).map(t => t.text)

test('chiến dịch mới tinh: việc đầu tiên là tải ảnh sản phẩm, mở chặng 1', () => {
  const s = campaign({
    garment_source: { elements: [missing()] }, fact_sheet: { elements: [blocked('garment_source')] }, cast: { elements: [missing()] },
    cast_sheet: { elements: [blocked('garment_source', 'cast')] }, scene_set: { params: {} }, format: { params: {} }, script: { elements: [blocked('fact_sheet', 'cast_sheet')] },
    scene_anchor: { elements: [] }, clip: { elements: [blocked('script')] }, assemble: { elements: [blocked('clip', 'voice', 'script')] },
  })
  const tasks = pendingTasks(s)
  assert.equal(nextTask(tasks)?.text, 'Tải ảnh sản phẩm rồi bấm Lưu ảnh')
  assert.equal(focusStage(s, tasks), 1)
  assert.equal(focusSection(s, 1, tasks), 'product')
  assert.deepEqual(sectionStatus(s, 'script', tasks), { tone: 'wait', text: 'Chờ hồ sơ áo, ảnh mẫu nhân vật' })
  assert.equal(sectionStatus(s, 'clips', tasks).text, 'Chờ kịch bản')
  assert.equal(stageStatus(s, 3, tasks).tone, 'wait')
})

test('xong hết: không còn việc, mọi chặng báo xong', () => {
  const s = campaign()
  const tasks = pendingTasks(s)
  assert.deepEqual(tasks, [], 'ảnh bối cảnh, giọng đọc, gói đăng là tùy chọn, không được coi là việc còn thiếu')
  assert.equal(nextTask(tasks), null)
  for (const st of STAGES) assert.equal(stageStatus(s, st.id, tasks).text, 'Xong')
  assert.equal(sectionStatus(s, 'scenes', tasks).text, 'Phố, Cafe')
  assert.equal(sectionStatus(s, 'strategy', tasks, 'Fit check').text, 'Fit check')
  assert.equal(focusSection(s, 3, tasks), 'final')
})

test('đếm đúng số phải tạo / phải duyệt', () => {
  const s = campaign({ scene_anchor: { elements: [el({ element_key: 'scene:1', gate: 'need_approval' }), el({ element_key: 'scene:2', gate: 'need_approval' })] } })
  assert.equal(nextTask(pendingTasks(s))?.text, 'Duyệt 2 khung chốt cảnh')
  const c = campaign({ clip: { elements: [missing({ element_key: 'shot:1', last_run: run('error') }), el({ element_key: 'shot:2', gate: 'rejected' }), el({ element_key: 'shot:3', gate: 'approved' })] } })
  assert.deepEqual(texts(c), ['Tạo 1 clip (tốn credit Flow) (lần trước lỗi)', 'Tạo lại 1 clip đã từ chối (tốn credit Flow)'])
})

test('clip chưa rõ kết quả luôn đứng đầu và không bao giờ bị gợi ý "tạo" hay "làm lại"', () => {
  const s = campaign({
    garment_source: { elements: [missing()] },
    clip: { elements: [missing({ element_key: 'shot:1', last_run: run('unknown') }), el({ element_key: 'shot:2', state: 'stale', reasons: ['inputs.script'], last_run: run('unknown') })] },
  })
  const tasks = pendingTasks(s)
  assert.equal(nextTask(tasks)?.kind, 'check')
  assert.deepEqual(tasks.filter(t => t.section === 'clips').map(t => t.kind), ['check'])
})

test('đầu vào đã đổi: chỉ là gợi ý, không chặn "đã xong"; khác độ phân giải thì không tính', () => {
  const s = campaign({ clip: { elements: [el({ element_key: 'shot:1', gate: 'approved', state: 'stale', reasons: ['inputs.script'] }), el({ element_key: 'shot:2', gate: 'approved', state: 'stale', reasons: ['tier'] })] } })
  const tasks = pendingTasks(s)
  assert.deepEqual(tasks.map(t => [t.kind, t.text]), [['redo', '1 clip dùng đầu vào cũ']])
  assert.equal(nextTask(tasks), null)
})

test('chỉ thiếu giọng đọc: nói rõ phải chọn giọng thay vì "chờ bước trước"', () => {
  const b = { elements: [blocked('voice')] }
  assert.match(nextTask(pendingTasks(campaign({ assemble: b })))!.text, /Chọn giọng đọc/)
  assert.equal(nextTask(pendingTasks(campaign({ assemble: b, voice: { elements: [missing()], params: { voice_id: 'x' } } })))!.text, 'Đọc lời thoại')
})

test('đang chạy: chỉ mục có việc chạy thật mới báo đang chạy', () => {
  // Đã xảy ra 2026-12-07: đang ghép video mà thẻ Hồ sơ áo báo "Gemini đang phân tích…" vì chỉ nhìn active_exec.
  const s = { ...campaign({ assemble: { elements: [el({ active_run: 'r1' })] } }), active_exec: 'x' }
  const tasks = pendingTasks(s)
  assert.deepEqual(runningSections(s).map(x => x.id), ['final'])
  assert.equal(sectionStatus(s, 'product', tasks).tone, 'done')
  assert.equal(stageStatus(s, 3, tasks).tone, 'run')
  assert.equal(focusStage(s, tasks), 3)
})

test('các thẻ chỉ báo "đang…" theo việc của chính nó, không theo active_exec của cả chiến dịch', () => {
  for (const f of ['FactSheetPanel', 'PlanStepShell', 'CastSheetPanel', 'SceneAnchorPanel', 'ClipPanel', 'AssemblePanel']) {
    const code = readFileSync(new URL(`../components/${f}.tsx`, import.meta.url), 'utf8')
    assert.ok(!/\{running (\?|&&) (\(|<)/.test(code), `${f}: dùng runningHere để hiện "đang chạy"; running (cả chiến dịch bận) chỉ dùng để khóa nút`)
  }
})

test('thiếu đầu vào: chữ dễ hiểu, không lộ mã bước', () => {
  assert.equal(blockersText([{ dep: 'fact_sheet', reason: 'chưa có kết quả' }, { dep: 'cast_sheet', reason: 'chưa duyệt' }]), 'hồ sơ áo chưa có, ảnh mẫu nhân vật chưa duyệt')
  assert.equal(blockersText([{ dep: 'scene_anchor[scene:1]', reason: 'chưa duyệt' }]), 'khung chốt cảnh chưa duyệt')
  assert.equal(friendlyReason('voice: chưa có kết quả; scene_anchor[scene:1]: chưa duyệt'), 'giọng đọc chưa có; khung chốt cảnh chưa duyệt')
  assert.equal(friendlyReason('Chờ duyệt clip trước'), 'Chờ duyệt clip trước')
  assert.ok(SECTIONS.every(s => STAGES.some(st => st.id === s.stage)))
})
