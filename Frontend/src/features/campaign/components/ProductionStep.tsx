import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  Check,
  Clapperboard,
  Eye,
  Film,
  Link2,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react'
import {
  artifactUrl,
  cancelRun,
  editArtifact,
  fetchArtifactJson,
  previewStepPrompt,
  reroll,
  resolveRun,
  selectArtifact,
  setPin,
  uploadSegmentClip,
} from '../services/campaignApi.ts'
import {
  adaptScriptDoc,
  countSyllables,
  describeElement,
  elementLabel,
  errorMessage,
  estimateChainCredits,
  estimateSegmentCredits,
  maxSyllables,
  progressText,
  readStrategy,
} from '../services/campaignView.ts'
import type {
  ArtifactView,
  CampaignState,
  ClipPreview,
  ElementState,
  ScriptDoc,
  ScriptSegment,
  Tier,
} from '../types.ts'
import type { Confirm } from '../../../shared/ConfirmDialog'
import type { FlowState } from '../../topbar/topbarLogic'
import { useUnsaved } from '../hooks/useUnsaved.ts'
import { AutoText, Badge, Fold, RunError, SaveBar } from './Common.tsx'

interface Props {
  campaignId: string
  state: CampaignState
  artifacts: ArtifactView[]
  busy: boolean
  tier: Tier
  onTier: (tier: Tier) => void
  flow: FlowState
  confirm: Confirm
  onChanged: () => Promise<void>
  onRun: (target: string, elements?: string[], tier?: Tier) => Promise<void>
  onError: (message: string) => void
  onPreview: (src: string) => void
  onNext: () => void
}

const ROLE_LABELS: Record<string, string> = {
  main: 'Ảnh chính',
  angle: 'Góc phụ',
  detail: 'Cận chi tiết',
  context: 'Bối cảnh',
}

