import { useState } from 'react'
import { Check, Plus, X } from 'lucide-react'
import type { CalendarEvent } from '../../monitor/types'
import type { Load } from '../types'
import { PLATFORM_LABEL, shortDay, weekLine, weekPlan } from '../services/dashboardLogic'

const VISIBLE = 5
const SHORT = { youtube: 'YT', tiktok: 'TT', facebook: 'FB', studio: 'ST' } as const
const STATE_TEXT = { scheduled: 'chờ đăng', draft: 'bản nháp', published: 'đã đăng', failed: 'đăng lỗi' } as const

function describe(ev: CalendarEvent): string {
  const reason = ev.status === 'failed' && ev.failed_reason ? `: ${ev.failed_reason}` : ''
  return `${ev.time} ${PLATFORM_LABEL[ev.platform]}, ${ev.channel_name}, ${STATE_TEXT[ev.status]}${reason}\n${ev.title}`
}

interface WeekPanelProps {
  calendar: Load<CalendarEvent[]>
  now: Date
  onNavigate: (page: string) => void
}

export function WeekPanel({ calendar, now, onNavigate }: WeekPanelProps) {
  const [choosing, setChoosing] = useState<string | null>(null)
  const week = calendar.data ? weekPlan(calendar.data, now) : null

  return (
    <section className="dsh-panel" aria-labelledby="dsh-week-title">
      <div className="dsh-panel-head">
        <div>
          <h2 id="dsh-week-title">Lịch đăng 7 ngày tới</h2>
          {week && <p className="dsh-sub">{weekLine(week)}</p>}
        </div>
        <button type="button" className="dsh-link" onClick={() => onNavigate('Lịch sử')}>
          Xem cả tháng
        </button>
      </div>

      {!week ? (
        calendar.error ? (
          <p className="dsh-note">Không tải được lịch đăng.</p>
        ) : (
          <div className="dsh-skeleton" style={{ height: 180 }} aria-busy="true" aria-label="Đang tải lịch đăng" />
        )
      ) : (
        <ol className="dsh-week">
          {week.map((day, i) => {
            // Bài lỗi xếp trước để không bị giấu trong "và N bài nữa".
            const rows = [...day.failed, ...day.posts]
            const rest = rows.slice(VISIBLE)
            return (
              <li key={day.date} className={`dsh-day ${i === 0 ? 'is-today' : ''}`}>
                <div className="dsh-day-head">
                  <strong>{day.label}</strong>
                  <span>{shortDay(day.date)}</span>
                </div>
                {rows.length > 0 ? (
                  <ul className="dsh-slots">
                    {rows.slice(0, VISIBLE).map((ev) => (
                      <li key={ev.id} className={`dsh-slot is-${ev.status}`} title={describe(ev)}>
                        <span className={`dsh-tag is-${ev.platform}`}>{SHORT[ev.platform]}</span>
                        <span>{ev.time}</span>
                        {ev.status === 'published' && <Check size={12} aria-label="đã đăng" />}
                        {ev.status === 'failed' && <X size={12} aria-label="đăng lỗi" />}
                      </li>
                    ))}
                    {rest.length > 0 && (
                      <li className="dsh-slot-rest" title={rest.map(describe).join('\n\n')}>
                        và {rest.length} bài nữa
                      </li>
                    )}
                  </ul>
                ) : choosing === day.date ? (
                  <div className="dsh-day-choose">
                    <button type="button" className="dsh-btn" autoFocus onClick={() => onNavigate('Lên lịch Youtube')}>
                      YouTube
                    </button>
                    <button type="button" className="dsh-btn" onClick={() => onNavigate('Lên lịch Pippit')} title="TikTok và Facebook đăng qua Pippit">
                      Pippit
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="dsh-day-add"
                    aria-label={`Lên lịch cho ${day.label} ${shortDay(day.date)}`}
                    onClick={() => setChoosing(day.date)}
                  >
                    <Plus size={14} aria-hidden="true" />
                    Lên lịch
                  </button>
                )}
              </li>
            )
          })}
        </ol>
      )}
    </section>
  )
}
