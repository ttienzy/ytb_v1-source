import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { flowState, isChainingBusy, nextTab, restoreTab, runLabel } from '../services/canvasHeader.ts'
import { SUPPORTED_WORKFLOW_START_TYPES } from '../services/workflowGraph.ts'

test('nhớ tab cuối, giá trị lạ về tab đầu', () => {
  assert.equal(restoreTab('motion'), 'motion')
  assert.equal(restoreTab('tab-da-bo'), 'chaining')
  assert.equal(restoreTab(null), 'chaining')
})

test('phím mũi tên chạy vòng trong hàng tab', () => {
  assert.equal(nextTab('muse', 'ArrowRight'), 'chaining')
  assert.equal(nextTab('chaining', 'ArrowLeft'), 'muse')
  assert.equal(nextTab('motion', 'a'), null)
})

test('mọi loại node chính đều có nhãn nút nói rõ việc, không hứa tạo video', () => {
  for (const type of SUPPORTED_WORKFLOW_START_TYPES) {
    assert.notEqual(runLabel(type), 'Chạy', `${type} chưa có nhãn`)
    assert.doesNotMatch(runLabel(type), /tạo video|render/i)
  }
})

test('đang bận: nhận ra cả clip đang render bên trong node', () => {
  assert.equal(isChainingBusy([{ data: {} }, { data: { scenes: [{ isRendering: false }] } }]), false)
  assert.equal(isChainingBusy([{ data: { isGenerating: true } }]), true)
  assert.equal(isChainingBusy([{ data: { scenes: [{}, { isRendering: true }] } }]), true)
})

test('không hỏi được backend khác với Flow chưa kết nối', () => {
  const st = (bridge_running: boolean, connected: boolean) => ({ bridge_running, extension: { connected } })
  assert.equal(flowState(null, false), 'checking')
  assert.equal(flowState(null, true), 'unknown')
  assert.equal(flowState(st(true, true), false), 'ready')
  assert.equal(flowState(st(true, false), false), 'off')
})

test('Canvas AI và Motion Control được giữ sống khi chuyển trang / chuyển tab', () => {
  // Đã xảy ra 2026-12-07: hai chỗ này bị gỡ khi chuyển đi -> mất ảnh, kịch bản, clip; lượt Motion vẫn gửi job tốn credit mà không thấy.
  const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')
  assert.match(read('../../../App.tsx'), /<KeepAlive active=\{activePage === 'Canvas AI'\}/, 'App.tsx: bọc WorkflowPage bằng <KeepAlive>, đừng render theo điều kiện')
  const page = read('../WorkflowPage.tsx')
  assert.match(page, /<KeepAlive active=\{active && activeTab === 'motion'\}/, 'WorkflowPage.tsx: bọc MotionControlWorkspace bằng <KeepAlive>')
  // Canvas bị ẩn vẫn nghe phím trên document: phải tắt phím khi không hiện, nếu không Delete ở trang khác xóa node đang ẩn.
  const motion = read('../components/MotionControlWorkspace.tsx')
  for (const key of ['deleteKeyCode', 'selectionKeyCode', 'panActivationKeyCode', 'multiSelectionKeyCode', 'zoomActivationKeyCode']) {
    assert.match(motion, new RegExp(`${key}=\\{active \\?`), `MotionControlWorkspace: ${key} phải là null khi tab bị ẩn`)
  }
})
