import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Check, Copy, Film, FolderOpen, History, Loader2, MessageSquare, Paperclip, Reply, Send, Star, X } from 'lucide-react'
import * as museApi from '../services/museApi'
import { mediaUrl } from '../services/studioApi'
import { buildQuoteSummary, formatSeconds, quoteBlocker, usesSeveralAccounts, type PreviewChoice } from '../services/studioLogic'
import type { MediaFile, MuseStudioProject, ReferenceMedia, StudioTurn, TurnOutput } from '../studioTypes'

interface Props {
  project: MuseStudioProject
  preview: PreviewChoice | null
  onPreview: (choice: PreviewChoice) => void
  quote: TurnOutput | null
  onQuote: (out: TurnOutput | null) => void
  chatBlocker: string | null
  syncing: boolean
  onSendChat: (text: string, attachments: ReferenceMedia[]) => Promise<boolean>
  onUploadAttachment: (file: File) => Promise<ReferenceMedia | null>
  onSync: (turnId?: string) => void
  onReassign: (out: TurnOutput, role: 'segment' | 'merged', segmentId?: string) => void
  onActiveVersion: (segmentId: string, versionId: string) => void
}

function previewFile(project: MuseStudioProject, choice: PreviewChoice | null): MediaFile | null {
  if (!choice) return null
  if (choice.kind === 'merged') return project.merged_videos.find((m) => m.id === choice.id) ?? null
  const seg = project.segments.find((s) => s.id === choice.segmentId)
  return seg?.versions.find((v) => v.id === choice.versionId) ?? null
}

function turnTag(project: MuseStudioProject, turn: StudioTurn): string {
  if (turn.kind === 'segment') {
    const seg = project.segments.find((s) => s.id === turn.segment_id)
    return seg ? `Đoạn ${seg.index}` : 'Đoạn (đã xóa)'
  }
  if (turn.kind === 'edit') return `↪ Trả lời [${turn.in_reply_to_label || 'clip'}]`
  return 'Chat'
}

function roleLabel(project: MuseStudioProject, out: TurnOutput): string {
  if (out.role === 'merged') return 'Bản gộp Muse'
  if (out.role === 'segment') {
    const seg = project.segments.find((s) => s.id === out.assigned_segment_id)
    return seg ? `Clip Đoạn ${seg.index}` : 'Clip đoạn'
  }
  return 'Chưa phân loại'
}

function useElapsed(base: number | undefined, running: boolean): number {
  const [extra, setExtra] = useState(0)
  useEffect(() => {
    setExtra(0)
    if (!running) return
    const t = setInterval(() => setExtra((s) => s + 1), 1000)
    return () => clearInterval(t)
  }, [base, running])
  return (base ?? 0) + extra
}

