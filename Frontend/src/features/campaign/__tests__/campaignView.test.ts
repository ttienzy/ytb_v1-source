import assert from 'node:assert/strict'
import test from 'node:test'
import {
  adaptScriptDoc,
  backendMismatch,
  bundleMembers,
  countSyllables,
  describeElement,
  elementLabel,
  errorMessage,
  estimateChainCredits,
  estimateSegmentCredits,
  factoryStageMeta,
  formatTime,
  httpErrorMessage,
  initialWizardStep,
  isBoardItemActive,
  isRunning,
  maxSyllables,
  nothingToRunMessage,
  planBlocker,
  planSummary,
  progressText,
  reasonText,
  resolveStrategyDurations,
  runStateBadge,
} from '../services/campaignView.ts'
import type { BlockView, CampaignState, ElementState, Plan } from '../types.ts'

const el = (over: Partial<ElementState> = {}): ElementState => ({
  step_key: 'clip', element_key: 'seg:1', state: 'fresh', reasons: [], blockers: [], selected_artifact_id: null,
  fingerprint: null, cached_artifact_id: null, pinned: false, stale: false, gate: null, active_run: null,
  last_run: null, ...over,
})

const block = (n: number, steps: { key: string; elements: ElementState[] }[]): BlockView => ({
  block: n, title: 'x', state: 'fresh',
  steps: steps.map(s => ({
    ...s, title: s.key, kind: 'compute', lane: 'local', paid: false, gate: false,
    advisory: false, map: false, params: {},
  })),
})

test('describeElement explains v4 states and sequential blockers in Vietnamese', () => {
  const b = describeElement(el({ state: 'stale', stale: true, reasons: ['prompt', 'inputs.product_assets'] }))
  assert.equal(b.label, 'Đầu vào đã đổi')
  assert.equal(b.hint, 'Đổi: prompt, ảnh sản phẩm')
  assert.equal(reasonText('inputs.prev_clip[seg:1]'), 'frame cuối của Đoạn 1')
  assert.equal(describeElement(el({ state: 'missing' })).label, 'Chưa tạo')
  assert.equal(describeElement(el({ state: 'pinned' })).label, 'Đã khóa / Clip thật')
  assert.equal(describeElement(el({ active_run: 'r1' })).tone, 'info')
  assert.equal(describeElement(undefined).label, 'Chưa có')

  const blocked = describeElement(el({
    state: 'blocked',
    blockers: [{ dep: 'prev:clip:seg:1', reason: 'Cần tạo xong seg:1 trước' }],
  }))
  assert.equal(blocked.label, 'Chờ đoạn trước')
  assert.match(blocked.hint ?? '', /Đoạn 1/)
})

test('Flow Omni 1.2 credit estimator and strategy duration presets', () => {
  assert.equal(estimateSegmentCredits(10, 'draft'), 10)
  assert.equal(estimateSegmentCredits(15, 'draft'), 20)
  assert.equal(estimateSegmentCredits(10, 'final'), 30)
  assert.equal(estimateSegmentCredits(15, 'final'), 60)
  assert.equal(estimateChainCredits([15, 15], 'draft'), 40)
  assert.equal(estimateChainCredits([15, 15], 'final'), 120)
  assert.deepEqual(resolveStrategyDurations({}), [15])
  assert.deepEqual(resolveStrategyDurations({ duration_preset: '20s' }), [10, 10])
  assert.deepEqual(resolveStrategyDurations({ duration_preset: '30s' }), [15, 15])
  assert.deepEqual(resolveStrategyDurations({ duration_preset: 'custom', custom_segments: [8, 12, 20] }), [8, 12, 15])
})

test('sổ chạy: giờ backend (UTC, không kèm múi giờ) hiện theo giờ máy', () => {
  const expected = new Date('2026-12-07T13:40:09Z').toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  assert.equal(formatTime('2026-12-07 13:40:09'), expected)
  assert.equal(formatTime(null), '')
})

test('planSummary formats LLM and Flow credits cleanly', () => {
  const plan = { images: 0, llm_calls: 1, total_credit: 60, estimated_credit: 60, unknown_cost_items: 0, runnable: 2 } as Plan
  assert.equal(planSummary(plan), 'Sẽ chạy: 1 lượt AI viết · khoảng 60 credit Flow')
  assert.equal(planSummary({ ...plan, runnable: 0 }), 'Không có gì cần chạy')
  assert.equal(planSummary(null), '')
})

test('bundleMembers keeps order and role', () => {
  const members = bundleMembers({ meta: { members: [{ artifact_id: 'a', role: 'main' }, { artifact_id: 'b' }] } } as any)
  assert.deepEqual(members, [{ artifact_id: 'a', role: 'main' }, { artifact_id: 'b', role: '' }])
  assert.deepEqual(bundleMembers(undefined), [])
})

test('misc helpers and httpErrorMessage', () => {
  assert.equal(elementLabel('seg:2'), 'Đoạn 2')
  assert.equal(errorMessage(new Error('hỏng')), 'hỏng')
  assert.equal(errorMessage(42), 'Có lỗi không xác định.')
  assert.equal(runStateBadge('unknown').tone, 'warn')
  assert.equal(runStateBadge('done').label, 'Xong')
  assert.match(httpErrorMessage(404, 'Not Found', 'tải preset'), /khởi động lại Backend/)
  assert.equal(httpErrorMessage(400, 'Chưa có ảnh sản phẩm.', 'x'), 'Chưa có ảnh sản phẩm.')
  assert.equal(countSyllables('Sữa tắm cánh hoa lưu hương cả ngày'), 8)
  assert.equal(maxSyllables(15), 64)
})

