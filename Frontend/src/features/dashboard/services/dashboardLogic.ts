// Logic THUẦN của Dashboard (node:test nạp trực tiếp). Quy tắc chính: thiếu dữ liệu thì không được kết luận "ổn".
import type { CalendarEvent, ChannelDailyStatus, ChannelStatusType, PublisherDailySummary } from '../../monitor/types.ts'
import type { PageId } from '../../../shared/navModel.ts'
import type { ExportItem, Load } from '../types.ts'

const WEEKDAYS = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy']
/** Bài đăng lỗi cũ hơn số ngày này không còn là việc "cần xử lý hôm nay". */
export const FAILED_LOOKBACK_DAYS = 2

export const STATUS_LABEL: Record<ChannelStatusType, string> = {
  unposted: 'Chưa có bài',
  warning: 'Sắp hết bài',
  healthy: 'Đủ bài',
}
const STATUS_ORDER: Record<ChannelStatusType, number> = { unposted: 0, warning: 1, healthy: 2 }

export const PLATFORM_LABEL: Record<CalendarEvent['platform'], string> = {
  youtube: 'YouTube',
  tiktok: 'TikTok',
  facebook: 'Facebook',
  studio: 'Studio',
}

/** YouTube đăng ở trang riêng; TikTok và Facebook đều đăng qua Pippit. */
export function publishPage(platform: CalendarEvent['platform']): PageId {
  return platform === 'youtube' ? 'Lên lịch Youtube' : 'Lên lịch Pippit'
}

export function isoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
}

/** '2026-12-07' -> '7/12' */
export function shortDay(iso: string): string {
  const [, m, d] = iso.split('-')
  return `${Number(d)}/${Number(m)}`
}

// ---------------------------------------------------------------- Kênh

export function sortChannels(channels: ChannelDailyStatus[]): ChannelDailyStatus[] {
  return [...channels].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status])
}

/** today_count của backend gồm cả bài hẹn lát nữa mới lên, nên không được ghi là "đã đăng". */
export function channelLine(ch: ChannelDailyStatus): string {
  const today = ch.today_count > 0 ? `Hôm nay có ${ch.today_count} bài` : 'Hôm nay chưa có bài'
  if (ch.status === 'warning') return `${today}, chưa xếp bài cho ngày sau`
  return ch.buffer_days > 0 ? `${today}, đã xếp bài cho ${ch.buffer_days} ngày` : today
}

export function summaryLine(s: PublisherDailySummary | null): string {
  if (!s || s.channels.length === 0) return ''
  const parts = [
    s.unposted_count > 0 ? `${s.unposted_count} chưa có bài` : '',
    s.warning_count > 0 ? `${s.warning_count} sắp hết bài` : '',
    s.healthy_count > 0 ? `${s.healthy_count} đủ bài` : '',
  ].filter(Boolean)
  return `${s.channels.length} kênh: ${parts.join(', ')}`
}

// ---------------------------------------------------------------- Việc cần xử lý

export interface TodoItem {
  id: string
  kind: 'failed' | 'unposted' | 'warning'
  title: string
  detail: string
  action: string
  page: PageId
}

/**
 * loading      đang tải lần đầu
 * error        không tải được trạng thái kênh: KHÔNG biết hôm nay ra sao
 * no-channels  chưa kết nối kênh nào
 * todo         có việc
 * unknown      phần tải được không có việc, nhưng còn phần chưa tải được / đã cũ
 * clear        tải đủ và không có việc — trạng thái DUY NHẤT được hiện màu xanh
 */
export type TodoKind = 'loading' | 'error' | 'no-channels' | 'todo' | 'unknown' | 'clear'

function failedTodos(events: CalendarEvent[], now: Date): TodoItem[] {
  const from = isoDay(addDays(now, -FAILED_LOOKBACK_DAYS))
  const today = isoDay(now)
  return events
    .filter((e) => e.status === 'failed' && e.date >= from)
    .map((e) => ({
      id: `failed-${e.id}`,
      kind: 'failed' as const,
      title: `${e.channel_name}: bài ${e.time}${e.date === today ? '' : ` ngày ${shortDay(e.date)}`} không đăng được`,
      // Backend gộp "đăng lỗi" và "đã hủy" thành failed, nên khi không có lý do thì không khẳng định là lỗi.
      detail: e.failed_reason || 'Đăng lỗi hoặc đã bị hủy, nền tảng không trả lý do',
      action: 'Xem lịch đăng',
      page: 'Lịch sử' as const,
    }))
}

