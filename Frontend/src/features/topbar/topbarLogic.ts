// Logic THUẦN của thanh đầu app (node:test nạp trực tiếp).
import type { PageId } from '../../shared/navModel.ts'
import type { PublisherDailySummary } from '../monitor/types.ts'
import type { VeoBridgeStatus, VeoJobOut } from '../veo-studio/types.ts'

// ---------------------------------------------------------------- Mạng

/** ms của một lần đo, null = không tới được. */
export type Sample = number | null
export const SAMPLE_WINDOW = 3
export const FAIR_MS = 150
export const POOR_MS = 400

export function pushSample(history: Sample[], sample: Sample): Sample[] {
  return [...history, sample].slice(-SAMPLE_WINDOW)
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null
  const s = [...values].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2)
}

export type NetworkLevel = 'checking' | 'good' | 'fair' | 'poor' | 'no-flow' | 'offline'
export interface NetworkView {
  level: NetworkLevel
  ms: number | null
  /** Số vạch sóng sáng (0–3). */
  bars: 0 | 1 | 2 | 3
  text: string
}

/** `internetOk`: lần đo tới một nơi khác ngoài Flow, chỉ có ý nghĩa khi Flow không tới được. */
export function networkView(history: Sample[], online: boolean, internetOk: boolean): NetworkView {
  if (!online) return { level: 'offline', ms: null, bars: 0, text: 'Mất mạng' }
  if (history.length === 0) return { level: 'checking', ms: null, bars: 0, text: 'Đang đo' }
  // Rớt một lần chưa kết luận; hai lần liên tiếp (hoặc chưa đo được lần nào) mới báo.
  const recent = history.slice(-2)
  if (recent.every((s) => s === null)) {
    return internetOk
      ? { level: 'no-flow', ms: null, bars: 0, text: 'Không tới được Flow' }
      : { level: 'offline', ms: null, bars: 0, text: 'Mất mạng' }
  }
  const ms = median(history.filter((s): s is number => s !== null))!
  const level = ms < FAIR_MS ? 'good' : ms < POOR_MS ? 'fair' : 'poor'
  return { level, ms, bars: level === 'good' ? 3 : level === 'fair' ? 2 : 1, text: `${ms} ms` }
}

// ---------------------------------------------------------------- Flow

/** Trang cần Google Flow: mất kết nối ở đây mới tô đỏ, trang khác chỉ ghi chữ xám. */
export const FLOW_PAGES: readonly string[] = ['Canvas AI', 'Chiến dịch AI', 'Veo Studio'] satisfies PageId[]

export type FlowState = 'checking' | 'ready' | 'off' | 'unknown'

/** `unknown` = không hỏi được máy chủ nội bộ; KHÁC với `off` = hỏi được và Flow chưa kết nối. */
export function flowState(status: Pick<VeoBridgeStatus, 'bridge_running' | 'extension'> | null, failed: boolean): FlowState {
  if (failed) return 'unknown'
  if (!status) return 'checking'
  return status.bridge_running && status.extension?.connected ? 'ready' : 'off'
}

/**
 * Số dư hiện được, hoặc null. Backend ghi 0 khi CHƯA đọc được số dư (extension chưa mở hộp tài khoản), nên 0 không hiện
 * thành "0 credit". Nhiều tài khoản cùng có số dư thì không biết tài khoản nào đang dùng: xem trong bảng chi tiết.
 */
export function knownCredits(accounts: VeoBridgeStatus['accounts']): number | null {
  const known = accounts.map((a) => a.credits).filter((c): c is number => typeof c === 'number' && c > 0)
  return known.length === 1 ? known[0] : null
}

export function formatNumber(n: number): string {
  return new Intl.NumberFormat('vi-VN').format(n)
}

export function flowText(state: FlowState, credits: number | null): string {
  if (state === 'checking') return 'Đang kiểm tra Flow'
  if (state === 'unknown') return 'Đang nối lại máy chủ'
  if (state === 'off') return 'Flow chưa kết nối'
  return credits === null ? 'Flow sẵn sàng' : `Flow ${formatNumber(credits)} credit`
}

// ---------------------------------------------------------------- Việc đang chạy

export interface RunningTask {
  id: string
  title: string
  detail: string
  page: PageId
}

const STEP_TEXT: Record<string, string> = {
  pending: 'Chờ tới lượt',
  captcha: 'Chờ xác minh',
  submitting: 'Đang gửi lên Flow',
  generating: 'Flow đang tạo',
  downloading: 'Đang tải về',
}

function minutes(seconds: number): string {
  return seconds < 60 ? 'vừa bắt đầu' : `${Math.floor(seconds / 60)} phút`
}

function oneLine(text: string | null | undefined, max = 60): string {
  const s = (text ?? '').replace(/\s+/g, ' ').trim()
  const chars = [...s]
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : s
}

/** Thanh đầu có ở mọi trang nên dữ liệu thiếu / sai dạng không được làm sập app. */
export function asList<T>(value: unknown): T[] {
  return Array.isArray(value) ? value.filter((x) => x !== null && typeof x === 'object') : []
}

export function runningTasks(
  jobs: Pick<VeoJobOut, 'job_id' | 'status' | 'prompt' | 'created_at'>[],
  museStudio: { project_id: string; elapsed_seconds?: number }[],
  museCanvasRuns: number,
  now: number,
): RunningTask[] {
  return [
    ...jobs.map((j) => {
      const started = Date.parse(j.created_at)
      const elapsed = Number.isFinite(started) ? `, ${minutes((now - started) / 1000)}` : ''
      return { id: j.job_id, title: oneLine(j.prompt) || 'Video Flow', detail: `${STEP_TEXT[j.status] ?? 'Đang chạy'}${elapsed}`, page: 'Veo Studio' as const }
    }),
    ...museStudio.map((m) => ({ id: `muse-${m.project_id}`, title: 'Lượt gửi Muse Studio', detail: `Chờ Muse trả lời, ${minutes(m.elapsed_seconds ?? 0)}`, page: 'Muse Studio' as const })),
    ...(museCanvasRuns > 0
      ? [{ id: 'muse-canvas', title: `${museCanvasRuns} node Muse Canvas`, detail: 'Đang tạo ảnh hoặc viết kịch bản', page: 'Canvas AI' as const }]
      : []),
  ]
}

// ---------------------------------------------------------------- Kênh

export function channelNotice(s: PublisherDailySummary | null): { tone: 'bad' | 'warn' | 'ok'; text: string } | null {
  if (!s || s.total_channels === 0) return null
  if (s.unposted_count > 0) return { tone: 'bad', text: `${s.unposted_count} kênh chưa có bài` }
  if (s.warning_count > 0) return { tone: 'warn', text: `${s.warning_count} kênh sắp hết bài` }
  return { tone: 'ok', text: 'Các kênh đủ bài' }
}
