import { useEffect, useMemo, useState } from 'react'
import { Check, Copy, Film, Loader2, Mic, Send, Square } from 'lucide-react'
import { API_URL } from '../../../shared/constants.ts'
import { artifactUrl, cancelRun, fetchArtifactJson, reroll, setParams } from '../services/campaignApi.ts'
import {
  adaptScriptDoc,
  describeElement,
  errorMessage,
  progressText,
  readStrategy,
} from '../services/campaignView.ts'
import type {
  ArtifactView,
  AudioMode,
  CampaignState,
  EndingMode,
  ScriptDoc,
  Tier,
} from '../types.ts'
import { Badge, RunError } from './Common.tsx'
import { DownloadMenu } from './DownloadMenu.tsx'
import { HookMultiplierPanel } from './HookMultiplierPanel.tsx'
import { SafeZoneVideoPlayer } from './SafeZoneVideoPlayer.tsx'

interface Props {
  campaignId: string
  state: CampaignState
  artifacts: ArtifactView[]
  busy: boolean
  onChanged: () => Promise<void>
  onRun: (target: string, elements?: string[], tier?: Tier) => Promise<void>
  onError: (message: string) => void
  onOpenPublisher?: () => void
}

interface VoiceOption { value: string; label: string }
interface BgmOption { id: string; name: string; seconds: number }

