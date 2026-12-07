import assert from 'node:assert/strict'
import { test } from 'node:test'
import { channelLine, output7Days, publishPage, recentVideos, STATUS_LABEL, summaryLine, todoView, weekLine, weekPlan } from './services/dashboardLogic.ts'
import type { Load, ExportItem } from './types.ts'
import type { CalendarEvent, ChannelDailyStatus, PublisherDailySummary } from '../monitor/types.ts'

const NOW = new Date(2026, 11, 7, 15, 0)

function channel(over: Partial<ChannelDailyStatus> = {}): ChannelDailyStatus {
  return { channel_id: 'c1', channel_name: 'Kênh A', platform: 'youtube', status: 'healthy', today_count: 2, tomorrow_count: 1, upcoming_total: 5, buffer_days: 4, ...over }
}
function summary(channels: ChannelDailyStatus[]): PublisherDailySummary {
  const n = (s: string) => channels.filter((c) => c.status === s).length
  return { date: '2026-12-07', total_channels: channels.length, unposted_count: n('unposted'), warning_count: n('warning'), healthy_count: n('healthy'), channels }
}
function event(over: Partial<CalendarEvent> = {}): CalendarEvent {
  return { id: 'e1', title: 'Video', platform: 'youtube', channel_name: 'Kênh A', date: '2026-12-07', time: '19:00', status: 'scheduled', ...over }
}
const ok = <T>(data: T): Load<T> => ({ data, error: null, loading: false })
const failed = <T>(data: T | null = null): Load<T> => ({ data, error: 'lỗi mạng', loading: false })
const pending = <T>(): Load<T> => ({ data: null, error: null, loading: true })
const good = summary([channel()])

test('chỉ báo "không có việc" (xanh) khi MỌI nguồn tải được và có kênh', () => {
  // Đã xảy ra 2026-12-07: API lỗi -> số 0 -> thẻ xanh "Tất cả các kênh đã đủ video hôm nay".
  const monitors = { ok: ok(good), empty: ok(summary([])), error: failed<PublisherDailySummary>(), stale: failed(good), pending: pending<PublisherDailySummary>() }
  const calendars = { ok: ok<CalendarEvent[]>([]), error: failed<CalendarEvent[]>(), stale: failed<CalendarEvent[]>([]), pending: pending<CalendarEvent[]>() }
  for (const [m, monitor] of Object.entries(monitors)) {
    for (const [c, calendar] of Object.entries(calendars)) {
      const { kind } = todoView(monitor, calendar, NOW)
      assert.equal(kind === 'clear', m === 'ok' && c === 'ok', `monitor=${m}, calendar=${c} -> ${kind}: thiếu dữ liệu thì không được kết luận là ổn`)
    }
  }
})

test('lỗi, chưa kết nối kênh và đang tải là ba trạng thái khác nhau', () => {
  assert.equal(todoView(failed(), ok([]), NOW).kind, 'error')
  assert.equal(todoView(ok(summary([])), ok([]), NOW).kind, 'no-channels')
  assert.equal(todoView(pending(), pending(), NOW).kind, 'loading')
})

test('kênh "warning" là việc cần xử lý, không phải đủ bài', () => {
  const { kind, items } = todoView(ok(summary([channel({ status: 'warning', buffer_days: 1 })])), ok([]), NOW)
  assert.equal(kind, 'todo')
  assert.equal(items[0].kind, 'warning')
  assert.notEqual(STATUS_LABEL.warning, STATUS_LABEL.healthy)
})

test('việc xếp theo mức gấp: bài lỗi, chưa có bài, sắp hết bài', () => {
  const chans = [channel(), channel({ channel_id: 'w', status: 'warning' }), channel({ channel_id: 'u', status: 'unposted', platform: 'tiktok' })]
  const { items } = todoView(ok(summary(chans)), ok([event({ status: 'failed', failed_reason: 'Token hết hạn' })]), NOW)
  assert.deepEqual(items.map((i) => i.kind), ['failed', 'unposted', 'warning'])
  assert.equal(items[0].detail, 'Token hết hạn')
  assert.equal(items[1].page, 'Lên lịch Pippit')
})

test('bài lỗi cũ không nằm mãi trong danh sách việc', () => {
  const at = (date: string) => todoView(ok(good), ok([event({ status: 'failed', date })]), NOW).items.length
  assert.equal(at('2026-12-05'), 1)
  assert.equal(at('2026-12-04'), 0)
})

test('bài lỗi không được đếm là bài chờ đăng', () => {
  const week = weekPlan([event(), event({ id: 'e2', status: 'failed' }), event({ id: 'e3', status: 'published', time: '08:00' })], NOW)
  assert.equal(week.length, 7)
  assert.deepEqual(week[0].posts.map((e) => e.id), ['e3', 'e1'])
  assert.equal(week[0].failed.length, 1)
  assert.equal(weekLine(week), '1 bài chờ đăng, 1 bài lỗi')
})

test('bài hẹn lát nữa không bị ghi là "đã đăng"', () => {
  assert.doesNotMatch(channelLine(channel({ today_count: 1 })), /đã đăng/i)
  assert.equal(channelLine(channel({ today_count: 0, buffer_days: 0, status: 'unposted' })), 'Hôm nay chưa có bài')
})

test('trang lên lịch đúng nền tảng', () => {
  assert.equal(publishPage('youtube'), 'Lên lịch Youtube')
  assert.equal(publishPage('tiktok'), 'Lên lịch Pippit')
  assert.equal(publishPage('facebook'), 'Lên lịch Pippit')
})

test('dòng tóm tắt bỏ mục bằng 0, rỗng khi chưa có dữ liệu', () => {
  assert.equal(summaryLine(good), '1 kênh: 1 đủ bài')
  assert.equal(summaryLine(null), '')
  assert.equal(summaryLine(summary([])), '')
})

test('sản lượng 7 ngày: đúng ngày, bỏ ngày hỏng; video gần đây ưu tiên bản hoàn chỉnh', () => {
  const item = (over: Partial<ExportItem>): ExportItem => ({ filename: 'a.mp4', sizeBytes: 10, createdAt: '2026-12-07T10:00:00', url: '', isFinal: true, ...over })
  const items = [item({}), item({ createdAt: 'hỏng' }), item({ createdAt: '2026-12-01T09:00:00', isFinal: false }), item({ createdAt: '2026-11-30T09:00:00' })]
  const days = output7Days(items, NOW)
  assert.deepEqual(days.map((d) => d.count), [1, 0, 0, 0, 0, 0, 1])
  assert.equal(days[6].label, 'Hôm nay')
  assert.equal(recentVideos(items).length, 3)
  assert.equal(recentVideos([item({ isFinal: false })]).length, 1)
})