function channelTodos(channels: ChannelDailyStatus[]): TodoItem[] {
  return sortChannels(channels)
    .filter((ch) => ch.status !== 'healthy')
    .map((ch, i) => ({
      id: `${ch.status}-${ch.platform}-${ch.channel_id}-${i}`,
      kind: ch.status as 'unposted' | 'warning',
      title: ch.status === 'unposted' ? `${ch.channel_name} chưa có bài hôm nay` : `${ch.channel_name} sắp hết bài`,
      detail: `${PLATFORM_LABEL[ch.platform]}. ${
        ch.status === 'warning'
          ? 'Chỉ có bài cho hôm nay'
          : ch.tomorrow_count > 0
            ? `Ngày mai đã có ${ch.tomorrow_count} bài`
            : 'Ngày mai cũng chưa có bài'
      }`,
      action: 'Lên lịch',
      page: publishPage(ch.platform),
    }))
}

export function todoView(
  monitor: Load<PublisherDailySummary>,
  calendar: Load<CalendarEvent[]>,
  now: Date,
): { kind: TodoKind; items: TodoItem[] } {
  const items = [...failedTodos(calendar.data ?? [], now), ...channelTodos(monitor.data?.channels ?? [])]
  let kind: TodoKind
  if (!monitor.data) kind = monitor.error ? 'error' : 'loading'
  else if (items.length > 0) kind = 'todo'
  else if (monitor.error || calendar.error) kind = 'unknown'
  else if (!calendar.data) kind = 'loading'
  else if (monitor.data.channels.length === 0) kind = 'no-channels'
  else kind = 'clear'
  return { kind, items }
}

// ---------------------------------------------------------------- Lịch 7 ngày tới

export interface DayPlan {
  date: string
  label: string
  /** Bài đã / sẽ lên sóng (không gồm bài lỗi). */
  posts: CalendarEvent[]
  failed: CalendarEvent[]
}

export function weekPlan(events: CalendarEvent[], now: Date): DayPlan[] {
  return Array.from({ length: 7 }, (_, i) => {
    const day = addDays(now, i)
    const date = isoDay(day)
    const ofDay = events.filter((e) => e.date === date).sort((a, b) => a.time.localeCompare(b.time))
    return {
      date,
      label: i === 0 ? 'Hôm nay' : i === 1 ? 'Ngày mai' : WEEKDAYS[day.getDay()],
      posts: ofDay.filter((e) => e.status !== 'failed'),
      failed: ofDay.filter((e) => e.status === 'failed'),
    }
  })
}

export function weekLine(week: DayPlan[]): string {
  const waiting = week.reduce((n, d) => n + d.posts.filter((e) => e.status !== 'published').length, 0)
  const failed = week.reduce((n, d) => n + d.failed.length, 0)
  return `${waiting} bài chờ đăng${failed > 0 ? `, ${failed} bài lỗi` : ''}`
}

// ---------------------------------------------------------------- Video đã tạo

export interface DayOutput {
  date: string
  label: string
  count: number
  sizeBytes: number
}

export function output7Days(items: ExportItem[], now: Date): DayOutput[] {
  const byDay = new Map<string, { count: number; sizeBytes: number }>()
  for (const it of items) {
    const d = new Date(it.createdAt)
    if (Number.isNaN(d.getTime())) continue
    const key = isoDay(d)
    const cur = byDay.get(key) ?? { count: 0, sizeBytes: 0 }
    byDay.set(key, { count: cur.count + 1, sizeBytes: cur.sizeBytes + it.sizeBytes })
  }
  return Array.from({ length: 7 }, (_, i) => {
    const date = isoDay(addDays(now, i - 6))
    return { date, label: i === 6 ? 'Hôm nay' : shortDay(date), ...(byDay.get(date) ?? { count: 0, sizeBytes: 0 }) }
  })
}

/** Ưu tiên video hoàn chỉnh; chưa có thì hiện clip lẻ. */
export function recentVideos(items: ExportItem[], max = 4): ExportItem[] {
  const finals = items.filter((it) => it.isFinal)
  return (finals.length > 0 ? finals : items).slice(0, max)
}