export function MuseDirectorPanel({
  project, preview, onPreview, quote, onQuote, chatBlocker, syncing, onSendChat, onUploadAttachment, onSync,
  onReassign, onActiveVersion,
}: Props) {
  const [text, setText] = useState('')
  const [attachments, setAttachments] = useState<ReferenceMedia[]>([])
  const [sending, setSending] = useState(false)
  const [copied, setCopied] = useState(false)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())
  const fileInput = useRef<HTMLInputElement>(null)
  const timelineEnd = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const current = previewFile(project, preview)
  const progress = project.active_progress
  const elapsed = useElapsed(progress?.elapsed_seconds, Boolean(progress))
  const interrupted = project.turns.filter((t) => t.status === 'interrupted')
  const selectedSeg = preview?.kind === 'segment' ? project.segments.find((s) => s.id === preview.segmentId) : null
  const turnCount = project.turns.length
  const outputCount = project.turns.reduce((n, t) => n + t.outputs.length + t.replies.length, 0)

  useEffect(() => {
    timelineEnd.current?.scrollIntoView({ block: 'nearest' })
  }, [turnCount, outputCount, Boolean(progress)])

  useEffect(() => {
    if (quote) input.current?.focus()
  }, [quote])

  const several = usesSeveralAccounts(project)
  const items = useMemo(() => project.turns.map((turn) => {
    const parts: Array<{ seq: number; kind: 'reply'; text: string; key: string } | { seq: number; kind: 'out'; out: TurnOutput; key: string }> = [
      ...turn.replies.map((r) => ({ seq: r.seq, kind: 'reply' as const, text: r.text, key: `r-${r.seq}-${r.message_id}` })),
      ...turn.outputs.map((o) => ({ seq: o.seq, kind: 'out' as const, out: o, key: o.id })),
    ]
    parts.sort((a, b) => a.seq - b.seq)
    return { turn, parts }
  }), [project.turns])

  async function send() {
    if (!text.trim() || chatBlocker) return
    setSending(true)
    try {
      if (await onSendChat(text.trim(), attachments)) {
        setText('')
        setAttachments([])
      }
    } finally {
      setSending(false)
    }
  }

  async function attach(files: FileList | null) {
    for (const f of Array.from(files || [])) {
      const ref = await onUploadAttachment(f)
      if (ref) setAttachments((cur) => [...cur, ref])
    }
  }

  function copyPath() {
    if (!current?.local_path) return
    navigator.clipboard.writeText(current.local_path)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div className="ms-col ms-dock">
      <section className="ms-card ms-player" aria-label="Khung xem video">
        <div className="ms-pills" role="tablist">
          {project.merged_videos.length > 0 && (
            <>
              <button type="button" role="tab" className={`ms-pill merged${preview?.kind === 'merged' ? ' active' : ''}`}
                aria-selected={preview?.kind === 'merged'}
                onClick={() => onPreview({ kind: 'merged', id: project.merged_videos[project.merged_videos.length - 1].id })}>
                <Star size={11} /> Bản hoàn chỉnh ({formatSeconds(project.merged_videos[project.merged_videos.length - 1].duration_sec)})
              </button>
              {project.merged_videos.length > 1 && preview?.kind === 'merged' && (
                <select className="ms-select" aria-label="Chọn bản gộp" value={preview.id}
                  onChange={(e) => onPreview({ kind: 'merged', id: e.target.value })}>
                  {project.merged_videos.map((m, i) => <option key={m.id} value={m.id}>#{i + 1} {m.label} ({formatSeconds(m.duration_sec)})</option>)}
                </select>
              )}
            </>
          )}
          {project.segments.map((s) => {
            const v = s.versions.find((x) => x.id === s.active_version_id) ?? s.versions[s.versions.length - 1]
            const active = preview?.kind === 'segment' && preview.segmentId === s.id
            return (
              <button key={s.id} type="button" role="tab" className={`ms-pill${active ? ' active' : ''}`} aria-selected={active}
                disabled={!v} title={s.title} onClick={() => v && onPreview({ kind: 'segment', segmentId: s.id, versionId: v.id })}>
                Đ{s.index}
              </button>
            )
          })}
          {selectedSeg && selectedSeg.versions.length > 1 && (
            <span className="ms-row" style={{ gap: 4, marginLeft: 6 }}>
              {selectedSeg.versions.map((v) => (
                <button key={v.id} type="button"
                  className={`ms-pill${preview?.kind === 'segment' && preview.versionId === v.id ? ' active' : ''}`}
                  title={v.id === selectedSeg.active_version_id ? 'Phiên bản chính' : 'Bấm đúp để đặt làm phiên bản chính'}
                  onClick={() => onPreview({ kind: 'segment', segmentId: selectedSeg.id, versionId: v.id })}
                  onDoubleClick={() => onActiveVersion(selectedSeg.id, v.id)}>
                  v{v.version}{v.id === selectedSeg.active_version_id ? ' ★' : ''}
                </button>
              ))}
            </span>
          )}
        </div>
        {current ? (
          <video key={current.id} className="ms-video" src={mediaUrl(current.preview_url)} controls playsInline />
        ) : (
          <div className="ms-empty"><Film size={20} /><br />Chưa có video — gửi một đoạn sang Muse để bắt đầu.</div>
        )}
        <div className="ms-row">
          <span className="ms-hint grow">
            {current ? `${current.filename} · ${formatSeconds(current.duration_sec)} · ${(current.file_size / 1024 / 1024).toFixed(1)} MB` : ''}
          </span>
          <button type="button" className="ms-btn small" onClick={copyPath} disabled={!current}>
            {copied ? <Check size={11} /> : <Copy size={11} />} Sao chép đường dẫn
          </button>
          <button type="button" className="ms-btn small" onClick={() => void museApi.openMuseFolder().catch(() => undefined)}>
            <FolderOpen size={11} /> Mở thư mục video
          </button>
        </div>
      </section>

      <section className="ms-card ms-timeline-card" aria-label="Dòng thời gian với Muse">
        <div className="ms-section" style={{ paddingBottom: 0 }}>
          <div className="ms-section-head">
            <h2><History size={14} /> Hội thoại với Muse</h2>
            <span className="ms-hint">
              {project.muse_binding.session_id ? `Side Chat: ${project.muse_binding.session_title || 'đã tạo'}` : 'Side Chat sẽ được tạo ở lượt gửi đầu tiên'}
            </span>
          </div>
          {interrupted.length > 0 && !progress && (
            <div className="ms-warn">
              <AlertTriangle size={14} />
              <span className="grow" style={{ flex: 1 }}>
                {interrupted.length} lượt bị ngắt khi đang chờ Muse — prompt có thể ĐÃ được gửi. Đừng gửi lại.
              </span>
              <button type="button" className="ms-btn small" onClick={() => onSync()} disabled={syncing}>
                {syncing ? <Loader2 size={11} className="animate-spin" /> : <History size={11} />} Đọc lại kết quả từ chat (0 tốn lượt)
              </button>
            </div>
          )}
        </div>
        <div className="ms-timeline">
          {items.length === 0 && <div className="ms-empty"><MessageSquare size={18} /><br />Chưa có lượt nào.</div>}
          {items.map(({ turn, parts }) => {
            const long = turn.prompt.length > 240
            const showAccount = several && turn.sent && turn.account_label
            const open = expanded.has(turn.id)
            return (
              <div key={turn.id} className="ms-turn" data-turn-status={turn.status}>
                <div className="ms-turn-meta user">
                  <span className="ms-chip">{turnTag(project, turn)}</span>
                  {showAccount && <span className="ms-chip merged" title="Tài khoản Muse của lượt này">{turn.account_label}</span>}
                  {turn.attachments.length > 0 && <span className="ms-chip"><Paperclip size={10} /> {turn.attachments.length}</span>}
                  <span>{turn.created_at ? new Date(turn.created_at).toLocaleTimeString('vi-VN') : ''}</span>
                </div>
                <div className={`ms-bubble user${long && !open ? ' collapsed' : ''}`}
                  onClick={() => long && setExpanded((cur) => { const n = new Set(cur); if (n.has(turn.id)) n.delete(turn.id); else n.add(turn.id); return n })}>
                  {turn.prompt}
                </div>
                {parts.map((p) => p.kind === 'reply' ? (
                  <div key={p.key} className="ms-bubble muse">{p.text}</div>
                ) : (
                  <div key={p.key} className={`ms-out${p.out.role === 'merged' ? ' merged' : ''}`} data-output-role={p.out.role}>
                    <video src={mediaUrl(p.out.preview_url)} controls preload="metadata" playsInline />
                    <div className="ms-out-bar">
                      <span className="ms-chip">{formatSeconds(p.out.duration_sec)}</span>
                      <span className={`ms-chip${p.out.role === 'merged' ? ' merged' : p.out.role === 'segment' ? ' ok' : ' tight'}`}>{roleLabel(project, p.out)}</span>
                      <span style={{ flex: 1 }} />
                      <button type="button" className="ms-btn small" disabled={!p.out.message_id || Boolean(quoteBlocker(project, p.out))}
                        title={quoteBlocker(project, p.out) || (p.out.message_id ? 'Trích dẫn đúng clip này trong tin nhắn gửi Muse' : 'Thiếu message_id của clip')}
                        onClick={() => onQuote(p.out)}>
                        <Reply size={11} /> Yêu cầu sửa clip này
                      </button>
                      <select className="ms-select" aria-label="Đổi phân loại" value=""
                        onChange={(e) => {
                          const v = e.target.value
                          if (v === 'merged') onReassign(p.out, 'merged')
                          else if (v) onReassign(p.out, 'segment', v)
                        }}>
                        <option value="">Đổi phân loại…</option>
                        {p.out.role !== 'merged' && <option value="merged">→ Bản gộp</option>}
                        {project.segments.map((s) => (
                          <option key={s.id} value={s.id} disabled={p.out.role === 'segment' && p.out.assigned_segment_id === s.id}>→ Đoạn {s.index}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                ))}
                {turn.error && turn.status !== 'waiting' && (
                  <div className={turn.status === 'error' ? 'ms-error' : 'ms-warn'}>
                    <AlertTriangle size={13} /> <span style={{ flex: 1 }}>{turn.error}</span>
                    {turn.status === 'interrupted' && !progress && (
                      <button type="button" className="ms-btn small" onClick={() => onSync(turn.id)} disabled={syncing}>Đọc lại lượt này</button>
                    )}
                  </div>
                )}
              </div>
            )
          })}
          {progress && (
            <div className="ms-progress" role="status">
              <Loader2 size={14} className="animate-spin" />
              <span style={{ flex: 1 }}>{progress.message}</span>
              <span className="ms-hint">{elapsed}s</span>
            </div>
          )}
          <div ref={timelineEnd} />
        </div>
      </section>

      <section className="ms-card ms-composer" aria-label="Chat đạo diễn">
        {quote && (
          <div className="ms-quote">
            <Reply size={12} />
            <span>{buildQuoteSummary(project, quote)}</span>
            <button type="button" className="ms-btn ghost small" aria-label="Bỏ trích dẫn" onClick={() => onQuote(null)}><X size={11} /></button>
          </div>
        )}
        <textarea ref={input} className="ms-textarea auto" rows={2} value={text} maxLength={20000}
          aria-label="Tin nhắn gửi Muse"
          placeholder={quote ? 'Muse nên sửa gì ở clip này? (giọng nói, ánh sáng, biểu cảm…)' : 'Nhắn thẳng cho Muse: “ráp cả 3 đoạn thành bản hoàn chỉnh”, chỉnh giọng, ánh sáng… hoặc một prompt lẻ'}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault()
              void send()
            }
          }} />
        {attachments.length > 0 && (
          <div className="ms-refs">
            {attachments.map((m) => (
              <div className="ms-ref" key={m.id} title={m.name}>
                {m.type === 'image' ? <img src={mediaUrl(m.preview_url)} alt={m.name} /> : <Film size={18} />}
                <button type="button" aria-label="Bỏ đính kèm" onClick={() => setAttachments((cur) => cur.filter((x) => x.id !== m.id))}><X size={10} /></button>
              </div>
            ))}
          </div>
        )}
        <div className="ms-row">
          <button type="button" className="ms-btn small" onClick={() => fileInput.current?.click()}><Paperclip size={11} /> Đính kèm</button>
          <input ref={fileInput} type="file" hidden multiple accept="image/png,image/jpeg,image/webp,video/mp4,video/webm"
            onChange={(e) => { void attach(e.target.files); e.target.value = '' }} />
          <button type="button" className="ms-btn small" onClick={() => onSync()} disabled={syncing || Boolean(progress) || !project.muse_binding.session_id}
            title="Kéo về video / tin nhắn Muse gửi muộn — không gửi gì, không tốn lượt">
            {syncing ? <Loader2 size={11} className="animate-spin" /> : <History size={11} />} Đọc lại từ chat (0 lượt)
          </button>
          <span className="ms-hint" style={{ flex: 1, textAlign: 'right' }}>{chatBlocker || 'Ctrl+Enter để gửi'}</span>
          <button type="button" className="ms-btn primary" onClick={() => void send()} disabled={sending || Boolean(chatBlocker) || !text.trim()}>
            {sending ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />} Gửi ▶
          </button>
        </div>
      </section>
    </div>
  )
}
