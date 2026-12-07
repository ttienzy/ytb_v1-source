import { useState } from 'react'
import type { ChannelDailyStatus, PublisherDailySummary } from '../../monitor/types'
import type { Load } from '../types'
import { channelLine, PLATFORM_LABEL, sortChannels, STATUS_LABEL } from '../services/dashboardLogic'

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '?'
  return words.slice(0, 2).map((w) => [...w][0]).join('').toUpperCase()
}

function Avatar({ ch }: { ch: ChannelDailyStatus }) {
  const [broken, setBroken] = useState(false)
  return ch.avatar_url && !broken ? (
    <img className="dsh-avatar" src={ch.avatar_url} alt="" width={36} height={36} onError={() => setBroken(true)} />
  ) : (
    <span className="dsh-avatar" aria-hidden="true">{initials(ch.channel_name)}</span>
  )
}

interface ChannelsPanelProps {
  monitor: Load<PublisherDailySummary>
  onOpenDetail?: () => void
}

export function ChannelsPanel({ monitor, onOpenDetail }: ChannelsPanelProps) {
  const channels = monitor.data ? sortChannels(monitor.data.channels) : null

  return (
    <section className="dsh-panel" aria-labelledby="dsh-channels-title">
      <div className="dsh-panel-head">
        <h2 id="dsh-channels-title">Kênh</h2>
        {onOpenDetail && channels && channels.length > 0 && (
          <button type="button" className="dsh-link" onClick={onOpenDetail}>
            Xem chi tiết kênh
          </button>
        )}
      </div>

      {!channels ? (
        monitor.error ? (
          <p className="dsh-note">Không tải được danh sách kênh.</p>
        ) : (
          <div className="dsh-skeleton" style={{ height: 160 }} aria-busy="true" aria-label="Đang tải danh sách kênh" />
        )
      ) : channels.length === 0 ? (
        <p className="dsh-note">Chưa kết nối kênh nào.</p>
      ) : (
        <ul className="dsh-channels">
          {channels.map((ch, i) => (
            <li key={`${ch.platform}-${ch.channel_id}-${i}`}>
              <Avatar ch={ch} />
              <div className="dsh-channel-text">
                <strong>{ch.channel_name}</strong>
                <span>{PLATFORM_LABEL[ch.platform]}. {channelLine(ch)}</span>
              </div>
              <span className={`dsh-status is-${ch.status}`}>{STATUS_LABEL[ch.status]}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