test('progressText shows phase and elapsed seconds', () => {
  assert.equal(progressText(null), '')
  assert.equal(progressText({ message: 'Đang tạo Đoạn 1…', started_at: 1000 }, 1042_000), 'Đang tạo Đoạn 1… · đã 42 giây')
  assert.equal(progressText({ message: 'Flow', started_at: 1000 }, 1125_000), 'Flow · đã 2 phút 5 giây')
})

test('isRunning trusts both active_exec and active_run', () => {
  const idle = { active_exec: null, blocks: [block(2, [{ key: 'clip', elements: [el()] }])] }
  assert.equal(isRunning(idle), false)
  assert.equal(isRunning({ ...idle, active_exec: 'e1' }), true)
  assert.equal(isRunning({ active_exec: null, blocks: [block(2, [{ key: 'clip', elements: [el({ active_run: 'r1' })] }])] }), true)
  assert.equal(isRunning(null), false)
})

test('backendMismatch validates v4 executors and features', () => {
  assert.equal(backendMismatch({ executors: ['script', 'clip', 'voice', 'assemble'], features: ['v4'] }), null)
  assert.match(backendMismatch({ executors: ['script'], features: ['v3'] }) ?? '', /thiếu bước chạy: clip, voice, assemble/)
  assert.match(backendMismatch({ executors: ['script', 'clip', 'voice', 'assemble'], features: ['v3'] }) ?? '', /v4/)
  assert.match(backendMismatch(null) ?? '', /bản cũ/)
})

test('planBlocker and nothingToRunMessage', () => {
  const item = (element_key: string, action: string, reason: string) => ({
    step_key: 'clip', element_key, action, reason, fingerprint: null, lane: 'flow', credit: 0, images: 0, llm_calls: 0, estimate: false, blockers: [],
  })
  const plan = {
    items: [item('seg:2', 'blocked', 'Cần tạo xong seg:1 trước')],
    total_credit: 0, unknown_cost_items: 0, images: 0, llm_calls: 0, credit_cap: null, spent_credit: 0, over_budget: false, needs_confirm: false, runnable: 0,
  } as Plan
  assert.equal(planBlocker(plan, 'clip', 'seg:2')?.action, 'blocked')
  assert.equal(nothingToRunMessage(plan, 'clip'), 'Chưa chạy được (Cần tạo xong seg:1 trước).')
})

test('adaptScriptDoc normalizes v4 multi-segment scripts cleanly', () => {
  assert.equal(adaptScriptDoc(null), null)
  assert.equal(adaptScriptDoc({ items: [] }), null)
  const doc = adaptScriptDoc({
    angle_id: 'product_showcase',
    hook: { type: 'visual_wow', on_screen_text: 'Bọt mịn cánh hoa thật!' },
    caption: 'Sữa tắm cánh hoa Weilaiya',
    hashtags: ['#weilaiya'],
    cta: 'Bấm giỏ hàng ngay',
    items: [
      { key: 'seg:1', title: 'Đoạn 1', duration: 15, visual_prompt: '[0-15s] Hero shot', summary_vi: 'Cận cảnh chai' },
      { key: 'seg:2', duration: 10, beats: ['[0-10s] Pouring gel'] },
    ],
  })
  assert.ok(doc)
  assert.equal(doc!.chained, true)
  assert.equal(doc!.total_seconds, 25)
  assert.equal(doc!.items[0].continuation, false)
  assert.equal(doc!.items[1].continuation, true)
  assert.equal(doc!.items[1].visual_prompt, '[0-10s] Pouring gel')
})

test('initialWizardStep picks right starting step', () => {
  const mkState = (hasProd: boolean, clipSelected: boolean): CampaignState => ({
    campaign: null, tier: 'final', spent_credit: 0, active_exec: null,
    blocks: [
      block(1, [{ key: 'product_assets', elements: [el({ step_key: 'product_assets', element_key: '', selected_artifact_id: hasProd ? 'p1' : null })] }]),
      block(2, [{ key: 'clip', elements: [el({ step_key: 'clip', element_key: 'seg:1', selected_artifact_id: clipSelected ? 'v1' : null })] }]),
    ],
  })
  assert.equal(initialWizardStep(mkState(false, false)), 1)
  assert.equal(initialWizardStep(mkState(true, false)), 2)
  assert.equal(initialWizardStep(mkState(true, true)), 3)
})

test('factoryStageMeta maps conveyor stations and review_clips gate accurately', () => {
  const review = factoryStageMeta({ stage: 'review_clips', product_count: 2, has_script: true, clips_done: 1, clips_total: 1, has_final: false })
  assert.equal(review.label, 'Chờ duyệt clip')
  assert.equal(review.tone, 'warn')
  assert.equal(review.stations.assets, 'done')
  assert.equal(review.stations.script, 'done')
  assert.equal(review.stations.flow, 'warn')
  assert.equal(review.stations.assemble, 'idle')

  const queued = factoryStageMeta({ stage: 'queued_flow', product_count: 1, has_script: true, clips_done: 0, clips_total: 2, has_final: false })
  assert.equal(queued.busy, true)
  assert.equal(queued.stations.flow, 'active')
  assert.equal(isBoardItemActive('queued_flow'), true)
  assert.equal(isBoardItemActive('analyzing'), true)
  assert.equal(isBoardItemActive('review_clips'), false)
  assert.equal(isBoardItemActive('ready'), false)
})