export function ProductionStep({
  campaignId,
  state,
  artifacts,
  busy,
  tier,
  onTier,
  flow,
  confirm,
  onChanged,
  onRun,
  onError,
  onPreview,
  onNext,
}: Props) {
  const steps = useMemo(() => state.blocks.flatMap(b => b.steps), [state])
  const scriptEl = steps.find(s => s.key === 'script')?.elements[0]
  const clipEls = useMemo(
    () => (steps.find(s => s.key === 'clip')?.elements ?? []).filter(e => e.element_key),
    [steps],
  )
  const strategy = useMemo(() => readStrategy(state), [state])
  const hasProducts = !!steps.find(s => s.key === 'product_assets')?.elements[0]?.selected_artifact_id

  const runningScript = !!scriptEl?.active_run
  const runningClips = clipEls.some(e => !!e.active_run)
  const running = !!state.active_exec || runningScript || runningClips

  const [savedDoc, setSavedDoc] = useState<ScriptDoc | null>(null)
  const [draft, setDraft] = useState<ScriptDoc | null>(null)
  const [savingScript, setSavingScript] = useState(false)
  const [uploadingKey, setUploadingKey] = useState('')
  const [previews, setPreviews] = useState<Record<string, ClipPreview | null>>({})
  const [previewBusy, setPreviewBusy] = useState<Record<string, boolean>>({})
  const uploadInputRef = useRef<HTMLInputElement>(null)
  const uploadTargetKey = useRef<string>('')

  useEffect(() => {
    let alive = true
    const id = scriptEl?.selected_artifact_id
    if (!id) {
      setSavedDoc(null)
      setDraft(null)
      return
    }
    fetchArtifactJson<unknown>(id)
      .then(raw => {
        if (!alive) return
        const adapted = adaptScriptDoc(raw)
        setSavedDoc(adapted)
        setDraft(adapted)
      })
      .catch(() => {
        if (alive) {
          setSavedDoc(null)
          setDraft(null)
        }
      })
    return () => { alive = false }
  }, [scriptEl?.selected_artifact_id])

  const dirty = useMemo(() => {
    if (!savedDoc || !draft) return false
    return JSON.stringify(savedDoc) !== JSON.stringify(draft)
  }, [savedDoc, draft])

  useUnsaved('script', 'Kịch bản từng đoạn', dirty)

  const segments = draft?.items ?? []
  const totalSeconds = segments.reduce((sum, s) => sum + s.duration, 0)
  const totalCreditEst = estimateChainCredits(segments.map(s => s.duration), tier)

  const clipMap = useMemo(() => new Map(clipEls.map(e => [e.element_key, e])), [clipEls])
  const allClipsDone = segments.length > 0 && segments.every(s => !!clipMap.get(s.key)?.selected_artifact_id)
  const doneCount = segments.filter(s => !!clipMap.get(s.key)?.selected_artifact_id).length

  const updateSegment = (idx: number, patch: Partial<ScriptSegment>) => {
    setDraft(cur => {
      if (!cur) return cur
      const items = cur.items.map((it, i) => {
        if (i !== idx) return it
        const nextDur = patch.duration ?? it.duration
        return { ...it, ...patch, max_syllables: maxSyllables(nextDur) }
      })
      return {
        ...cur,
        items,
        total_seconds: items.reduce((sum, x) => sum + x.duration, 0),
        chained: items.length > 1,
      }
    })
  }

  const addSegment = () => {
    setDraft(cur => {
      if (!cur || cur.items.length >= 6) return cur
      const nextIdx = cur.items.length + 1
      const nextSeg: ScriptSegment = {
        key: `seg:${nextIdx}`,
        index: nextIdx,
        title: `Đoạn ${nextIdx} — Tiếp nối & Chốt đơn`,
        duration: 15,
        ref_roles: ['main', 'detail'],
        camera_style: 'Smooth continuation camera movement focusing on product details',
        visual_prompt: `[0-5s] Smoothly continue from the exact final frame of the previous segment with consistent lighting and product placement.\n[5-11s] Glide smoothly into close-up product showcase highlighting real textures and benefits.\n[11-15s] Hero final product presentation with clean framing for call-to-action.`,
        summary_vi: 'Nối mượt từ cảnh trước, cận cảnh chi tiết sản phẩm và chốt kêu gọi hành động.',
        voiceover: '',
        on_screen_text: cur.cta || 'Xem ngay trong giỏ hàng',
        max_syllables: maxSyllables(15),
        continuation: true,
      }
      const items = [...cur.items, nextSeg]
      return { ...cur, items, total_seconds: items.reduce((s, x) => s + x.duration, 0), chained: items.length > 1 }
    })
  }

  const removeSegment = (idx: number) => {
    setDraft(cur => {
      if (!cur || cur.items.length <= 1) return cur
      const items = cur.items
        .filter((_, i) => i !== idx)
        .map((it, i) => ({ ...it, key: `seg:${i + 1}`, index: i + 1, continuation: i > 0 }))
      return { ...cur, items, total_seconds: items.reduce((s, x) => s + x.duration, 0), chained: items.length > 1 }
    })
  }

  const saveScript = async (): Promise<boolean> => {
    if (!draft) return false
    setSavingScript(true)
    try {
      await editArtifact(campaignId, 'script', draft)
      await onChanged()
      return true
    } catch (e) {
      onError(errorMessage(e))
      return false
    } finally {
      setSavingScript(false)
    }
  }

  const ensureSavedThen = async (fn: () => Promise<void>) => {
    if (dirty) {
      const ok = await saveScript()
      if (!ok) return
    }
    await fn()
  }

  const handleGenerateScript = async () => {
    try {
      if (scriptEl?.selected_artifact_id) {
        await reroll(campaignId, 'script')
      }
      await onRun('script')
    } catch (e) {
      onError(errorMessage(e))
    }
  }

  const handleRunClip = async (segKey: string, forceReroll = false) => {
    await ensureSavedThen(async () => {
      try {
        const el = clipMap.get(segKey)
        if (el?.pinned) {
          await setPin(campaignId, 'clip', false, segKey)
        }
        if (forceReroll) {
          await reroll(campaignId, 'clip', segKey)
        }
        await onRun('clip', [segKey], tier)
      } catch (e) {
        onError(errorMessage(e))
      }
    })
  }

  const handleRunChain = async () => {
    await ensureSavedThen(async () => {
      await onRun('clip', undefined, tier)
    })
  }

  const triggerUploadClip = (segKey: string) => {
    uploadTargetKey.current = segKey
    uploadInputRef.current?.click()
  }

  const handleUploadFile = async (file: File | undefined) => {
    const segKey = uploadTargetKey.current
    if (!file || !segKey) return
    setUploadingKey(segKey)
    try {
      await uploadSegmentClip(campaignId, segKey, file)
      await onChanged()
    } catch (e) {
      onError(errorMessage(e))
    } finally {
      setUploadingKey('')
      if (uploadInputRef.current) uploadInputRef.current.value = ''
    }
  }

  const handleResolveUnknown = async (el: ElementState) => {
    const runId = el.last_run?.id
    if (!runId) return
    const ok = await confirm({
      title: 'Xác nhận lệnh trước chưa gửi lên Google Flow?',
      message: 'Chỉ xác nhận sau khi bạn đã kiểm tra tab Google Flow và chắc chắn KHÔNG có video nào đang/đã tạo từ lệnh cũ, tránh mất credit 2 lần.',
      confirmLabel: 'Xác nhận chưa gửi',
      danger: true,
    })
    if (!ok) return
    try {
      await resolveRun(runId)
      await onChanged()
    } catch (e) {
      onError(errorMessage(e))
    }
  }

  const loadPreview = async (segKey: string) => {
    setPreviewBusy(cur => ({ ...cur, [segKey]: true }))
    try {
      const p = await previewStepPrompt<ClipPreview>(campaignId, 'clip', segKey, tier)
      setPreviews(cur => ({ ...cur, [segKey]: p }))
    } catch (e) {
      onError(errorMessage(e))
    } finally {
      setPreviewBusy(cur => ({ ...cur, [segKey]: false }))
    }
  }

  const getVideoArtifacts = (segKey: string) =>
    artifacts.filter(a => a.step_key === 'clip' && a.element_key === segKey && a.kind === 'video')

  const getLastFrameId = (videoArt: ArtifactView | undefined, segKey: string): string | null => {
    const fromMeta = videoArt?.meta?.last_frame_artifact_id
    if (typeof fromMeta === 'string' && fromMeta) return fromMeta
    const sibling = artifacts.find(
      a => a.step_key === 'clip' && a.element_key === segKey && a.kind === 'image' && a.meta?.role === 'last_frame',
    )
    return sibling?.id ?? null
  }

  return (
    <div className="cp-col" data-testid="production-step">
      <input
        ref={uploadInputRef}
        type="file"
        accept="video/mp4,video/quicktime,video/webm"
        hidden
        onChange={e => void handleUploadFile(e.target.files?.[0])}
      />

      {/* Thanh điều khiển đầu Bước 2 */}
      <section className="cp-card cp-prod-bar">
        <div className="cp-row cp-prod-top">
          <div>
            <h3 className="cp-h3-tight">
              Kịch bản & Sản xuất Video Flow Omni 1.2
              {segments.length > 0 && (
                <span className="cp-tag" style={{ marginLeft: 8 }}>
                  {segments.length} đoạn · {totalSeconds}s · {doneCount}/{segments.length} xong
                </span>
              )}
            </h3>
            <p className="cp-note">
              {strategy.subject_mode === 'product_only'
                ? 'Chế độ Chỉ sản phẩm (Không mặt) — gửi tối đa 3 ảnh sản phẩm đa góc.'
                : 'Chế độ Có nhân vật — kết hợp ảnh nhân vật + ảnh sản phẩm.'}
              {segments.length > 1 ? ' Tạo tuần tự: tự trích frame cuối đoạn trước làm Ảnh #1 cho đoạn sau.' : ' 1 đoạn duy nhất gửi thẳng lên Flow.'}
            </p>
          </div>

          <div className="cp-row cp-push">
            {/* Chọn độ phân giải Flow */}
            <div className="cp-tier-pill" role="radiogroup" aria-label="Độ phân giải Flow">
              <button
                type="button"
                className={tier === 'draft' ? 'is-active' : ''}
                onClick={() => onTier('draft')}
                data-testid="tier-draft"
                title="360p: 1 cr/s tới 10s, 2 cr/s sau đó — rẻ để test"
              >
                360p (rẻ)
              </button>
              <button
                type="button"
                className={tier === 'final' ? 'is-active' : ''}
                onClick={() => onTier('final')}
                data-testid="tier-final"
                title="720p: 3 cr/s tới 10s, 6 cr/s sau đó — sắc nét để đăng"
              >
                720p (nét)
              </button>
            </div>

            <button
              type="button"
              className="btn-g cp-small"
              disabled={!hasProducts || busy || running}
              onClick={() => void handleGenerateScript()}
              data-testid="generate-script-btn"
            >
              {runningScript ? <Loader2 size={14} className="spinning" /> : <Sparkles size={14} />}
              {draft ? 'Viết lại kịch bản' : 'Viết kịch bản bằng AI'}
            </button>

            {running ? (
              <button
                type="button"
                className="btn-g cp-small is-danger"
                onClick={() => void cancelRun(campaignId).then(onChanged).catch(e => onError(errorMessage(e)))}
              >
                <Square size={13} /> Dừng chạy
              </button>
            ) : (
              segments.length > 0 && (
                <button
                  type="button"
                  className="btn-p cp-small"
                  disabled={busy || running}
                  onClick={() => void handleRunChain()}
                  data-testid="run-chain-btn"
                >
                  <Clapperboard size={14} />
                  {segments.length === 1
                    ? `Tạo video ${segments[0].duration}s (~${totalCreditEst}cr)`
                    : `Chạy liền một mạch (${segments.length} đoạn · ~${totalCreditEst}cr)`}
                </button>
              )
            )}
          </div>
        </div>

        {flow === 'off' && (
          <div className="cp-warn-inline">
            <AlertTriangle size={15} />
            <span>Google Flow chưa kết nối extension. Hãy mở tab Google Flow đã đăng nhập trên Chrome trước khi bấm tạo video.</span>
          </div>
        )}

        {runningScript && scriptEl?.progress && (
          <p className="cp-running-note">
            <Loader2 size={14} className="spinning" /> {progressText(scriptEl.progress)}
          </p>
        )}
        {scriptEl?.last_run?.state === 'error' && <RunError text={scriptEl.last_run.error} prefix="Lỗi viết kịch bản" />}
      </section>

      {/* Chưa có kịch bản */}
      {!draft ? (
        <section className="cp-card cp-empty-stage">
          <Sparkles size={28} />
          <h3>Chưa có kịch bản</h3>
          <p className="cp-hint">
            Bấm “Viết kịch bản bằng AI” để AI đọc trực tiếp ảnh sản phẩm thật của bạn và chia kịch bản theo đúng gói thời lượng đã chọn (0 credit Flow).
          </p>
          <button
            type="button"
            className="btn-p"
            disabled={!hasProducts || busy || running}
            onClick={() => void handleGenerateScript()}
          >
            {runningScript ? <Loader2 size={15} className="spinning" /> : <Sparkles size={15} />}
            Viết kịch bản AI ngay (0 credit)
          </button>
        </section>
      ) : (
        <>
          {/* Danh sách từng đoạn & mũi tên nối frame cuối */}
          <div className="cp-chain-list">
            {segments.map((seg, idx) => {
              const el = clipMap.get(seg.key)
              const prevSeg = idx > 0 ? segments[idx - 1] : null
              const prevEl = prevSeg ? clipMap.get(prevSeg.key) : undefined
              const waitingPrev = idx > 0 && !prevEl?.selected_artifact_id
              const videos = getVideoArtifacts(seg.key)
              const selectedVid = videos.find(v => v.id === el?.selected_artifact_id) ?? videos[0]
              const lastFrameId = getLastFrameId(selectedVid, seg.key)
              const segCredit = estimateSegmentCredits(seg.duration, tier)
              const syl = countSyllables(seg.voiceover)
              const maxSyl = maxSyllables(seg.duration)
              const unknownRun = el?.last_run?.state === 'unknown'
              const isUploading = uploadingKey === seg.key

              return (
                <div key={seg.key} className="cp-chain-item" data-testid={`segment-${seg.key}`}>
                  <section className={`cp-card cp-seg-card ${waitingPrev ? 'is-waiting' : ''} ${selectedVid ? 'is-ready' : ''}`}>
                    {/* Header đoạn */}
                    <div className="cp-row cp-seg-head">
                      <span className="cp-seg-num">{elementLabel(seg.key)}</span>
                      {idx > 0 && (
                        <span className="cp-tag cp-tag-chain">
                          <Link2 size={11} /> Nối từ frame cuối {elementLabel(prevSeg!.key)}
                        </span>
                      )}
                      <input
                        className="cp-input cp-seg-title-input"
                        value={seg.title}
                        aria-label={`Tiêu đề ${seg.key}`}
                        onChange={e => updateSegment(idx, { title: e.target.value })}
                      />
                      <select
                        className="cp-input cp-seg-dur"
                        value={seg.duration}
                        aria-label={`Thời lượng ${seg.key}`}
                        onChange={e => updateSegment(idx, { duration: Number(e.target.value) })}
                      >
                        {Array.from({ length: 13 }, (_, k) => k + 3).map(n => (
                          <option key={n} value={n}>{n}s (~{estimateSegmentCredits(n, tier)}cr)</option>
                        ))}
                      </select>
                      <Badge badge={describeElement(el)} />
                      {segments.length > 1 && (
                        <button
                          type="button"
                          className="cp-icon-btn"
                          title="Xóa đoạn này"
                          aria-label={`Xóa ${seg.key}`}
                          disabled={running}
                          onClick={() => removeSegment(idx)}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>

                    {el?.active_run && el.progress && (
                      <p className="cp-running-note">
                        <Loader2 size={13} className="spinning" /> {progressText(el.progress)}
                      </p>
                    )}

                    {unknownRun && el && (
                      <div className="cp-warn-inline is-danger">
                        <AlertTriangle size={15} />
                        <span>
                          Lần chạy trước chưa rõ kết quả (có thể đã gửi lên Flow). Kiểm tra tab Google Flow trước khi tạo lại để tránh mất credit 2 lần.
                        </span>
                        <button type="button" className="btn-g cp-small cp-push" onClick={() => void handleResolveUnknown(el)}>
                          Xác nhận chưa gửi
                        </button>
                      </div>
                    )}

                    {el?.last_run?.state === 'error' && <RunError text={el.last_run.error} prefix={`Lỗi ${elementLabel(seg.key)}`} />}

                    {/* 2 cột: trái = chỉnh kịch bản; phải = video + nút chạy */}
                    <div className="cp-seg-body">
                      <div className="cp-col">
                        <label className="cp-field">
                          <span>Mô tả cảnh (tiếng Việt)</span>
                          <AutoText
                            label={`Mô tả ${seg.key}`}
                            value={seg.summary_vi}
                            minRows={2}
                            onChange={v => updateSegment(idx, { summary_vi: v })}
                          />
                        </label>

                        <div className="cp-form-grid">
                          <label className="cp-field">
                            <span>
                              Lời thoại / Audio{' '}
                              <small className={syl > maxSyl ? 'cp-over' : ''}>({syl}/{maxSyl} âm tiết)</small>
                            </span>
                            <AutoText
                              label={`Lời thoại ${seg.key}`}
                              value={seg.voiceover}
                              minRows={2}
                              placeholder="Để trống nếu chỉ dùng âm thanh SFX / nhạc nền"
                              onChange={v => updateSegment(idx, { voiceover: v })}
                            />
                          </label>
                          <label className="cp-field">
                            <span>Chữ nổi trên màn hình</span>
                            <AutoText
                              label={`Chữ màn hình ${seg.key}`}
                              value={seg.on_screen_text}
                              minRows={2}
                              placeholder="Câu ngắn 4–8 từ ghim trên video"
                              onChange={v => updateSegment(idx, { on_screen_text: v })}
                            />
                          </label>
                        </div>

                        <Fold
                          title="Prompt tiếng Anh gửi Google Flow & Ảnh tham chiếu"
                          meta={seg.ref_roles.map(r => ROLE_LABELS[r] || r).join(' · ')}
                        >
                          <label className="cp-field">
                            <span>Prompt diễn biến theo mốc giây (English)</span>
                            <AutoText
                              label={`Prompt Flow ${seg.key}`}
                              value={seg.visual_prompt}
                              minRows={4}
                              onChange={v => updateSegment(idx, { visual_prompt: v })}
                            />
                          </label>
                          <div className="cp-row">
                            <button
                              type="button"
                              className="btn-g cp-small"
                              disabled={waitingPrev || previewBusy[seg.key]}
                              onClick={() => void loadPreview(seg.key)}
                            >
                              {previewBusy[seg.key] ? <Loader2 size={12} className="spinning" /> : <Eye size={12} />}
                              Xem chính xác ảnh & prompt sẽ gửi
                            </button>
                          </div>
                          {previews[seg.key] && (
                            <div className="cp-preview-box">
                              <div className="cp-ref-strip">
                                {previews[seg.key]!.ref_order.map((ref, rIdx) => (
                                  <div key={rIdx} className="cp-ref-chip">
                                    <span>Ảnh #{rIdx + 1}: {ref.label || ref.role}</span>
                                    {ref.artifact_id && (
                                      <img
                                        src={artifactUrl(ref.artifact_id)}
                                        alt={ref.label || ref.role}
                                        onClick={() => onPreview(artifactUrl(ref.artifact_id!))}
                                      />
                                    )}
                                  </div>
                                ))}
                              </div>
                              <pre className="cp-pre">{previews[seg.key]!.prompt}</pre>
                            </div>
                          )}
                        </Fold>
                      </div>

                      {/* Cột phải: Video preview & hành động */}
                      <div className="cp-seg-media">
                        {selectedVid ? (
                          <div className="cp-seg-video-wrap">
                            <video key={selectedVid.id} src={artifactUrl(selectedVid.id)} controls playsInline className="cp-seg-video" />
                            <div className="cp-row cp-seg-vid-meta">
                              <small>
                                {selectedVid.meta?.source === 'manual_upload'
                                  ? `Clip thật · ${selectedVid.meta?.filename || 'đã tải lên'}`
                                  : `Flow · ${selectedVid.meta?.resolution || tier} · ${selectedVid.meta?.duration || seg.duration}s`}
                              </small>
                              {videos.length > 1 && (
                                <select
                                  className="cp-input cp-ver-select"
                                  value={selectedVid.id}
                                  onChange={e => void selectArtifact(campaignId, 'clip', e.target.value, seg.key).then(onChanged).catch(err => onError(errorMessage(err)))}
                                >
                                  {videos.map((v, vi) => (
                                    <option key={v.id} value={v.id}>
                                      Bản #{videos.length - vi} ({v.meta?.resolution || v.meta?.source || 'clip'})
                                    </option>
                                  ))}
                                </select>
                              )}
                            </div>
                          </div>
                        ) : (
                          <div className="cp-seg-placeholder">
                            {waitingPrev ? (
                              <>
                                <Lock size={22} />
                                <strong>Chờ {elementLabel(prevSeg!.key)} hoàn thành</strong>
                                <small>Sẽ tự lấy frame cuối của {elementLabel(prevSeg!.key)} làm Ảnh #1 để nối liền mạch.</small>
                              </>
                            ) : (
                              <>
                                <Film size={24} />
                                <strong>Chưa có video ({seg.duration}s)</strong>
                                <small>Dự kiến ~{segCredit} credit Flow ({tier === 'final' ? '720p' : '360p'})</small>
                              </>
                            )}
                          </div>
                        )}

                        <div className="cp-seg-actions">
                          <button
                            type="button"
                            className={selectedVid ? 'btn-g cp-small' : 'btn-p cp-small'}
                            disabled={waitingPrev || busy || running || unknownRun}
                            onClick={() => void handleRunClip(seg.key, !!selectedVid)}
                            data-testid={`run-clip-${seg.key}`}
                          >
                            {el?.active_run ? <Loader2 size={13} className="spinning" /> : selectedVid ? <RefreshCw size={13} /> : <Clapperboard size={13} />}
                            {selectedVid ? `Tạo lại (~${segCredit}cr)` : `Tạo đoạn này (~${segCredit}cr)`}
                          </button>

                          <button
                            type="button"
                            className="btn-g cp-small"
                            disabled={running || isUploading}
                            onClick={() => triggerUploadClip(seg.key)}
                            title="Tải video thật từ điện thoại/studio vào đoạn này (0 credit); đoạn AI tiếp theo sẽ tự nối từ frame cuối của clip thật"
                            data-testid={`upload-clip-${seg.key}`}
                          >
                            {isUploading ? <Loader2 size={13} className="spinning" /> : <Upload size={13} />}
                            Tải clip thật
                          </button>

                          {el?.pinned && (
                            <button
                              type="button"
                              className="btn-g cp-small"
                              disabled={running}
                              title="Bỏ ghim để cho phép Flow tạo đè lại đoạn này"
                              onClick={() => void setPin(campaignId, 'clip', false, seg.key).then(onChanged).catch(e => onError(errorMessage(e)))}
                            >
                              <Unlock size={12} /> Mở khóa
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </section>

                  {/* Mũi tên nối khung cuối giữa Đoạn i -> Đoạn i+1 */}
                  {idx < segments.length - 1 && (
                    <div className="cp-chain-link" data-testid={`chain-link-${seg.key}`}>
                      <ArrowDown size={16} />
                      {lastFrameId ? (
                        <div className="cp-chain-thumb">
                          <img
                            src={artifactUrl(lastFrameId)}
                            alt={`Frame cuối ${elementLabel(seg.key)}`}
                            onClick={() => onPreview(artifactUrl(lastFrameId))}
                          />
                          <span>
                            <Check size={12} /> Frame cuối {elementLabel(seg.key)} → tự gán làm <strong>Ảnh #1</strong> cho {elementLabel(segments[idx + 1].key)}
                          </span>
                        </div>
                      ) : (
                        <span className="cp-note">
                          Sau khi {elementLabel(seg.key)} xong, hệ thống sẽ tự trích frame cuối làm Ảnh #1 cho {elementLabel(segments[idx + 1].key)}.
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>

          {/* Chân trang Bước 2 */}
          <div className="cp-step-footer cp-card">
            <button
              type="button"
              className="btn-g cp-small"
              disabled={segments.length >= 6 || running}
              onClick={addSegment}
              data-testid="add-segment-btn"
            >
              <Plus size={14} /> Thêm đoạn nối tiếp ({segments.length}/6)
            </button>
            <button
              type="button"
              className="btn-p cp-push"
              disabled={!allClipsDone || running}
              onClick={() => void ensureSavedThen(async () => onNext())}
              data-testid="goto-step-3"
            >
              {allClipsDone ? 'Sang Bước 3: Hậu kỳ & Đăng bài' : `Hoàn thành ${doneCount}/${segments.length} đoạn để sang Bước 3`}
              <ArrowRight size={15} />
            </button>
          </div>

          {dirty && (
            <SaveBar
              saving={savingScript}
              onUndo={() => setDraft(savedDoc)}
              onSave={() => void saveScript()}
              label="Lưu kịch bản"
            />
          )}
        </>
      )}
    </div>
  )
}
