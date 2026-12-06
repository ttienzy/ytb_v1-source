import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'
import { BookLock, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown, Film, ImagePlus, Loader2, Plus, Sparkles, Trash2, Wand2, X } from 'lucide-react'
import { analyzeSegmentDialogue, segmentStatusLabel, sendHint } from '../services/studioLogic'
import { mediaUrl } from '../services/studioApi'
import {
  SEGMENT_MAX_SECONDS,
  SEGMENT_MIN_SECONDS,
  type GptPoolStatus,
  type MuseStudioProject,
  type ProjectPatch,
  type StudioSegment,
} from '../studioTypes'

const SAVE_DEBOUNCE_MS = 800
const SECONDS = Array.from({ length: SEGMENT_MAX_SECONDS - SEGMENT_MIN_SECONDS + 1 }, (_, i) => SEGMENT_MIN_SECONDS + i)

interface Props {
  project: MuseStudioProject
  gptPool: GptPoolStatus | null
  gptBusy: string | null
  sendBlocker: string | null
  onPatch: (patch: ProjectPatch) => Promise<void>
  onPlan: () => void
  onRewrite: (seg: StudioSegment) => void
  onExtend: () => void
  onSend: (seg: StudioSegment) => void
  onUploadRefs: (files: File[]) => Promise<void>
  /** Trang nhận hàm ghi ngay mọi chữ đang sửa dở (gọi trước khi nhờ GPT / gửi Muse / đổi dự án). */
  registerFlush: (fn: () => Promise<void>) => void
}

type TextField = 'idea' | 'style_note' | 'bible'

function newSegmentId(): string {
  return `seg_${Math.random().toString(16).slice(2, 12)}`
}

