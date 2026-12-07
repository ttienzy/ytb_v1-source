import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertCircle, CheckCircle2, Clock, Loader2, RefreshCw } from 'lucide-react'
import { API_URL } from '../../shared/constants'
import { openHelp } from '../help/openHelp'
import type { PublisherDailySummary } from '../monitor/types'
import { channelNotice, FLOW_PAGES, flowText, formatNumber, knownCredits, type NetworkLevel } from './topbarLogic'
import { useTopbarStatus } from './useTopbarStatus'
import { WifiIcon } from './WifiIcon'
import './topbar.css'

const LEVEL_NOTE: Record<NetworkLevel, string> = {
  checking: 'Đang đo độ trễ.',
  good: 'Mạng tốt.',
  fair: 'Mạng hơi chậm, thao tác với Flow có thể lâu hơn.',
  poor: 'Mạng chậm, dễ lỗi khi gửi video hoặc ảnh lên Flow.',
  'no-flow': 'Mạng vẫn chạy nhưng không tới được Google Flow.',
  offline: 'Máy không có mạng.',
}
const CHANNEL_ICON = { bad: AlertCircle, warn: Clock, ok: CheckCircle2 }

/** Nút trên thanh đầu, bấm mở bảng nhỏ bên dưới. */
function Popover({ className, label, title, trigger, children }: { className: string; label: string; title: string; trigger: ReactNode; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])
  return (
    <div className="tb-pop" ref={box}>
      <button type="button" className={`tb-chip ${className}`} aria-label={label} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {trigger}
      </button>
      {open && (
        <div className="tb-panel" role="dialog" aria-label={title}>
          <strong className="tb-panel-title">{title}</strong>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  )
}

/** undefined = chưa đo xong, null = không tới được. */
function ms(value: number | null | undefined): string {
  return typeof value === 'number' ? `${value} ms` : value === null ? 'không tới được' : 'đang đo…'
}

function NetworkDetail({ flowMs, backendMs, note }: { flowMs: number | null | undefined; backendMs: number | null; note: string }) {
  const [muse, setMuse] = useState<number | null | undefined>(undefined)
  useEffect(() => {
    let alive = true
    window.desktop?.probeNetwork?.(['muse']).then((r) => alive && setMuse(r.muse ?? null), () => alive && setMuse(null))
    return () => {
      alive = false
    }
  }, [])
  return (
    <>
      <p>{note}</p>
      <dl className="tb-rows">
        <div><dt>Google Flow</dt><dd>{ms(flowMs)}</dd></div>
        <div><dt>Meta Muse</dt><dd>{ms(muse)}</dd></div>
        <div><dt>Máy chủ nội bộ</dt><dd>{ms(backendMs)}</dd></div>
      </dl>
      <small>Độ trễ kết nối, đo 15 giây một lần. Không phải tốc độ tải lên.</small>
    </>
  )
}

interface TopbarProps {
  activePage: string
  onNavigate: (page: string) => void
  monitorSummary: PublisherDailySummary | null
  onOpenChannelHealth: () => void
  onOpenHelp: () => void
}

export function Topbar({ activePage, onNavigate, monitorSummary, onOpenChannelHealth, onOpenHelp }: TopbarProps) {
  const s = useTopbarStatus()
  const [refreshNote, setRefreshNote] = useState('')
  const notice = channelNotice(monitorSummary)
  const NoticeIcon = notice ? CHANNEL_ICON[notice.tone] : null
  const credits = knownCredits(s.accounts)
  const flowLabel = flowText(s.flow, credits)

  async function refreshCredits() {
    setRefreshNote('Đang nhờ extension đọc lại số dư…')
    try {
      const res = await fetch(`${API_URL}/api/veo/refresh-credits`, { method: 'POST' })
      if (!res.ok) throw new Error()
      setRefreshNote('Đã gửi yêu cầu, số dư sẽ cập nhật sau vài giây.')
      window.setTimeout(s.reload, 5000)
    } catch {
      setRefreshNote('Không gửi được yêu cầu. Thử lại sau.')
    }
  }

  return (
    <header className="topbar">
      <strong className="tb-title">{activePage}</strong>

      <div className="tb-items">
        {s.tasks.length > 0 && (
          <Popover
            className="is-tasks"
            label={`${s.tasks.length} việc đang chạy`}
            title="Đang chạy"
            trigger={<><Loader2 size={15} className="tb-spin" aria-hidden="true" /><span>{s.tasks.length} việc<em> đang chạy</em></span></>}
          >
            {(close) => (
              <ul className="tb-tasks">
                {s.tasks.map((task) => (
                  <li key={task.id}>
                    <div>
                      <b>{task.title}</b>
                      <small>{task.detail}</small>
                    </div>
                    <button
                      type="button"
                      className="tb-link"
                      onClick={() => {
                        close()
                        onNavigate(task.page)
                      }}
                    >
                      Mở {task.page}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </Popover>
        )}

        <Popover className={`is-${s.flow === 'off' && !FLOW_PAGES.includes(activePage) ? 'idle' : s.flow}`} label={flowLabel} title="Google Flow" trigger={<><i className="tb-dot" aria-hidden="true" /><span>{flowLabel}</span></>}>
          {(close) => (
            <>
              {s.flow === 'off' && (
                <>
                  <p>App chưa thấy extension Flow. Mở tab Google Flow đã đăng nhập trong Chrome và kiểm tra extension.</p>
                  <button
                    type="button"
                    className="tb-link"
                    onClick={() => {
                      close()
                      openHelp('Canvas AI', 'problems')
                    }}
                  >
                    Xem cách kết nối
                  </button>
                </>
              )}
              {s.flow === 'unknown' && <p>Máy chủ nội bộ của app chưa trả lời (có thể đang khởi động lại). App tự thử lại.</p>}
              {s.flow === 'checking' && <p>Đang kiểm tra…</p>}
              {s.flow === 'ready' && (
                <>
                  <dl className="tb-rows">
                    {s.accounts.map((a) => (
                      <div key={a.email}><dt title={a.email}>{a.email}</dt><dd>{a.credits ? `${formatNumber(a.credits)} credit` : 'chưa đọc được'}</dd></div>
                    ))}
                  </dl>
                  <small>{s.accounts.length === 0 ? 'Extension chưa gửi thông tin tài khoản.' : 'Số dư đọc được gần nhất, có thể cũ hơn số trên trang Flow.'}</small>
                  <button type="button" className="tb-link" disabled={s.flowBusy} onClick={() => void refreshCredits()}>
                    <RefreshCw size={13} aria-hidden="true" /> {s.flowBusy ? 'Đang có job Flow, chờ xong mới đọc lại' : 'Đọc lại số dư'}
                  </button>
                  {refreshNote && <small role="status">{refreshNote}</small>}
                </>
              )}
            </>
          )}
        </Popover>

        {s.network && (
          <Popover className={`is-net is-${s.network.level}`} label={`Mạng: ${s.network.text}`} title="Kết nối mạng" trigger={<><WifiIcon bars={s.network.bars} off={s.network.level === 'offline' || s.network.level === 'no-flow'} /><span>{s.network.text}</span></>}>
            {() => <NetworkDetail flowMs={s.network!.level === 'checking' ? undefined : s.network!.ms} backendMs={s.backendMs} note={LEVEL_NOTE[s.network!.level]} />}
          </Popover>
        )}

        {notice && NoticeIcon && (
          <button type="button" className={`tb-chip is-${notice.tone}`} onClick={onOpenChannelHealth} title="Xem tình trạng đăng bài của từng kênh">
            <NoticeIcon size={15} aria-hidden="true" />
            <span>{notice.text}</span>
          </button>
        )}

        <button type="button" className="help-button" onClick={onOpenHelp} aria-label="Mở hướng dẫn sử dụng" title="Mở hướng dẫn sử dụng (F1)">
          ?
        </button>
      </div>
    </header>
  )
}
