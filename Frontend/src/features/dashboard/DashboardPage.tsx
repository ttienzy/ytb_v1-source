import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, RefreshCw } from 'lucide-react'
import { fetchCalendarEvents, getDailyPublishingSummary } from '../monitor/services/monitorApi'
import type { CalendarEvent, PublisherDailySummary } from '../monitor/types'
import { ChannelsPanel } from './components/ChannelsPanel'
import { OutputPanel } from './components/OutputPanel'
import { RecentVideosPanel } from './components/RecentVideosPanel'
import { TodoPanel } from './components/TodoPanel'
import { WeekPanel } from './components/WeekPanel'
import { fetchExports } from './services/dashboardApi'
import { summaryLine, todoView } from './services/dashboardLogic'
import type { ExportItem, Load } from './types'
import './DashboardPage.css'

/** Backend khởi động sau cửa sổ app (hoặc đang khởi động lại): tự tải lại phần bị lỗi (chỉ GET trên máy). */
const RETRY_MS = 8000

interface DashboardPageProps {
  setActivePage: (page: string) => void
  onOpenChannelHealth?: () => void
  monitorSummary?: PublisherDailySummary | null
}

const loadMonitor = (force: boolean) => getDailyPublishingSummary(force)
const loadCalendar = (force: boolean): Promise<CalendarEvent[]> => fetchCalendarEvents('all', force).then((r) => r.events ?? [])
const loadExports = (): Promise<ExportItem[]> => fetchExports()

/** Mỗi nguồn tải độc lập: nguồn chậm hoặc lỗi không kéo theo phần còn lại của trang. */
function useSource<T>(fetcher: (force: boolean) => Promise<T>, initial: T | null = null) {
  const [state, setState] = useState<Load<T>>({ data: initial, error: null, loading: true })
  const seq = useRef(0)
  const load = useCallback(async (force = false) => {
    const id = ++seq.current
    setState((s) => ({ ...s, loading: true }))
    try {
      const data = await fetcher(force)
      if (id === seq.current) setState({ data, error: null, loading: false })
    } catch (err) {
      if (id !== seq.current) return
      console.warn('[Dashboard] Không tải được dữ liệu:', err)
      // Giữ dữ liệu cũ (nếu có) nhưng vẫn báo lỗi.
      setState((s) => ({ ...s, error: err instanceof Error ? err.message : String(err), loading: false }))
    }
  }, [fetcher])
  const put = useCallback((data: T) => {
    seq.current += 1
    setState({ data, error: null, loading: false })
  }, [])
  return { state, load, put }
}

export function DashboardPage({ setActivePage, onOpenChannelHealth, monitorSummary }: DashboardPageProps) {
  const { state: monitor, load: reloadMonitor, put: putMonitor } = useSource<PublisherDailySummary>(loadMonitor, monitorSummary ?? null)
  const { state: calendar, load: reloadCalendar } = useSource<CalendarEvent[]>(loadCalendar)
  const { state: exports, load: reloadExports } = useSource<ExportItem[]>(loadExports)
  const [refreshing, setRefreshing] = useState(false)
  const refreshingRef = useRef(false)
  const now = new Date()

  useEffect(() => {
    void reloadMonitor()
    void reloadCalendar()
    void reloadExports()
  }, [reloadMonitor, reloadCalendar, reloadExports])

  // App.tsx tự tải lại trạng thái kênh mỗi phút: dùng chung để trang khớp với nhãn trên thanh đầu.
  useEffect(() => {
    if (monitorSummary && !refreshingRef.current) putMonitor(monitorSummary)
  }, [monitorSummary, putMonitor])

  const monitorFailed = monitor.error !== null
  const calendarFailed = calendar.error !== null
  const exportsFailed = exports.error !== null

  const retryFailed = useCallback(() => {
    if (monitorFailed) void reloadMonitor()
    if (calendarFailed) void reloadCalendar()
    if (exportsFailed) void reloadExports()
  }, [monitorFailed, calendarFailed, exportsFailed, reloadMonitor, reloadCalendar, reloadExports])

  useEffect(() => {
    if (!monitorFailed && !calendarFailed && !exportsFailed) return
    const timer = window.setInterval(retryFailed, RETRY_MS)
    return () => window.clearInterval(timer)
  }, [monitorFailed, calendarFailed, exportsFailed, retryFailed])

  async function refreshAll() {
    refreshingRef.current = true
    setRefreshing(true)
    await Promise.all([reloadMonitor(true), reloadCalendar(true), reloadExports()])
    refreshingRef.current = false
    setRefreshing(false)
  }

  const failedParts = [
    { failed: monitorFailed, stale: monitor.data !== null, name: 'trạng thái kênh' },
    { failed: calendarFailed, stale: calendar.data !== null, name: 'lịch đăng' },
    { failed: exportsFailed, stale: exports.data !== null, name: 'danh sách video' },
  ].filter((p) => p.failed)
  const todo = todoView(monitor, calendar, now)

  return (
    <div className="dsh">
      <header className="dsh-head">
        <div>
          <h1>Hôm nay, {now.toLocaleDateString('vi-VN', { weekday: 'long' }).toLowerCase()} {now.getDate()}/{now.getMonth() + 1}</h1>
          <p className="dsh-sub">{summaryLine(monitor.data)}</p>
        </div>
        <button type="button" className="dsh-btn" onClick={() => void refreshAll()} disabled={refreshing} title="Lấy dữ liệu mới nhất từ YouTube và Pippit">
          <RefreshCw size={14} className={refreshing ? 'spinning' : ''} aria-hidden="true" />
          {refreshing ? 'Đang làm mới…' : 'Làm mới'}
        </button>
      </header>

      {failedParts.length > 0 && (
        <div className="dsh-banner" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <span>
            Không tải được {failedParts.map((p) => p.name).join(', ')}.
            {failedParts.some((p) => p.stale) && ' Phần đang hiện là dữ liệu cũ.'} App đang tự thử lại.
          </span>
          <button type="button" className="dsh-btn" onClick={retryFailed}>
            Thử lại ngay
          </button>
        </div>
      )}

      <TodoPanel kind={todo.kind} items={todo.items} onNavigate={setActivePage} />

      <div className="dsh-grid">
        <WeekPanel calendar={calendar} now={now} onNavigate={setActivePage} />
        <RecentVideosPanel exports={exports} onNavigate={setActivePage} />
        <ChannelsPanel monitor={monitor} onOpenDetail={onOpenChannelHealth} />
        <OutputPanel exports={exports} now={now} />
      </div>
    </div>
  )
}