export function ScriptPlannerPanel({
  project, gptPool, gptBusy, sendBlocker, onPatch, onPlan, onRewrite, onExtend, onSend, onUploadRefs, registerFlush,
}: Props) {
  // Bản nháp: undefined = đang hiện đúng giá trị server; có giá trị = người dùng đang sửa, chưa lưu.
  const [texts, setTexts] = useState<Partial<Record<TextField, string>>>({})
  const [segDraft, setSegDraft] = useState<StudioSegment[] | null>(null)
  const [bibleOpen, setBibleOpen] = useState(false)
  // null = tự động: form ý tưởng mở khi chưa có đoạn nào, thu thành một dòng khi đã có kịch bản
  const [plannerOpen, setPlannerOpen] = useState<boolean | null>(null)
  // null = mặc định: chỉ mở đoạn đầu tiên chưa có video (đoạn sắp gửi)
  const [openIds, setOpenIds] = useState<Set<string> | null>(null)
  const [uploading, setUploading] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pending = useRef<{ texts: Partial<Record<TextField, string>>; segments: StudioSegment[] | null }>({ texts: {}, segments: null })

  // Đổi dự án: bỏ nháp của dự án cũ (đã được flush khi rời)
  useEffect(() => {
    setTexts({})
    setSegDraft(null)
    setBibleOpen(false)
    setPlannerOpen(null)
    setOpenIds(null)
    pending.current = { texts: {}, segments: null }
  }, [project.id])

  const flush = useCallback(async () => {
    if (timer.current) {
      clearTimeout(timer.current)
      timer.current = null
    }
    const { texts: t, segments } = pending.current
    if (!Object.keys(t).length && !segments) return
    pending.current = { texts: {}, segments: null }
    const patch: ProjectPatch = { ...t }
    if (segments) patch.segments = segments
    await onPatch(patch)
    setTexts((cur) => {
      const next = { ...cur }
      for (const k of Object.keys(t) as TextField[]) if (next[k] === t[k]) delete next[k]
      return next
    })
    if (segments) setSegDraft((cur) => (cur === segments ? null : cur))
  }, [onPatch])

  useEffect(() => {
    registerFlush(flush)
  }, [flush, registerFlush])

  useEffect(() => () => {
    // rời trang: ghi nốt
    if (timer.current) {
      clearTimeout(timer.current)
      void flush()
    }
  }, [flush])

  const schedule = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => void flush(), SAVE_DEBOUNCE_MS)
  }

  const editText = (field: TextField, value: string) => {
    setTexts((cur) => ({ ...cur, [field]: value }))
    pending.current.texts[field] = value
    schedule()
  }

  const segments = segDraft ?? project.segments
  const serverSeg = (id: string) => project.segments.find((s) => s.id === id)

  const editSegments = (next: StudioSegment[]) => {
    const indexed = next.map((s, i) => ({ ...s, index: i + 1 }))
    setSegDraft(indexed)
    pending.current.segments = indexed
    schedule()
  }

  const editSeg = (id: string, change: Partial<StudioSegment>) =>
    editSegments(segments.map((s) => (s.id === id ? { ...s, ...change } : s)))

  const addSegment = () => {
    const id = newSegmentId()
    editSegments([...segments, {
      id, index: segments.length + 1, title: `Đoạn ${segments.length + 1}`, duration_sec: project.segment_seconds,
      prompt: segments.length ? 'Thời lượng: ' + project.segment_seconds + ' giây.\n\nTiếp nối trực tiếp cảnh trước. Giữ nguyên …' : '',
      active_version_id: null, versions: [],
    }])
    setOpenIds(new Set([...openSet, id]))
  }

  // Đoạn đang mở: mặc định là đoạn đầu tiên chưa có video, để danh sách gọn mà việc tiếp theo vẫn sẵn trước mắt
  const defaultOpenId = segments.find((s) => (serverSeg(s.id)?.versions.length ?? 0) === 0)?.id
  const openSet = openIds ?? new Set(defaultOpenId ? [defaultOpenId] : [])
  const toggleSeg = (id: string) => {
    const next = new Set(openSet)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setOpenIds(next)
  }
  const allOpen = segments.length > 0 && segments.every((s) => openSet.has(s.id))
  const isPlannerOpen = plannerOpen ?? segments.length === 0

  const removeSegment = (seg: StudioSegment) => {
    const hasVideo = (serverSeg(seg.id)?.versions.length ?? 0) > 0
    if (hasVideo && !window.confirm(`Xóa Đoạn ${seg.index}? Video đã tạo vẫn còn trong dòng thời gian và thư mục video.`)) return
    editSegments(segments.filter((s) => s.id !== seg.id))
  }

  const value = (field: TextField) => texts[field] ?? project[field]

  async function handleFiles(files: FileList | File[] | null) {
    const arr = Array.from(files || [])
    if (!arr.length) return
    setUploading(true)
    try {
      await onUploadRefs(arr)
    } finally {
      setUploading(false)
    }
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault()
    setDragOver(false)
    void handleFiles(e.dataTransfer.files)
  }

  const poolShort = gptPool ? (gptPool.total === 0 ? 'Chưa có ChatGPT' : `GPT ${gptPool.free}/${gptPool.total} rảnh`) : ''
  const poolTitle = gptPool
    ? gptPool.total === 0
      ? 'Chưa có tài khoản ChatGPT (Cài đặt → Tạo ảnh AI → ChatGPT)'
      : `ChatGPT: ${gptPool.free}/${gptPool.total} tài khoản rảnh`
    : ''
  const idea = value('idea')
  const bible = value('bible')
  const bibleSummary = bible.trim().replace(/\s*\n+\s*/g, ' · ')

  const refThumbs = (size: 'sm' | 'md') => project.reference_media.map((m) => (
    <span className={`ms-ref${size === 'sm' ? ' sm' : ''}`} key={m.id} title={m.name}>
      {m.type === 'image' ? <img src={mediaUrl(m.preview_url)} alt={m.name} /> : <Film size={size === 'sm' ? 12 : 16} />}
      {size === 'md' && (
        <button type="button" aria-label="Bỏ tham chiếu này"
          onClick={() => void onPatch({ reference_media: project.reference_media.filter((x) => x.id !== m.id) })}>
          <X size={10} />
        </button>
      )}
    </span>
  ))

  return (
    <div className="ms-col">
      <section className={`ms-card ms-section${dragOver ? ' drag-over' : ''}`} aria-label="GPT lên kịch bản"
        onDragOver={(e) => { e.preventDefault(); setDragOver(true) }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false) }}
        onDrop={onDrop}>
        <div className="ms-section-head">
          <button type="button" className="ms-fold" aria-expanded={isPlannerOpen} onClick={() => setPlannerOpen(!isPlannerOpen)}>
            {isPlannerOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            <Sparkles size={14} /> Ý tưởng &amp; GPT lên kịch bản
          </button>
          {poolShort && <span className={`ms-chip${gptPool && gptPool.free > 0 ? ' ok' : ' tight'}`} title={poolTitle}>{poolShort}</span>}
        </div>
        <input ref={fileInput} type="file" hidden multiple accept="image/png,image/jpeg,image/webp,video/mp4,video/webm"
          onChange={(e) => { void handleFiles(e.target.files); e.target.value = '' }} />

        {!isPlannerOpen ? (
          <button type="button" className="ms-summary" onClick={() => setPlannerOpen(true)} title="Bấm để sửa ý tưởng / lên lại kịch bản">
            <span className="ms-summary-text">{idea.trim() || 'Chưa có ý tưởng'}</span>
            <span className="ms-chip">{project.target_segments} × {project.segment_seconds}s</span>
            {project.reference_media.length > 0 && <span className="ms-refs">{refThumbs('sm')}</span>}
          </button>
        ) : (
          <>
            <div>
              <label className="ms-label" htmlFor="ms-idea">Ý tưởng</label>
              <textarea id="ms-idea" className="ms-textarea auto" rows={2} value={idea} maxLength={20000}
                placeholder="Hai con mèo ngồi trên sân thượng bàn chuyện áp lực cuộc sống…"
                onChange={(e) => editText('idea', e.target.value)} />
            </div>
            <div>
              <label className="ms-label" htmlFor="ms-style">Phong cách</label>
              <textarea id="ms-style" className="ms-textarea auto" rows={1} value={value('style_note')} maxLength={4000}
                placeholder="Hài hước, ánh hoàng hôn ấm, khung 9:16, thoại tiếng Việt tự nhiên"
                onChange={(e) => editText('style_note', e.target.value)} />
            </div>
            <div className="ms-row">
              <label className="ms-label" htmlFor="ms-count" style={{ margin: 0 }}>Số đoạn</label>
              <input id="ms-count" className="ms-input" type="number" min={1} max={30} style={{ width: 64 }}
                value={project.target_segments}
                onChange={(e) => void onPatch({ target_segments: Math.max(1, Math.min(30, Number(e.target.value) || 1)) })} />
              <span className="ms-hint">×</span>
              <select className="ms-select" aria-label="Thời lượng mỗi đoạn" value={project.segment_seconds}
                onChange={(e) => void onPatch({ segment_seconds: Number(e.target.value) })}>
                {SECONDS.map((s) => <option key={s} value={s}>{s} giây/đoạn</option>)}
              </select>
            </div>
            <div>
              <span className="ms-label">Tham chiếu <span className="ms-hint">· tự gửi kèm ở Đoạn 1 · kéo thả vào khung này</span></span>
              <div className="ms-refs">
                {refThumbs('md')}
                <button type="button" className="ms-ref add" onClick={() => fileInput.current?.click()}
                  aria-label="Thêm ảnh / video tham chiếu" title="Ảnh PNG, JPG, WEBP hoặc video MP4">
                  {uploading ? <Loader2 size={16} className="animate-spin" /> : <ImagePlus size={16} />}
                </button>
              </div>
            </div>
            <div className="ms-row">
              {segments.length > 0 && (
                <button type="button" className="ms-btn ghost small" onClick={() => setPlannerOpen(false)}>Thu gọn</button>
              )}
              <span className="grow" />
              <button type="button" className="ms-btn primary" onClick={onPlan} disabled={Boolean(gptBusy) || !idea.trim()}>
                {gptBusy === 'plan' ? <Loader2 size={13} className="animate-spin" /> : <Wand2 size={13} />} Nhờ GPT lên kịch bản
              </button>
            </div>
          </>
        )}
        {project.plan_warning && <div className="ms-warn">{project.plan_warning}</div>}
      </section>

      <section className="ms-card ms-section" aria-label="Hồ sơ khóa">
        <div className="ms-section-head">
          <button type="button" className="ms-fold" aria-expanded={bibleOpen} onClick={() => setBibleOpen(!bibleOpen)}>
            {bibleOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />} <BookLock size={14} /> Hồ sơ khóa
            <span className="ms-hint" style={{ fontWeight: 500 }}>Nhân vật &amp; Bối cảnh</span>
          </button>
          {bible.trim() && <span className="ms-hint">{bible.length.toLocaleString('vi-VN')} ký tự</span>}
        </div>
        {bibleOpen ? (
          <textarea className="ms-textarea auto" rows={4} value={bible} maxLength={40000} aria-label="Hồ sơ khóa"
            placeholder="GPT sẽ điền: nhân vật (vị trí cố định, chất giọng), bối cảnh & ánh sáng, đạo cụ, âm thanh."
            onChange={(e) => editText('bible', e.target.value)} />
        ) : (
          <button type="button" className="ms-summary" onClick={() => setBibleOpen(true)}>
            <span className="ms-summary-text">{bibleSummary || 'Chưa có — GPT sẽ điền khi lên kịch bản (bấm để viết tay).'}</span>
          </button>
        )}
      </section>

      <section className="ms-card ms-section" aria-label="Danh sách đoạn">
        <div className="ms-section-head">
          <h2><Film size={14} /> Các đoạn ({segments.length})</h2>
          {segments.length > 1 && (
            <button type="button" className="ms-btn ghost small"
              onClick={() => setOpenIds(allOpen ? new Set() : new Set(segments.map((s) => s.id)))}>
              {allOpen ? <><ChevronsDownUp size={12} /> Thu hết</> : <><ChevronsUpDown size={12} /> Mở hết</>}
            </button>
          )}
        </div>
        {segments.length === 0 && <div className="ms-empty">Chưa có đoạn nào — nhờ GPT lên kịch bản hoặc thêm đoạn thủ công.</div>}
        {segments.length > 0 && (
          <div className="ms-seg-list">
            {segments.map((seg) => {
              const server = serverSeg(seg.id)
              const open = openSet.has(seg.id)
              const report = analyzeSegmentDialogue(seg.prompt, seg.duration_sec)
              const status = server ? segmentStatusLabel(project, server) : 'Chưa lưu'
              const statusCls = status.startsWith('Đang') ? ' run' : status.startsWith('Đã có') ? ' ok' : ''
              const blocker = sendBlocker ?? (seg.prompt.trim() ? null : 'Đoạn này chưa có nội dung.')
              const beatsTitle = report.beats.map((b) => `[${b.start}–${b.end}s] ${b.syllables} âm tiết · ${b.rate.toFixed(1)}/giây`).join('\n')
              return (
                <article key={seg.id} data-segment-index={seg.index}
                  className={`ms-seg${open ? ' open' : ''}${(server?.versions.length ?? 0) > 0 ? ' has-video' : ''}`}>
                  <div className="ms-seg-head">
                    <button type="button" className="ms-seg-toggle" aria-expanded={open}
                      aria-label={`${open ? 'Thu gọn' : 'Mở'} Đoạn ${seg.index}`} onClick={() => toggleSeg(seg.id)}>
                      {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                      <span className="ms-seg-num">Đoạn {seg.index}</span>
                      {!open && <span className="ms-seg-name">{seg.title}</span>}
                    </button>
                    {open && (
                      <input className="ms-seg-title" value={seg.title} maxLength={120} aria-label={`Tiêu đề đoạn ${seg.index}`}
                        onChange={(e) => editSeg(seg.id, { title: e.target.value })} />
                    )}
                    <button type="button" className="ms-btn small primary" disabled={Boolean(blocker) || !server}
                      title={blocker || sendHint(project)}
                      onClick={() => server && onSend(server)}>
                      Gửi sang Muse ▶
                    </button>
                  </div>
                  <div className="ms-seg-meta">
                    {open ? (
                      <select className="ms-select xs" aria-label={`Thời lượng đoạn ${seg.index}`} value={seg.duration_sec}
                        onChange={(e) => editSeg(seg.id, { duration_sec: Number(e.target.value) })}>
                        {SECONDS.map((s) => <option key={s} value={s}>{s}s</option>)}
                      </select>
                    ) : (
                      <span className="ms-chip">{seg.duration_sec}s</span>
                    )}
                    <span className={`ms-chip${statusCls}`}>{status}</span>
                    {report.beats.length > 0 && (report.level !== 'ok' || open) && (
                      <span className={`ms-chip ${report.level}`} title={beatsTitle}>
                        {report.level === 'over' ? 'Thoại quá dày' : report.level === 'tight' ? 'Thoại sát ngưỡng' : 'Nhịp thoại ổn'} · {report.maxRate.toFixed(1)}/giây
                      </span>
                    )}
                  </div>
                  {open && (
                    <>
                      <textarea className="ms-textarea auto" rows={4} value={seg.prompt} aria-label={`Kịch bản đoạn ${seg.index}`}
                        onChange={(e) => editSeg(seg.id, { prompt: e.target.value })} />
                      <div className="ms-row">
                        <button type="button" className="ms-btn small" disabled={Boolean(gptBusy) || !server}
                          onClick={() => server && onRewrite(server)} title="Nhờ GPT viết lại đoạn này theo ghi chú của bạn">
                          {gptBusy === `rewrite:${seg.id}` ? <Loader2 size={11} className="animate-spin" /> : <Wand2 size={11} />} GPT sửa đoạn này
                        </button>
                        <span className="grow" />
                        <button type="button" className="ms-btn small ghost danger" aria-label={`Xóa đoạn ${seg.index}`} onClick={() => removeSegment(seg)}>
                          <Trash2 size={11} /> Xóa
                        </button>
                      </div>
                    </>
                  )}
                </article>
              )
            })}
          </div>
        )}
        <div className="ms-row">
          <button type="button" className="ms-btn small" onClick={addSegment}><Plus size={12} /> Thêm đoạn</button>
          <button type="button" className="ms-btn small" onClick={onExtend} disabled={Boolean(gptBusy) || (!project.bible.trim() && segments.length === 0)}>
            {gptBusy === 'extend' ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />} Nhờ GPT viết tiếp đoạn mới
          </button>
        </div>
      </section>
    </div>
  )
}
