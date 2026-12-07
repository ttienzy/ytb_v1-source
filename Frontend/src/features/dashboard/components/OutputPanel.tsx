import { useState } from 'react'
import { fmtBytes } from '../../../shared/utils/formatters'
import { output7Days } from '../services/dashboardLogic'
import type { ExportItem, Load } from '../types'

const BAR_AREA = 108

interface OutputPanelProps {
  exports: Load<ExportItem[]>
  now: Date
}

export function OutputPanel({ exports, now }: OutputPanelProps) {
  const [mode, setMode] = useState<'final' | 'all'>('final')
  const [active, setActive] = useState<number | null>(null)
  const items = exports.data
  const days = items ? output7Days(mode === 'final' ? items.filter((it) => it.isFinal) : items, now) : null
  const total = days?.reduce((n, d) => n + d.count, 0) ?? 0
  const max = Math.max(1, ...(days?.map((d) => d.count) ?? []))
  const peak = days?.findIndex((d) => d.count === max) ?? -1

  return (
    <section className="dsh-panel" aria-labelledby="dsh-output-title">
      <div className="dsh-panel-head">
        <div>
          <h2 id="dsh-output-title">Video đã tạo 7 ngày qua</h2>
          {days && <p className="dsh-sub">{total} video</p>}
        </div>
        <div className="dsh-seg" role="group" aria-label="Loại video">
          <button type="button" aria-pressed={mode === 'final'} onClick={() => setMode('final')}>Hoàn chỉnh</button>
          <button type="button" aria-pressed={mode === 'all'} onClick={() => setMode('all')} title="Tính cả clip lẻ và phân đoạn Veo">Tất cả clip</button>
        </div>
      </div>

      {!days ? (
        exports.error ? (
          <p className="dsh-note">Không tải được số liệu video.</p>
        ) : (
          <div className="dsh-skeleton" style={{ height: 160 }} aria-busy="true" aria-label="Đang tải số liệu video" />
        )
      ) : (
        <ol className="dsh-bars">
          {days.map((d, i) => (
            <li
              key={d.date}
              className={active === i ? 'is-active' : ''}
              tabIndex={0}
              aria-label={`${d.label}: ${d.count} video, ${fmtBytes(d.sizeBytes)}`}
              onMouseEnter={() => setActive(i)}
              onMouseLeave={() => setActive(null)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
            >
              <div className="dsh-bar-area" style={{ height: BAR_AREA + 22 }}>
                {active === i && <span className="dsh-bar-tip">{d.count} video{d.count > 0 && <><br />{fmtBytes(d.sizeBytes)}</>}</span>}
                {active !== i && d.count > 0 && (i === peak || i === days.length - 1) && <span className="dsh-bar-value">{d.count}</span>}
                <span className="dsh-bar" style={{ height: d.count === 0 ? 0 : Math.max(4, (d.count / max) * BAR_AREA) }} />
              </div>
              <span className="dsh-bar-label">{d.label}</span>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