export function FinishStep({ campaignId, state, artifacts, busy, onChanged, onRun, onError, onOpenPublisher }: Props) {
  const steps = useMemo(() => state.blocks.flatMap(b => b.steps), [state])
  const strategy = useMemo(() => readStrategy(state), [state])
  const voiceStep = steps.find(s => s.key === 'voice')
  const assembleStep = steps.find(s => s.key === 'assemble')
  const scriptEl = steps.find(s => s.key === 'script')?.elements[0]
  const clipEls = steps.find(s => s.key === 'clip')?.elements.filter(e => e.element_key) ?? []
  const voiceEl = voiceStep?.elements[0]
  const assembleEl = assembleStep?.elements[0]

  const runningHere = !!voiceEl?.active_run || !!assembleEl?.active_run
  const running = !!state.active_exec || runningHere

  const [scriptDoc, setScriptDoc] = useState<ScriptDoc | null>(null)
  const [voices, setVoices] = useState<VoiceOption[]>([])
  const [voiceNote, setVoiceNote] = useState('')
  const [tracks, setTracks] = useState<BgmOption[]>([])
  const [wmTool, setWmTool] = useState<{ ok: boolean; message: string } | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let alive = true
    const id = scriptEl?.selected_artifact_id
    if (!id) { setScriptDoc(null); return }
    fetchArtifactJson<unknown>(id)
      .then(raw => { if (alive) setScriptDoc(adaptScriptDoc(raw)) })
      .catch(() => { if (alive) setScriptDoc(null) })
    return () => { alive = false }
  }, [scriptEl?.selected_artifact_id])

  useEffect(() => {
    let alive = true
    fetch(`${API_URL}/api/watermark/check`)
      .then(r => (r.ok ? r.json() : null))
      .then((s: { gwr_available?: boolean; video_available?: boolean; message?: string } | null) => {
        if (alive) setWmTool(s ? { ok: !!(s.gwr_available && s.video_available), message: s.message ?? '' } : { ok: false, message: 'Không kiểm tra được công cụ xóa watermark.' })
      })
      .catch(() => { if (alive) setWmTool({ ok: false, message: 'Không kiểm tra được công cụ xóa watermark.' }) })
    return () => { alive = false }
  }, [])

  useEffect(() => {
    let alive = true
    fetch(`${API_URL}/api/bgm`)
      .then(r => (r.ok ? r.json() : []))
      .then((list: { track_id: string; name: string; duration_sec?: number }[]) => {
        if (alive) setTracks(list.map(t => ({ id: t.track_id, name: t.name, seconds: Number(t.duration_sec ?? 0) })))
      })
      .catch(() => { if (alive) setTracks([]) })
    return () => { alive = false }
  }, [])

  useEffect(() => {
    let alive = true
    const load = async (path: string): Promise<any | null> => {
      try { const r = await fetch(`${API_URL}${path}`); return r.ok ? await r.json() : null } catch { return null }
    }
    Promise.all([load('/api/voices'), load('/api/voices/presets')]).then(([custom, presets]) => {
      if (!alive) return
      const list: VoiceOption[] = [
        ...((custom?.voices ?? custom ?? []) as { voice_id: string; name: string }[]).map(v => ({ value: v.voice_id, label: `${v.name} (giọng của bạn)` })),
        ...((presets ?? []) as { name: string; description: string }[]).map(p => ({ value: p.name, label: `${p.name} · ${p.description}` })),
      ]
      setVoices(list)
      setVoiceNote(presets === null ? 'Dịch vụ giọng đọc (cổng 8001) chưa bật — vẫn dùng âm thanh gốc Flow hoặc nhạc nền bình thường.' : '')
    })
    return () => { alive = false }
  }, [])

  const asmParams = assembleStep?.params ?? {}
  const rawAudio = String(asmParams.audio_mode ?? strategy.audio_mode ?? 'flow_native')
  const audioMode: AudioMode = (['flow_native', 'voice_bgm', 'music_only', 'silent'].includes(rawAudio) ? rawAudio : 'flow_native') as AudioMode
  const rawEnding = String(asmParams.ending_mode ?? 'cta_overlay')
  const endingMode: EndingMode = (['cta_overlay', 'loop', 'end_card'].includes(rawEnding) ? rawEnding : 'cta_overlay') as EndingMode
  const captionStyle = String(asmParams.caption_style ?? 'pop')
  const captionColor = String(asmParams.caption_color ?? 'white')
  const transition = String(asmParams.transition ?? 'cut')
  const bgmId = Array.isArray(asmParams.bgm) ? String(asmParams.bgm[0] ?? '') : ''
  const savedVolume = Number(asmParams.bgm_volume ?? 0.12)
  const [volume, setVolume] = useState(savedVolume)
  useEffect(() => { setVolume(savedVolume) }, [savedVolume])

  const openingOn = asmParams.opening_text !== false
  const aiLabelOn = asmParams.ai_label !== false
  const chainTrimOn = asmParams.chain_trim_head !== false
  const voiceId = String(voiceStep?.params.voice_id ?? '')
  const ctaText = String(asmParams.cta_text ?? scriptDoc?.cta ?? '')

  const finalVideo = artifacts.find(a => a.id === assembleEl?.selected_artifact_id && a.kind === 'video')
  const readyClips = clipEls.filter(e => !!e.selected_artifact_id).length
  const canAssemble = clipEls.length > 0 && readyClips === clipEls.length && (audioMode !== 'voice_bgm' || !!voiceId)
  const isFresh = assembleEl?.state === 'fresh' || assembleEl?.state === 'pinned'

  const setOpt = (params: Record<string, unknown>) =>
    void setParams(campaignId, 'assemble', params).then(onChanged).catch(e => onError(errorMessage(e)))

  const handleAssemble = async () => {
    try {
      if (finalVideo && isFresh) {
        await reroll(campaignId, 'assemble')
      }
      await onRun('assemble', undefined, 'final')
    } catch (e) {
      onError(errorMessage(e))
    }
  }

  const postText = useMemo(() => {
    if (!scriptDoc) return ''
    const tags = scriptDoc.hashtags.map(t => (t.startsWith('#') ? t : `#${t}`)).join(' ')
    return [scriptDoc.caption, ctaText ? `👉 ${ctaText}` : '', tags].filter(Boolean).join('\n\n')
  }, [scriptDoc, ctaText])

  const copyPostText = async () => {
    if (!postText) return
    try {
      await navigator.clipboard.writeText(postText)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      onError('Không sao chép được vào clipboard.')
    }
  }

  return (
    <div className="cp-col" data-testid="finish-step">
      <div className="cp-v4-grid">
        {/* Cột trái: Cấu hình hậu kỳ FFmpeg (0 credit) */}
        <section className="cp-card">
          <header className="cp-card-head">
            <h3>Hậu kỳ & Ghép video hoàn chỉnh</h3>
            <span className="cp-tag">0 credit Flow</span>
            <Badge badge={describeElement(assembleEl)} />
          </header>

          <p className="cp-note">
            Clip đầu vào: <strong>{readyClips}/{clipEls.length} đoạn</strong> đã sẵn sàng.
            {clipEls.length > 1 ? ' Tự động ghép nối liền mạch theo thứ tự.' : ''}
          </p>

          <div className="cp-form-grid">
            <label className="cp-field">
              <span>Chế độ âm thanh</span>
              <select
                className="cp-input"
                value={audioMode}
                disabled={running}
                onChange={e => setOpt({ audio_mode: e.target.value })}
              >
                <option value="flow_native">Âm thanh gốc từ Flow (Mặc định)</option>
                <option value="voice_bgm">Giọng đọc TTS (VieNeu) + Nhạc</option>
                <option value="music_only">Chỉ nhạc nền</option>
                <option value="silent">Tắt tiếng (Gắn sound TikTok)</option>
              </select>
            </label>

            {audioMode === 'voice_bgm' && (
              <label className="cp-field">
                <span><Mic size={12} /> Chọn giọng đọc VieNeu</span>
                <select
                  className="cp-input"
                  value={voiceId}
                  disabled={running}
                  onChange={e => void setParams(campaignId, 'voice', { voice_id: e.target.value }).then(onChanged).catch(err => onError(errorMessage(err)))}
                >
                  <option value="">-- Chọn một giọng đọc --</option>
                  {voices.map(v => <option key={v.value} value={v.value}>{v.label}</option>)}
                </select>
              </label>
            )}
          </div>
          {audioMode === 'voice_bgm' && voiceNote && <p className="cp-note">{voiceNote}</p>}

          {audioMode !== 'silent' && (
            <div className="cp-form-grid">
              <label className="cp-field">
                <span>Nhạc nền (Thư viện nhạc)</span>
                <select
                  className="cp-input"
                  value={bgmId}
                  disabled={running}
                  onChange={e => setOpt({ bgm: e.target.value ? [e.target.value] : [] })}
                >
                  <option value="">Không chèn nhạc nền</option>
                  {tracks.map(t => (
                    <option key={t.id} value={t.id}>
                      {t.name} {t.seconds ? `(${Math.round(t.seconds)}s)` : ''}
                    </option>
                  ))}
                </select>
              </label>
              {bgmId && (
                <label className="cp-field">
                  <span>Âm lượng nhạc ({Math.round(volume * 100)}%)</span>
                  <input
                    type="range"
                    min={0.04}
                    max={0.4}
                    step={0.02}
                    value={volume}
                    onChange={e => setVolume(Number(e.target.value))}
                    onMouseUp={() => setOpt({ bgm_volume: volume })}
                    onTouchEnd={() => setOpt({ bgm_volume: volume })}
                  />
                </label>
              )}
            </div>
          )}

          <div className="cp-form-grid cp-form-grid-3">
            <label className="cp-field">
              <span>Phụ đề trên video</span>
              <select className="cp-input" value={captionStyle} disabled={running} onChange={e => setOpt({ caption_style: e.target.value })}>
                <option value="pop">Chữ viền nổi (Pop)</option>
                <option value="box">Chữ nền hộp tối</option>
                <option value="none">Không chèn chữ</option>
              </select>
            </label>
            <label className="cp-field">
              <span>Màu chữ</span>
              <select className="cp-input" value={captionColor} disabled={running || captionStyle === 'none'} onChange={e => setOpt({ caption_color: e.target.value })}>
                <option value="white">Trắng</option>
                <option value="yellow">Vàng nổi bật</option>
              </select>
            </label>
            <label className="cp-field">
              <span>Kiểu kết video</span>
              <select className="cp-input" value={endingMode} disabled={running} onChange={e => setOpt({ ending_mode: e.target.value })}>
                <option value="cta_overlay">CTA nổi cuối video (2,2s)</option>
                <option value="loop">Loop mượt (không thẻ kết)</option>
                <option value="end_card">Thẻ kết nền tối</option>
              </select>
            </label>
          </div>

          {clipEls.length > 1 && (
            <div className="cp-form-grid">
              <label className="cp-field">
                <span>Chuyển cảnh giữa các đoạn</span>
                <select className="cp-input" value={transition} disabled={running} onChange={e => setOpt({ transition: e.target.value })}>
                  <option value="cut">Nối cứng liền mạch (khuyên dùng cho nối frame cuối)</option>
                  <option value="fade">Mờ dần (Fade)</option>
                  <option value="slide">Trượt ngang (Slide)</option>
                  <option value="zoom">Zoom</option>
                </select>
              </label>
              <label className="cp-switch" style={{ alignSelf: 'end', paddingBottom: 8 }}>
                <input
                  type="checkbox"
                  checked={chainTrimOn}
                  disabled={running}
                  onChange={e => setOpt({ chain_trim_head: e.target.checked })}
                />
                Cắt 0,08s đầu đoạn nối tiếp (chống khựng khung)
              </label>
            </div>
          )}

          <label className="cp-field">
            <span>Chữ CTA cuối video</span>
            <input
              className="cp-input"
              value={ctaText}
              disabled={running}
              placeholder="Vd: Bấm giỏ hàng xem ưu đãi hôm nay"
              onChange={e => setOpt({ cta_text: e.target.value })}
            />
          </label>

          <div className="cp-row" style={{ gap: 16 }}>
            <label className="cp-switch">
              <input type="checkbox" checked={openingOn} disabled={running} onChange={e => setOpt({ opening_text: e.target.checked })} />
              Hiện chữ Hook mở màn (0–1,2s)
            </label>
            <label className="cp-switch">
              <input type="checkbox" checked={aiLabelOn} disabled={running} onChange={e => setOpt({ ai_label: e.target.checked })} />
              Gắn nhãn “Hình ảnh tạo bằng AI”
            </label>
          </div>

          {runningHere && (voiceEl?.progress || assembleEl?.progress) && (
            <p className="cp-running-note">
              <Loader2 size={14} className="spinning" /> {progressText(assembleEl?.progress || voiceEl?.progress)}
            </p>
          )}
          {voiceEl?.last_run?.state === 'error' && <RunError text={voiceEl.last_run.error} prefix="Lỗi tạo giọng đọc" />}
          {assembleEl?.last_run?.state === 'error' && <RunError text={assembleEl.last_run.error} prefix="Lỗi ghép video" />}

          <div className="cp-step-footer">
            {running ? (
              <button
                type="button"
                className="btn-g is-danger"
                onClick={() => void cancelRun(campaignId).then(onChanged).catch(e => onError(errorMessage(e)))}
              >
                <Square size={14} /> Dừng ghép
              </button>
            ) : (
              <button
                type="button"
                className="btn-p"
                disabled={!canAssemble || busy}
                onClick={() => void handleAssemble()}
                data-testid="assemble-btn"
              >
                <Film size={15} /> {finalVideo ? 'Ghép lại video (0 credit)' : 'Ghép video hoàn chỉnh (0 credit)'}
              </button>
            )}
          </div>
        </section>

        {/* Cột phải: Xem thử Safe-Zone, Tải, Đẩy sang Pippit, Caption */}
        <div className="cp-col">
          <section className="cp-card">
            <header className="cp-card-head">
              <h3>Video thành phẩm</h3>
              {finalVideo?.meta?.seconds && (
                <span className="cp-tag">
                  {finalVideo.meta.seconds}s · {finalVideo.meta.size || ''}
                </span>
              )}
            </header>

            {finalVideo ? (
              <>
                <SafeZoneVideoPlayer
                  src={previewUrl || artifactUrl(finalVideo.id)}
                  ctaText={ctaText}
                  key={previewUrl || finalVideo.id}
                />
                {previewUrl && (
                  <button type="button" className="btn-g cp-small" onClick={() => setPreviewUrl(null)}>
                    Quay lại bản chính
                  </button>
                )}
                <div className="cp-row" style={{ flexWrap: 'wrap', gap: 8 }}>
                  <DownloadMenu
                    campaignId={campaignId}
                    videoId={finalVideo.id}
                    fileName={`${state.campaign?.name || 'campaign'}.mp4`}
                    watermarkTool={wmTool}
                    onError={onError}
                  />
                  {onOpenPublisher && (
                    <button
                      type="button"
                      className="btn-p cp-small"
                      onClick={onOpenPublisher}
                      data-testid="open-publisher-btn"
                    >
                      <Send size={13} /> Đẩy sang Lên lịch Pippit
                    </button>
                  )}
                </div>
              </>
            ) : (
              <div className="cp-seg-placeholder" style={{ minHeight: 240 }}>
                <Film size={28} />
                <strong>Chưa ghép video cuối</strong>
                <small>Chọn chế độ âm thanh / phụ đề ở cột trái rồi bấm “Ghép video hoàn chỉnh”.</small>
              </div>
            )}
          </section>

          {/* Caption & Hashtag copy nhanh */}
          {postText && (
            <section className="cp-card" data-testid="post-copy-card">
              <header className="cp-card-head">
                <h3>Caption & Hashtag đăng bài</h3>
                <button type="button" className="btn-g cp-small cp-push" onClick={() => void copyPostText()}>
                  {copied ? <><Check size={13} /> Đã sao chép</> : <><Copy size={13} /> Sao chép nhanh</>}
                </button>
              </header>
              <pre className="cp-pre cp-copy-pre">{postText}</pre>
            </section>
          )}
        </div>
      </div>

      {/* Nhân bản Hook A/B test (0 credit Flow) */}
      {finalVideo && (
        <section className="cp-card">
          <HookMultiplierPanel
            campaignId={campaignId}
            videoId={finalVideo.id}
            hasVideo={!!finalVideo}
            isFresh={isFresh}
            defaultAudioMode={audioMode}
            defaultEndingMode={endingMode}
            defaultCtaText={ctaText}
            onError={onError}
            onPreviewVideo={url => setPreviewUrl(url)}
          />
        </section>
      )}
    </div>
  )
}
