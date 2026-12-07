import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Film, FolderOpen, Play } from 'lucide-react'
import { fmtBytes } from '../../../shared/utils/formatters'
import { openExportFolder } from '../services/dashboardApi'
import { isoDay, recentVideos, shortDay } from '../services/dashboardLogic'
import type { ExportItem, Load } from '../types'

const VideoPlayerModal = lazy(() => import('../../workflow/components/VideoPlayerModal').then((m) => ({ default: m.VideoPlayerModal })))

/** Chỉ nạp video khi ô lọt vào khung nhìn, giãn cách để không tải 4 file cùng lúc khi mở app. */
function Thumb({ src, delayMs }: { src: string; delayMs: number }) {
  const ref = useRef<HTMLVideoElement | null>(null)
  const [enabled, setEnabled] = useState(false)
  const [broken, setBroken] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (enabled || !el) return
    let timer: number | undefined
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return
      observer.disconnect()
      timer = window.setTimeout(() => setEnabled(true), delayMs)
    }, { rootMargin: '80px' })
    observer.observe(el)
    return () => {
      observer.disconnect()
      window.clearTimeout(timer)
    }
  }, [delayMs, enabled])

  if (broken) return <Film size={18} aria-hidden="true" />
  return <video ref={ref} src={enabled ? src : undefined} preload={enabled ? 'metadata' : 'none'} muted playsInline onError={() => enabled && setBroken(true)} />
}

function dayText(createdAt: string): string {
  const d = new Date(createdAt)
  return Number.isNaN(d.getTime()) ? '' : shortDay(isoDay(d))
}

interface RecentVideosPanelProps {
  exports: Load<ExportItem[]>
  onNavigate: (page: string) => void
}

export function RecentVideosPanel({ exports, onNavigate }: RecentVideosPanelProps) {
  const [preview, setPreview] = useState<ExportItem | null>(null)
  const [folderError, setFolderError] = useState('')
  const videos = exports.data ? recentVideos(exports.data) : null

  async function openFolder(filename: string) {
    setFolderError('')
    if (!(await openExportFolder(filename))) setFolderError(`Không mở được thư mục của ${filename}. File có thể đã bị xóa hoặc chuyển chỗ.`)
  }

  return (
    <section className="dsh-panel" aria-labelledby="dsh-recent-title">
      <div className="dsh-panel-head">
        <h2 id="dsh-recent-title">Video gần đây</h2>
        <button type="button" className="dsh-link" onClick={() => onNavigate('Canvas AI')}>
          Mở Canvas AI
        </button>
      </div>

      {!videos ? (
        exports.error ? (
          <p className="dsh-note">Không tải được danh sách video.</p>
        ) : (
          <div className="dsh-skeleton" style={{ height: 180 }} aria-busy="true" aria-label="Đang tải video gần đây" />
        )
      ) : videos.length === 0 ? (
        <div className="dsh-note">
          <Film size={16} aria-hidden="true" />
          <span>Chưa có video nào.</span>
          <button type="button" className="dsh-btn is-primary" onClick={() => onNavigate('Chiến dịch AI')}>
            Tạo video đầu tiên
          </button>
        </div>
      ) : (
        <ul className="dsh-videos">
          {videos.map((v, i) => (
            <li key={v.filename}>
              <button type="button" className="dsh-thumb" aria-label={`Phát ${v.filename}`} onClick={() => setPreview(v)}>
                <Thumb src={v.url} delayMs={350 + i * 140} />
                <span className="dsh-thumb-play"><Play size={14} fill="currentColor" aria-hidden="true" /></span>
              </button>
              <div className="dsh-video-text">
                <strong title={v.filename}>{v.filename}</strong>
                <span>{[dayText(v.createdAt), fmtBytes(v.sizeBytes)].filter(Boolean).join(', ')}</span>
              </div>
              <button type="button" className="dsh-icon-btn" aria-label={`Mở thư mục chứa ${v.filename}`} title="Mở thư mục" onClick={() => void openFolder(v.filename)}>
                <FolderOpen size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {folderError && <p className="dsh-note is-error" role="alert">{folderError}</p>}

      {preview && (
        <Suspense fallback={null}>
          <VideoPlayerModal isOpen onClose={() => setPreview(null)} videoUrl={preview.url} title={preview.filename} />
        </Suspense>
      )}
    </section>
  )
}
