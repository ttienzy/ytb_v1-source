import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle, Check, Copy, Download, ExternalLink, FileText, Film, FolderOpen,
  History, ImagePlus, Loader2, MessageSquare, Music, Paperclip, Reply, Send, Star, X,
} from 'lucide-react'
import * as museApi from '../services/museApi'
import { mediaUrl } from '../services/studioApi'
import {
  buildQuoteSummary, formatFileSize, formatSeconds, quoteBlocker, usesSeveralAccounts, type PreviewChoice,
} from '../services/studioLogic'
import type { MediaFile, MuseStudioProject, ReferenceMedia, StudioTurn, TurnCard, TurnOutput } from '../studioTypes'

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
  onUseAsRef: (out: TurnOutput) => void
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
  onReassign, onUseAsRef, onActiveVersion,
}: Props) {
  const [text, setText] = useState('')
  const [attachments, setAttachments] = useState<ReferenceMedia[]>([])
  const [sending, setSending] = useState(false)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [addedRefId, setAddedRefId] = useState<string | null>(null)
  const [lightbox, setLightbox] = useState<{ src: string; title: string } | null>(null)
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
  const outputCount = project.turns.reduce((n, t) => n + t.outputs.length + t.replies.length + (t.cards?.length ?? 0), 0)

  useEffect(() => {
    timelineEnd.current?.scrollIntoView({ block: 'nearest' })
  }, [turnCount, outputCount, Boolean(progress)])

  useEffect(() => {
    if (quote) input.current?.focus()
  }, [quote])

  useEffect(() => {
    if (!lightbox) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setLightbox(null) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lightbox])

  const several = usesSeveralAccounts(project)
  const items = useMemo(() => project.turns.map((turn) => {
    const parts: Array<
      | { seq: number; kind: 'reply'; text: string; options: string[]; key: string }
      | { seq: number; kind: 'out'; out: TurnOutput; key: string }
      | { seq: number; kind: 'card'; card: TurnCard; key: string }
    > = [
      ...turn.replies.map((r) => ({ seq: r.seq, kind: 'reply' as const, text: r.text, options: r.options ?? [], key: `r-${r.seq}-${r.message_id}` })),
      ...turn.outputs.map((o) => ({ seq: o.seq, kind: 'out' as const, out: o, key: o.id })),
      ...(turn.cards ?? []).map((c, idx) => ({ seq: c.seq, kind: 'card' as const, card: c, key: `c-${c.id || c.seq}-${idx}` })),
    ]
    parts.sort((a, b) => a.seq - b.seq)
    return { turn, parts }
  }), [project.turns])

  async function send(overrideText?: string) {
    const body = (overrideText ?? text).trim()
    if (!body || chatBlocker) return
    setSending(true)
    try {
      if (await onSendChat(body, overrideText !== undefined ? [] : attachments)) {
        if (overrideText === undefined) {
          setText('')
          setAttachments([])
        }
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

  function attachExistingOutput(out: TurnOutput) {
    if (!out.local_path) return
    const ref: ReferenceMedia = {
      id: `outref_${out.id}`,
      name: out.label || out.filename,
      path: out.local_path,
      type: out.media_kind ?? 'file',
      preview_url: out.preview_url,
      size: out.file_size,
    }
    setAttachments((cur) => (cur.some((x) => x.path === ref.path) ? cur : [...cur, ref]))
    input.current?.focus()
  }

  function copyValue(key: string, value: string) {
    if (!value) return
    navigator.clipboard.writeText(value)
    setCopiedKey(key)
    setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1500)
  }

  function downloadUrl(previewUrl: string): string {
    const full = mediaUrl(previewUrl)
    return `${full}${full.includes('?') ? '&' : '?'}download=1`
  }

  function handleUseAsRef(out: TurnOutput) {
    onUseAsRef(out)
    setAddedRefId(out.id)
    setTimeout(() => setAddedRefId((cur) => (cur === out.id ? null : cur)), 1800)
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
          <button type="button" className="ms-btn small" onClick={() => current?.local_path && copyValue('player', current.local_path)} disabled={!current}>
            {copiedKey === 'player' ? <Check size={11} /> : <Copy size={11} />} Sao chép đường dẫn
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
                {parts.map((p) => {
                  if (p.kind === 'reply') {
                    return (
                      <div key={p.key} className="ms-bubble-wrap">
                        <div className="ms-bubble muse">
                          <span>{p.text}</span>
                          <button type="button" className="ms-bubble-copy" title="Sao chép tin nhắn"
                            onClick={() => copyValue(p.key, p.text)}>
                            {copiedKey === p.key ? <Check size={11} /> : <Copy size={11} />}
                          </button>
                        </div>
                        {p.options.length > 0 && (
                          <div className="ms-options">
                            {p.options.map((opt) => (
                              <button key={opt} type="button" className="ms-btn small"
                                disabled={sending || Boolean(chatBlocker)}
                                onClick={() => void send(opt)}>
                                {opt}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )
                  }
                  if (p.kind === 'card') {
                    const c = p.card
                    const safeUrl = c.url && /^https?:\/\//i.test(c.url) ? c.url : null
                    return (
                      <div key={p.key} className="ms-card-out">
                        <div className="ms-card-out-head">
                          <ExternalLink size={13} />
                          <strong className="ms-card-out-title">{c.title}</strong>
                          {c.status && <span className="ms-chip">{c.status}</span>}
                        </div>
                        {c.subtitle && <div className="ms-hint">{c.subtitle}</div>}
                        {safeUrl && (
                          <div className="ms-row" style={{ marginTop: 4 }}>
                            <a className="ms-btn small" href={safeUrl} target="_blank" rel="noopener noreferrer">
                              <ExternalLink size={11} /> Mở liên kết
                            </a>
                            <button type="button" className="ms-btn small" onClick={() => copyValue(p.key, safeUrl)}>
                              {copiedKey === p.key ? <Check size={11} /> : <Copy size={11} />} Sao chép link
                            </button>
                          </div>
                        )}
                      </div>
                    )
                  }
                  const out = p.out
                  const kind = out.media_kind ?? 'video'
                  if (kind === 'image') {
                    const imgSrc = mediaUrl(out.preview_url)
                    return (
                      <div key={p.key} className="ms-out ms-out-asset" data-output-kind="image">
                        <img className="ms-out-img" src={imgSrc} alt={out.label || out.filename}
                          loading="lazy" onClick={() => setLightbox({ src: imgSrc, title: out.label || out.filename })} />
                        <div className="ms-out-bar">
                          <span className="ms-chip ok">Ảnh</span>
                          {out.file_size > 0 && <span className="ms-chip">{formatFileSize(out.file_size)}</span>}
                          <span style={{ flex: 1 }} />
                          <button type="button" className="ms-btn small" title="Thêm ảnh này vào kho Ảnh tham chiếu của dự án"
                            onClick={() => handleUseAsRef(out)}>
                            {addedRefId === out.id ? <Check size={11} /> : <ImagePlus size={11} />}
                            {addedRefId === out.id ? 'Đã thêm tham chiếu' : '+ Ảnh tham chiếu'}
                          </button>
                          <button type="button" className="ms-btn small" title="Đính kèm ảnh này vào ô chat để gửi tiếp"
                            onClick={() => attachExistingOutput(out)}>
                            <Paperclip size={11} /> Đính chat
                          </button>
                          {out.message_id && (
                            <button type="button" className="ms-btn small" disabled={Boolean(quoteBlocker(project, out))}
                              title={quoteBlocker(project, out) || 'Trích dẫn đúng ảnh này để yêu cầu Muse chỉnh sửa'}
                              onClick={() => onQuote(out)}>
                              <Reply size={11} /> Sửa ảnh
                            </button>
                          )}
                          <a className="ms-btn small" href={downloadUrl(out.preview_url)} download={out.filename} title="Tải ảnh về">
                            <Download size={11} />
                          </a>
                          <button type="button" className="ms-btn small" title="Sao chép đường dẫn file trên máy"
                            onClick={() => copyValue(out.id, out.local_path)}>
                            {copiedKey === out.id ? <Check size={11} /> : <Copy size={11} />}
                          </button>
                        </div>
                      </div>
                    )
                  }
                  if (kind === 'audio') {
                    return (
                      <div key={p.key} className="ms-out ms-out-asset" data-output-kind="audio">
                        <div className="ms-out-file">
                          <Music size={15} />
                          <span className="ms-out-file-name" title={out.label || out.filename}>{out.label || out.filename}</span>
                          {out.file_size > 0 && <span className="ms-chip">{formatFileSize(out.file_size)}</span>}
                        </div>
                        <audio className="ms-out-audio" controls preload="metadata" src={mediaUrl(out.preview_url)} />
                        <div className="ms-out-bar">
                          <span className="ms-chip ok">Âm thanh</span>
                          <span style={{ flex: 1 }} />
                          <button type="button" className="ms-btn small" onClick={() => attachExistingOutput(out)}>
                            <Paperclip size={11} /> Đính chat
                          </button>
                          <a className="ms-btn small" href={downloadUrl(out.preview_url)} download={out.filename}>
                            <Download size={11} /> Tải về
                          </a>
                          <button type="button" className="ms-btn small" title="Sao chép đường dẫn"
                            onClick={() => copyValue(out.id, out.local_path)}>
                            {copiedKey === out.id ? <Check size={11} /> : <Copy size={11} />}
                          </button>
                        </div>
                      </div>
                    )
                  }
                  if (kind === 'file') {
                    return (
                      <div key={p.key} className="ms-out ms-out-asset" data-output-kind="file">
                        <div className="ms-out-file">
                          <FileText size={16} />
                          <span className="ms-out-file-name" title={out.label || out.filename}>{out.label || out.filename}</span>
                          {out.file_size > 0 && <span className="ms-chip">{formatFileSize(out.file_size)}</span>}
                        </div>
                        <div className="ms-out-bar">
                          <span className="ms-chip">Tệp</span>
                          <span style={{ flex: 1 }} />
                          <button type="button" className="ms-btn small" onClick={() => attachExistingOutput(out)}>
                            <Paperclip size={11} /> Đính chat
                          </button>
                          <a className="ms-btn small" href={downloadUrl(out.preview_url)} download={out.filename}>
                            <Download size={11} /> Tải về
                          </a>
                          <button type="button" className="ms-btn small" title="Sao chép đường dẫn"
                            onClick={() => copyValue(out.id, out.local_path)}>
                            {copiedKey === out.id ? <Check size={11} /> : <Copy size={11} />}
                          </button>
                        </div>
                      </div>
                    )
                  }
                  return (
                    <div key={p.key} className={`ms-out${out.role === 'merged' ? ' merged' : ''}`} data-output-role={out.role}>
                      <video src={mediaUrl(out.preview_url)} controls preload="metadata" playsInline />
                      <div className="ms-out-bar">
                        <span className="ms-chip">{formatSeconds(out.duration_sec)}</span>
                        <span className={`ms-chip${out.role === 'merged' ? ' merged' : out.role === 'segment' ? ' ok' : ' tight'}`}>{roleLabel(project, out)}</span>
                        <span style={{ flex: 1 }} />
                        <button type="button" className="ms-btn small" disabled={!out.message_id || Boolean(quoteBlocker(project, out))}
                          title={quoteBlocker(project, out) || (out.message_id ? 'Trích dẫn đúng clip này trong tin nhắn gửi Muse' : 'Thiếu message_id của clip')}
                          onClick={() => onQuote(out)}>
                          <Reply size={11} /> Yêu cầu sửa clip này
                        </button>
                        <select className="ms-select" aria-label="Đổi phân loại" value=""
                          onChange={(e) => {
                            const v = e.target.value
                            if (v === 'merged') onReassign(out, 'merged')
                            else if (v) onReassign(out, 'segment', v)
                          }}>
                          <option value="">Đổi phân loại…</option>
                          {out.role !== 'merged' && <option value="merged">→ Bản gộp</option>}
                          {project.segments.map((s) => (
                            <option key={s.id} value={s.id} disabled={out.role === 'segment' && out.assigned_segment_id === s.id}>→ Đoạn {s.index}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                  )
                })}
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
          placeholder={quote ? 'Muse nên sửa gì ở tệp này? (giọng nói, ánh sáng, biểu cảm, chi tiết ảnh…)' : 'Nhắn thẳng cho Muse: tạo ảnh, tạo/ráp video, xuất âm thanh hoặc tệp, chỉnh giọng, ánh sáng…'}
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
                {m.type === 'image' ? <img src={mediaUrl(m.preview_url)} alt={m.name} />
                  : m.type === 'video' ? <Film size={18} />
                  : m.type === 'audio' ? <Music size={18} />
                  : <FileText size={18} />}
                <button type="button" aria-label="Bỏ đính kèm" onClick={() => setAttachments((cur) => cur.filter((x) => x.id !== m.id))}><X size={10} /></button>
              </div>
            ))}
          </div>
        )}
        <div className="ms-row">
          <button type="button" className="ms-btn small" onClick={() => fileInput.current?.click()}><Paperclip size={11} /> Đính kèm</button>
          <input ref={fileInput} type="file" hidden multiple
            accept="image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime,audio/mpeg,audio/wav,audio/ogg,audio/mp4,.mp3,.wav,.m4a,.ogg,.pdf,.txt,.md,.json,.csv,.srt,.docx,.xlsx,.zip"
            onChange={(e) => { void attach(e.target.files); e.target.value = '' }} />
          <button type="button" className="ms-btn small" onClick={() => onSync()} disabled={syncing || Boolean(progress) || !project.muse_binding.session_id}
            title="Kéo về video / ảnh / tệp / tin nhắn Muse gửi muộn — không gửi gì, không tốn lượt">
            {syncing ? <Loader2 size={11} className="animate-spin" /> : <History size={11} />} Đọc lại từ chat (0 lượt)
          </button>
          <span className="ms-hint" style={{ flex: 1, textAlign: 'right' }}>{chatBlocker || 'Ctrl+Enter để gửi'}</span>
          <button type="button" className="ms-btn primary" onClick={() => void send()} disabled={sending || Boolean(chatBlocker) || !text.trim()}>
            {sending ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />} Gửi ▶
          </button>
        </div>
      </section>
      {lightbox && (
        <div className="ms-lightbox" role="dialog" aria-modal="true" onClick={() => setLightbox(null)}>
          <div className="ms-lightbox-box" onClick={(e) => e.stopPropagation()}>
            <div className="ms-lightbox-bar">
              <span>{lightbox.title}</span>
              <button type="button" className="ms-btn small" onClick={() => setLightbox(null)}><X size={12} /> Đóng</button>
            </div>
            <img src={lightbox.src} alt={lightbox.title} />
          </div>
        </div>
      )}
    </div>
  )
}
