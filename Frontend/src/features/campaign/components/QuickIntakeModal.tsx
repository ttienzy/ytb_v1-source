import { useEffect, useRef, useState } from 'react'
import { Loader2, ShieldCheck, Sparkles, Trash2, UploadCloud, UserRound, X } from 'lucide-react'
import { quickIntake } from '../services/campaignApi.ts'
import { errorMessage, estimateChainCredits, resolveStrategyDurations } from '../services/campaignView.ts'
import type { CampaignPresets, SubjectMode, Tier } from '../types.ts'

interface Props {
  open: boolean
  presets: CampaignPresets | null
  tier: Tier
  onClose: () => void
  onCreated: (campaignId: string) => Promise<void>
  onError: (message: string) => void
}

interface PreviewFile { file: File; url: string }

const ACCEPT = 'image/png,image/jpeg,image/webp'

const DURATION_OPTIONS = [
  { id: '10s', label: '10s' },
  { id: '15s', label: '15s · Mặc định' },
  { id: '20s', label: '20s (2×10s)' },
  { id: '30s', label: '30s (2×15s)' },
  { id: '45s', label: '45s (3×15s)' },
]

/** Hộp thoại nạp nhanh 1 sản phẩm vào dây chuyền Factory: thả 1-5 ảnh, chọn chế độ tự động (Hướng B mặc định / Hướng A tùy chọn). */
export function QuickIntakeModal({ open, presets, tier, onClose, onCreated, onError }: Props) {
  const [files, setFiles] = useState<PreviewFile[]>([])
  const [name, setName] = useState('')
  const [durationPreset, setDurationPreset] = useState('15s')
  const [subjectMode, setSubjectMode] = useState<SubjectMode>('product_only')
  const [angleId, setAngleId] = useState('product_showcase')
  const [aspect, setAspect] = useState<'9:16' | '16:9'>('9:16')
  const [autoAnalyze, setAutoAnalyze] = useState(true)
  const [autoScript, setAutoScript] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !submitting) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, submitting, onClose])

  useEffect(() => {
    return () => { files.forEach(f => URL.revokeObjectURL(f.url)) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!open) return null

  const addFiles = (incoming: FileList | File[] | null) => {
    const valid = Array.from(incoming ?? []).filter(f => ACCEPT.split(',').includes(f.type))
    if (!valid.length) return
    setFiles(cur => {
      const space = Math.max(0, 5 - cur.length)
      const picked = valid.slice(0, space).map(file => ({ file, url: URL.createObjectURL(file) }))
      return [...cur, ...picked]
    })
  }

  const removeAt = (idx: number) => {
    setFiles(cur => {
      const target = cur[idx]
      if (target) URL.revokeObjectURL(target.url)
      return cur.filter((_, i) => i !== idx)
    })
  }

  const reset = () => {
    files.forEach(f => URL.revokeObjectURL(f.url))
    setFiles([])
    setName('')
    setDurationPreset('15s')
    setSubjectMode('product_only')
    setAngleId('product_showcase')
    setAspect('9:16')
    setAutoAnalyze(true)
    setAutoScript(false)
  }

  const submit = async () => {
    if (files.length === 0 || submitting) return
    setSubmitting(true)
    try {
      const created = await quickIntake({
        files: files.map(f => f.file),
        name: name.trim(),
        duration_preset: durationPreset,
        subject_mode: subjectMode,
        angle_id: angleId,
        aspect,
        audio_mode: 'flow_native',
        auto_analyze: autoAnalyze || autoScript,
        auto_script: autoScript,
        tier,
      })
      reset()
      onClose()
      await onCreated(created.id)
    } catch (e) {
      onError(errorMessage(e))
    } finally {
      setSubmitting(false)
    }
  }

  const durs = resolveStrategyDurations({ duration_preset: durationPreset })
  const estCr = estimateChainCredits(durs, tier)
  const angles = presets?.angles ?? []

  return (
    <div className="cp-modal-backdrop" role="dialog" aria-modal="true" aria-label="Nạp sản phẩm mới vào dây chuyền" onClick={() => { if (!submitting) onClose() }}>
      <div className="cp-modal" onClick={e => e.stopPropagation()} data-testid="quick-intake-modal">
        <header className="cp-modal-head">
          <div>
            <h3>Nạp sản phẩm mới vào dây chuyền</h3>
            <p className="cp-note">Thả 1–5 ảnh sản phẩm thật (đa góc). SP sẽ chạy phân tích ngầm trong khi bạn nạp tiếp SP kế.</p>
          </div>
          <button type="button" className="cp-icon-btn" disabled={submitting} onClick={onClose} aria-label="Đóng">
            <X size={18} />
          </button>
        </header>

        <div className="cp-modal-body">
          {/* Vùng kéo thả ảnh */}
          <div
            className={`cp-dropzone ${dragOver ? 'is-over' : ''}`}
            onDragOver={e => { e.preventDefault(); setDragOver(true) }}
            onDragLeave={() => setDragOver(false)}
            onDrop={e => { e.preventDefault(); setDragOver(false); addFiles(e.dataTransfer.files) }}
            onClick={() => inputRef.current?.click()}
          >
            <input
              ref={inputRef}
              type="file"
              accept={ACCEPT}
              multiple
              hidden
              onChange={e => { addFiles(e.target.files); if (inputRef.current) inputRef.current.value = '' }}
            />
            <UploadCloud size={22} />
            <div>
              <strong>Kéo thả hoặc bấm để chọn 1–5 ảnh sản phẩm</strong>
              <small>PNG / JPG / WEBP · Ảnh đầu tiên sẽ là ảnh đại diện chính</small>
            </div>
          </div>

          {files.length > 0 && (
            <div className="cp-intake-thumbs">
              {files.map((item, idx) => (
                <div key={item.url} className="cp-intake-thumb">
                  <img src={item.url} alt={item.file.name} />
                  <span className="cp-intake-role">{idx === 0 ? 'Chính' : `Góc ${idx + 1}`}</span>
                  <button type="button" onClick={() => removeAt(idx)} aria-label="Bỏ ảnh">
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Tên & cấu hình nhanh */}
          <div className="cp-form-grid">
            <label className="cp-field">
              <span>Tên sản phẩm (tùy chọn)</span>
              <input
                className="cp-input"
                value={name}
                placeholder="Để trống: AI sẽ tự đặt tên từ ảnh"
                onChange={e => setName(e.target.value)}
              />
            </label>
            <label className="cp-field">
              <span>Góc quảng cáo</span>
              <select className="cp-input" value={angleId} onChange={e => setAngleId(e.target.value)}>
                {angles.length > 0 ? angles.map(a => <option key={a.id} value={a.id}>{a.name_vi}</option>) : (
                  <option value="product_showcase">Trình bày toàn diện sản phẩm</option>
                )}
              </select>
            </label>
          </div>

          <div className="cp-field">
            <span>Thời lượng Flow Omni 1.2 <small className="cp-muted">· dự kiến ~{estCr} credit ({tier === 'final' ? '720p' : '360p'})</small></span>
            <div className="cp-pill-row">
              {DURATION_OPTIONS.map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  className={`cp-chip-btn ${durationPreset === opt.id ? 'is-active' : ''}`}
                  onClick={() => setDurationPreset(opt.id)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="cp-form-grid">
            <div className="cp-field">
              <span>Chế độ nhân vật</span>
              <div className="cp-pill-row">
                <button
                  type="button"
                  className={`cp-chip-btn ${subjectMode === 'product_only' ? 'is-active' : ''}`}
                  onClick={() => setSubjectMode('product_only')}
                >
                  <ShieldCheck size={13} /> Chỉ SP (Không mặt)
                </button>
                <button
                  type="button"
                  className={`cp-chip-btn ${subjectMode === 'with_cast' ? 'is-active' : ''}`}
                  onClick={() => setSubjectMode('with_cast')}
                >
                  <UserRound size={13} /> Có nhân vật
                </button>
              </div>
            </div>
            <div className="cp-field">
              <span>Tỉ lệ khung hình</span>
              <div className="cp-pill-row">
                <button type="button" className={`cp-chip-btn ${aspect === '9:16' ? 'is-active' : ''}`} onClick={() => setAspect('9:16')}>9:16 Dọc</button>
                <button type="button" className={`cp-chip-btn ${aspect === '16:9' ? 'is-active' : ''}`} onClick={() => setAspect('16:9')}>16:9 Ngang</button>
              </div>
            </div>
          </div>

          {/* Tùy chọn tự động hóa Hướng B (mặc định) vs Hướng A */}
          <div className="cp-intake-auto-box">
            <label className="cp-switch">
              <input
                type="checkbox"
                checked={autoAnalyze || autoScript}
                disabled={autoScript}
                onChange={e => setAutoAnalyze(e.target.checked)}
              />
              <span>
                <strong>AI đọc ảnh & tự điền USP</strong> (0 credit · để bạn tùy chỉnh trước khi viết kịch bản)
              </span>
            </label>
            <label className="cp-switch">
              <input
                type="checkbox"
                checked={autoScript}
                onChange={e => {
                  setAutoScript(e.target.checked)
                  if (e.target.checked) setAutoAnalyze(true)
                }}
              />
              <span>
                <strong>Tự động viết kịch bản ngay</strong> sau khi phân tích (0 credit · bỏ qua bước bấm viết tay)
              </span>
            </label>
          </div>
        </div>

        <footer className="cp-modal-foot">
          <button type="button" className="btn-g cp-small" disabled={submitting} onClick={onClose}>Hủy</button>
          <button
            type="button"
            className="btn-p"
            disabled={files.length === 0 || submitting}
            onClick={() => void submit()}
            data-testid="quick-intake-submit"
          >
            {submitting ? <Loader2 size={14} className="spinning" /> : <Sparkles size={14} />}
            {submitting ? 'Đang nạp…' : autoScript ? 'Nạp SP & Tự viết kịch bản' : 'Nạp SP & Phân tích USP'}
          </button>
        </footer>
      </div>
    </div>
  )
}
