// Logic THUẦN của thanh đầu Canvas AI (node:test nạp trực tiếp).
import type { Node } from '@xyflow/react'

export const CANVAS_TABS = ['chaining', 'motion', 'muse'] as const
export type CanvasTabId = (typeof CANVAS_TABS)[number]
export const CANVAS_TAB_KEY = 'canvas_ai_tab'

/** Tab đã nhớ; giá trị lạ (bản cũ / bị sửa) thì về tab đầu. */
export function restoreTab(saved: string | null): CanvasTabId {
  return CANVAS_TABS.find((t) => t === saved) ?? 'chaining'
}

/** Phím mũi tên trong hàng tab. */
export function nextTab(current: CanvasTabId, key: string): CanvasTabId | null {
  const i = CANVAS_TABS.indexOf(current)
  const n = CANVAS_TABS.length
  if (key === 'ArrowRight') return CANVAS_TABS[(i + 1) % n]
  if (key === 'ArrowLeft') return CANVAS_TABS[(i - 1 + n) % n]
  if (key === 'Home') return CANVAS_TABS[0]
  if (key === 'End') return CANVAS_TABS[n - 1]
  return null
}

/** Nút chính nói đúng việc sẽ làm. Chạy sơ đồ KHÔNG gửi lệnh tạo video (xem workflowRunner.ts). */
export function runLabel(startType: string | undefined): string {
  switch (startType) {
    case 'productAssets':
    case 'geminiAnalysis':
      return 'Phân tích và viết kịch bản'
    case 'characterScene':
    case 'gptScript':
      return 'Viết kịch bản'
    case 'veoFlowStudio':
      return 'Xếp kịch bản vào clip'
    default:
      return 'Chạy'
  }
}

/** Sơ đồ Kịch Bản Liên Hoàn đang có việc chạy (phân tích, viết, render, ghép). */
export function isChainingBusy(nodes: Pick<Node, 'data'>[]): boolean {
  return nodes.some(({ data }) => {
    if (data.isAnalyzing || data.isGenerating || data.isRendering || data.isExporting) return true
    return Array.isArray(data.scenes) && data.scenes.some((s: { isRendering?: boolean }) => Boolean(s?.isRendering))
  })
}

export type FlowState = 'checking' | 'ready' | 'off' | 'unknown'

/** `unknown` = không hỏi được backend; KHÁC với `off` = hỏi được và Flow chưa kết nối. */
export function flowState(status: { bridge_running: boolean; extension: { connected: boolean } } | null, failed: boolean): FlowState {
  if (failed) return 'unknown'
  if (!status) return 'checking'
  return status.bridge_running && status.extension.connected ? 'ready' : 'off'
}
