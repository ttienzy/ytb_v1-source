import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowDown,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  Clapperboard,
  Copy,
  Eye,
  Film,
  Link2,
  Loader2,
  Lock,
  Mic,
  MoreHorizontal,
  Pencil,
  Plus,
  RefreshCw,
  Save,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Unlock,
  Upload,
  UserRound,
  Wallet,
  X,
} from 'lucide-react'
import { API_URL } from '../../../shared/constants.ts'
import type { Confirm } from '../../../shared/ConfirmDialog'
import type { FlowState } from '../../topbar/topbarLogic'
import {
  analyzeProduct,
  artifactUrl,
  cancelRun,
  editArtifact,
  fetchArtifactJson,
  previewStepPrompt,
  reroll,
  resolveRun,
  selectArtifact,
  setParams,
  setPin,
  uploadSegmentClip,
} from '../services/campaignApi.ts'
import {
  DEFAULT_STRATEGY,
  adaptScriptDoc,
  budgetView,
  countSyllables,
  describeElement,
  elementLabel,
  errorMessage,
  estimateChainCredits,
  estimateSegmentCredits,
  maxSyllables,
  progressText,
  readStrategy,
  resolveStrategyDurations,
} from '../services/campaignView.ts'
import type {
  ArtifactView,
  AudioMode,
  CampaignPresets,
  CampaignState,
  ClipPreview,
  ElementState,
  EndingMode,
  ScriptDoc,
  ScriptSegment,
  StrategyParams,
  SubjectMode,
  Tier,
} from '../types.ts'
import { CastLibrary } from './CastLibrary.tsx'
import { AutoText, Badge, Fold, RunError } from './Common.tsx'
import { DownloadMenu } from './DownloadMenu.tsx'
import { HookMultiplierPanel } from './HookMultiplierPanel.tsx'
import { ImageInputPanel } from './ImageInputPanel.tsx'
import { SafeZoneVideoPlayer } from './SafeZoneVideoPlayer.tsx'

interface Props {
  campaignId: string
  state: CampaignState
  artifacts: ArtifactView[]
  presets: CampaignPresets | null
  busy: boolean
  tier: Tier
  onTier: (tier: Tier) => void
  flow: FlowState
  confirm: Confirm
  onChanged: () => Promise<void>
  onRun: (target: string, elements?: string[], tier?: Tier) => Promise<void>
  onRename: (name: string) => Promise<boolean>
  onSetCap: (cap: number | null) => Promise<boolean>
  onDelete: () => void
  onError: (message: string) => void
  onPreview: (src: string) => void
  onOpenPublisher?: () => void
}

interface VoiceOption { value: string; label: string }
interface BgmOption { id: string; name: string; seconds: number }

const PRODUCT_ROLES = [
  { value: 'main', label: 'Ảnh chính' },
  { value: 'angle', label: 'Góc khác' },
  { value: 'detail', label: 'Cận chi tiết' },
  { value: 'context', label: 'Bối cảnh dùng' },
]
const CAST_ROLES = [{ value: 'identity', label: 'Ảnh nhân vật / KOC' }]
const ROLE_LABELS: Record<string, string> = {
  main: 'Ảnh chính',
  angle: 'Góc phụ',
  detail: 'Cận chi tiết',
  context: 'Bối cảnh',
}
const FALLBACK_CATEGORIES = [
  { id: 'general', label: 'Tổng hợp / Đa ngành' },
  { id: 'beauty', label: 'Mỹ phẩm & Skincare' },
  { id: 'fashion', label: 'Thời trang & Phụ kiện' },
  { id: 'home_tech', label: 'Gia dụng & Công nghệ' },
  { id: 'fnb', label: 'Thực phẩm & Đồ uống' },
  { id: 'service', label: 'Dịch vụ & Phần mềm' },
]
const DURATION_PILLS = [
  { id: '10s', label: '10s' },
  { id: '15s', label: '15s · Mặc định' },
  { id: '20s', label: '20s (2×10s)' },
  { id: '30s', label: '30s (2×15s)' },
  { id: '45s', label: '45s (3×15s)' },
  { id: 'custom', label: 'Tùy chỉnh' },
]

/** Cột phải chế độ Factory: 1 bàn làm việc cuộn liền mạch (Sản phẩm → Kịch bản & Flow → Hậu kỳ & Đăng), KHÔNG chia tab 1/2/3. */
export function FactoryWorkbench({
  campaignId,
  state,
  artifacts,
  presets,
  busy,
  tier,
  onTier,
  flow,
  confirm,
  onChanged,
  onRun,
  onRename,
  onSetCap,
  onDelete,
  onError,
  onPreview,
  onOpenPublisher,
}: Props) {
  const campaign = state.campaign!
  const steps = useMemo(() => state.blocks.flatMap(b => b.steps), [state])
  const hasProducts = !!steps.find(s => s.key === 'product_assets')?.elements[0]?.selected_artifact_id
  const hasCast = !!steps.find(s => s.key === 'cast')?.elements[0]?.selected_artifact_id
  const scriptEl = steps.find(s => s.key === 'script')?.elements[0]
  const clipEls = useMemo(
    () => (steps.find(s => s.key === 'clip')?.elements ?? []).filter(e => e.element_key),
    [steps],
  )
  const voiceStep = steps.find(s => s.key === 'voice')
  const assembleStep = steps.find(s => s.key === 'assemble')
  const voiceEl = voiceStep?.elements[0]
  const assembleEl = assembleStep?.elements[0]

  // ── Header inline rename / budget cap / menu ────────────────────────────────
  const [renaming, setRenaming] = useState(false)
  const [nameInput, setNameInput] = useState(campaign.name)
  const [editingCap, setEditingCap] = useState(false)
  const [capInput, setCapInput] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement>(null)
  const secProdRef = useRef<HTMLElement>(null)
  const secFlowRef = useRef<HTMLElement>(null)
  const secFinishRef = useRef<HTMLElement>(null)

  useEffect(() => { if (!renaming) setNameInput(campaign.name) }, [campaign.name, renaming])
  useEffect(() => {
    if (!menuOpen) return
    const close = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false) }
    document.addEventListener('mousedown', close)
    return () => document.removeEventListener('mousedown', close)
  }, [menuOpen])

  const saveRename = async () => {
    const n = nameInput.trim()
    if (!n || n === campaign.name) { setRenaming(false); return }
    if (await onRename(n)) setRenaming(false)
  }
  const saveCap = async () => {
    const v = capInput.trim() === '' ? null : Number(capInput)
    if (v !== null && (!Number.isFinite(v) || v < 0 || !Number.isInteger(v))) {
      onError('Trần credit phải là số nguyên không âm hoặc để trống.')
      return
    }
    if (await onSetCap(v)) setEditingCap(false)
  }

  // ── Section A: Strategy state ───────────────────────────────────────────────
  const savedStrategy = useMemo(() => readStrategy(state), [state])
  const savedStrategyKey = JSON.stringify(savedStrategy)
  const [strategyDraft, setStrategyDraft] = useState<StrategyParams>(savedStrategy)
  const [savingStrategy, setSavingStrategy] = useState(false)
  const [analyzing, setAnalyzing] = useState(false)
  const [analyzeNote, setAnalyzeNote] = useState('')

  useEffect(() => {
    setStrategyDraft(savedStrategy)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedStrategyKey])

  const strategyDirty = JSON.stringify(strategyDraft) !== savedStrategyKey
  const patchStrategy = (p: Partial<StrategyParams>) => setStrategyDraft(cur => ({ ...cur, ...p }))

  const strategyDurs = resolveStrategyDurations(strategyDraft)
  const stratTotalSec = strategyDurs.reduce((a, b) => a + b, 0)
  const stratEstCr = estimateChainCredits(strategyDurs, tier)
  const categories = presets?.categories?.length ? presets.categories : FALLBACK_CATEGORIES
  const angles = presets?.angles ?? []

  const handleAnalyze = async () => {
    setAnalyzing(true)
    setAnalyzeNote('')
    try {
      const res = await analyzeProduct(campaignId)
      const s = res.suggestion ?? {}
      const next: StrategyParams = {
        ...strategyDraft,
        product_name: s.product_name || strategyDraft.product_name,
        category: s.category || strategyDraft.category,
        usp: s.usp || strategyDraft.usp,
        pain_points: s.pain_points || strategyDraft.pain_points,
        audience: s.audience || strategyDraft.audience,
        price: s.price || strategyDraft.price,
        promo: s.promo || strategyDraft.promo,
        visual_summary: s.visual_summary || strategyDraft.visual_summary,
      }
      setStrategyDraft(next)
      await setParams(campaignId, 'strategy', { ...DEFAULT_STRATEGY, ...next })
      await onChanged()
      setAnalyzeNote(`AI (${res.provider}) đã đọc ${res.image_count} ảnh và tự động điền & lưu USP. Bạn có thể chỉnh sửa thêm trước khi viết kịch bản.`)
    } catch (e) {
      onError(errorMessage(e))
    } finally {
      setAnalyzing(false)
    }
  }

  const saveStrategy = async (): Promise<boolean> => {
    setSavingStrategy(true)
    try {
      await setParams(campaignId, 'strategy', { ...DEFAULT_STRATEGY, ...strategyDraft })
      await onChanged()
      return true
    } catch (e) {
      onError(errorMessage(e))
      return false
    } finally {
      setSavingStrategy(false)
    }
  }

  // ── Section B: Script & Sequential Flow Clips ───────────────────────────────
  const [savedDoc, setSavedDoc] = useState<ScriptDoc | null>(null)
  const [scriptDraft, setScriptDraft] = useState<ScriptDoc | null>(null)
  const [savingScript, setSavingScript] = useState(false)
  const [uploadingKey, setUploadingKey] = useState('')
  const [previews, setPreviews] = useState<Record<string, ClipPreview | null>>({})
  const [previewBusy, setPreviewBusy] = useState<Record<string, boolean>>({})
  const uploadInputRef = useRef<HTMLInputElement>(null)
  const uploadTargetKey = useRef<string>('')

  useEffect(() => {
    let alive = true
    const id = scriptEl?.selected_artifact_id
    if (!id) { setSavedDoc(null); setScriptDraft(null); return }
    fetchArtifactJson<unknown>(id)
      .then(raw => {
        if (!alive) return
        const adapted = adaptScriptDoc(raw)
        setSavedDoc(adapted)
        setScriptDraft(adapted)
      })
      .catch(() => { if (alive) { setSavedDoc(null); setScriptDraft(null) } })
    return () => { alive = false }
  }, [scriptEl?.selected_artifact_id])

  const scriptDirty = useMemo(
    () => !!savedDoc && !!scriptDraft && JSON.stringify(savedDoc) !== JSON.stringify(scriptDraft),
    [savedDoc, scriptDraft],
  )

  const segments = scriptDraft?.items ?? []
  const clipMap = useMemo(() => new Map(clipEls.map(e => [e.element_key, e])), [clipEls])
  const doneClipsCount = segments.filter(s => !!clipMap.get(s.key)?.selected_artifact_id).length
  const allClipsDone = segments.length > 0 && doneClipsCount === segments.length
  const totalScriptSec = segments.reduce((sum, s) => sum + s.duration, 0)
  const totalScriptCr = estimateChainCredits(segments.map(s => s.duration), tier)

  const runningScript = !!scriptEl?.active_run
  const runningClips = clipEls.some(e => !!e.active_run)
  const runningFinish = !!voiceEl?.active_run || !!assembleEl?.active_run
  const runningAny = !!state.active_exec || runningScript || runningClips || runningFinish

  const saveScript = async (): Promise<boolean> => {
    if (!scriptDraft) return false
    setSavingScript(true)
    try {
      await editArtifact(campaignId, 'script', scriptDraft)
      await onChanged()
      return true
    } catch (e) {
      onError(errorMessage(e))
      return false
    } finally {
      setSavingScript(false)
    }
  }

  const flushPendingEdits = async (): Promise<boolean> => {
    if (strategyDirty && !(await saveStrategy())) return false
    if (scriptDirty && !(await saveScript())) return false
    return true
  }

  const updateSegment = (idx: number, patch: Partial<ScriptSegment>) => {
    setScriptDraft(cur => {
      if (!cur) return cur
      const items = cur.items.map((it, i) => {
        if (i !== idx) return it
        const nextDur = patch.duration ?? it.duration
        return { ...it, ...patch, max_syllables: maxSyllables(nextDur) }
      })
      return { ...cur, items, total_seconds: items.reduce((s, x) => s + x.duration, 0), chained: items.length > 1 }
    })
  }

  const addSegment = () => {
    setScriptDraft(cur => {
      if (!cur || cur.items.length >= 6) return cur
      const nextIdx = cur.items.length + 1
      const seg: ScriptSegment = {
        key: `seg:${nextIdx}`,
        index: nextIdx,
        title: `Đoạn ${nextIdx} — Tiếp nối & Chốt đơn`,
        duration: 15,
        ref_roles: ['main', 'detail'],
        camera_style: 'Smooth continuation camera movement focusing on product details',
        visual_prompt: `[0-5s] Continue seamlessly from the exact last frame of the previous segment.\n[5-11s] Close-up product showcase highlighting textures and benefits.\n[11-15s] Clean hero closing composition ready for CTA.`,
        summary_vi: 'Nối mượt từ cảnh trước, cận cảnh chi tiết sản phẩm và khung chốt CTA.',
        voiceover: '',
        on_screen_text: cur.cta || 'Xem ngay trong giỏ hàng',
        max_syllables: maxSyllables(15),
        continuation: true,
      }
      const items = [...cur.items, seg]
      return { ...cur, items, total_seconds: items.reduce((s, x) => s + x.duration, 0), chained: items.length > 1 }
    })
  }

  const removeSegment = (idx: number) => {
    setScriptDraft(cur => {
      if (!cur || cur.items.length <= 1) return cur
      const items = cur.items
        .filter((_, i) => i !== idx)
        .map((it, i) => ({ ...it, key: `seg:${i + 1}`, index: i + 1, continuation: i > 0 }))
      return { ...cur, items, total_seconds: items.reduce((s, x) => s + x.duration, 0), chained: items.length > 1 }
    })
  }

  const handleGenerateScript = async () => {
    if (strategyDirty && !(await saveStrategy())) return
    try {
      if (scriptEl?.selected_artifact_id) await reroll(campaignId, 'script')
      await onRun('script')
    } catch (e) {
      onError(errorMessage(e))
    }
  }

  const handleRunClip = async (segKey: string, forceReroll = false) => {
    if (!(await flushPendingEdits())) return
    try {
      const el = clipMap.get(segKey)
      if (el?.pinned) await setPin(campaignId, 'clip', false, segKey)
      if (forceReroll) await reroll(campaignId, 'clip', segKey)
      await onRun('clip', [segKey], tier)
    } catch (e) {
      onError(errorMessage(e))
    }
  }

  const handleRunChain = async () => {
    if (!(await flushPendingEdits())) return
    await onRun('clip', undefined, tier)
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
      message: 'Chỉ xác nhận sau khi bạn đã kiểm tra tab Google Flow và chắc chắn KHÔNG có video nào đang/đã tạo từ lệnh cũ.',
      confirmLabel: 'Xác nhận chưa gửi',
      danger: true,
    })
    if (!ok) return
    try { await resolveRun(runId); await onChanged() } catch (e) { onError(errorMessage(e)) }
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
    return artifacts.find(a => a.step_key === 'clip' && a.element_key === segKey && a.kind === 'image' && a.meta?.role === 'last_frame')?.id ?? null
  }

  // ── Section C: Post-Production (Manual FFmpeg Assemble after Review) ────────
  const [voices, setVoices] = useState<VoiceOption[]>([])
  const [tracks, setTracks] = useState<BgmOption[]>([])
  const [wmTool, setWmTool] = useState<{ ok: boolean; message: string } | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let alive = true
    fetch(`${API_URL}/api/watermark/check`)
      .then(r => (r.ok ? r.json() : null))
      .then((s: { gwr_available?: boolean; video_available?: boolean; message?: string } | null) => {
        if (alive) setWmTool(s ? { ok: !!(s.gwr_available && s.video_available), message: s.message ?? '' } : { ok: false, message: 'Không kiểm tra được công cụ xóa watermark.' })
      })
      .catch(() => { if (alive) setWmTool({ ok: false, message: 'Không kiểm tra được công cụ xóa watermark.' }) })
    fetch(`${API_URL}/api/bgm`)
      .then(r => (r.ok ? r.json() : []))
      .then((list: { track_id: string; name: string; duration_sec?: number }[]) => {
        if (alive) setTracks(list.map(t => ({ id: t.track_id, name: t.name, seconds: Number(t.duration_sec ?? 0) })))
      })
      .catch(() => { if (alive) setTracks([]) })
    const load = async (path: string) => { try { const r = await fetch(`${API_URL}${path}`); return r.ok ? await r.json() : null } catch { return null } }
    Promise.all([load('/api/voices'), load('/api/voices/presets')]).then(([custom, pres]) => {
      if (!alive) return
      setVoices([
        ...((custom?.voices ?? custom ?? []) as { voice_id: string; name: string }[]).map(v => ({ value: v.voice_id, label: `${v.name} (giọng của bạn)` })),
        ...((pres ?? []) as { name: string; description: string }[]).map(p => ({ value: p.name, label: `${p.name} · ${p.description}` })),
      ])
    })
    return () => { alive = false }
  }, [])

  const asmParams = assembleStep?.params ?? {}
  const rawAudio = String(asmParams.audio_mode ?? savedStrategy.audio_mode ?? 'flow_native')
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
  const ctaText = String(asmParams.cta_text ?? scriptDraft?.cta ?? '')

  const finalVideo = artifacts.find(a => a.id === assembleEl?.selected_artifact_id && a.kind === 'video')
  const isFinalFresh = assembleEl?.state === 'fresh' || assembleEl?.state === 'pinned'
  const canAssemble = allClipsDone && (audioMode !== 'voice_bgm' || !!voiceId)

  const setAsmOpt = (params: Record<string, unknown>) =>
    void setParams(campaignId, 'assemble', params).then(onChanged).catch(e => onError(errorMessage(e)))

  const handleAssemble = async () => {
    try {
      if (finalVideo && isFinalFresh) await reroll(campaignId, 'assemble')
      await onRun('assemble', undefined, 'final')
    } catch (e) {
      onError(errorMessage(e))
    }
  }

  const postText = useMemo(() => {
    if (!scriptDraft) return ''
    const tags = scriptDraft.hashtags.map(t => (t.startsWith('#') ? t : `#${t}`)).join(' ')
    return [scriptDraft.caption, ctaText ? `👉 ${ctaText}` : '', tags].filter(Boolean).join('\n\n')
  }, [scriptDraft, ctaText])

  const copyPostText = async () => {
    if (!postText) return
    try {
      await navigator.clipboard.writeText(postText)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch { onError('Không sao chép được vào clipboard.') }
  }

  const budget = budgetView(state.spent_credit, campaign.credit_cap)

  // ── Thu gọn / Mở rộng thông minh cho 3 khối (01, 02, 03) ───────────────────
  type SecKey = 'product' | 'production' | 'finish'
  const [openSecs, setOpenSecs] = useState<Record<SecKey, boolean>>(() => {
    const hasFinalInit = !!artifacts.find(a => a.id === assembleEl?.selected_artifact_id && a.kind === 'video')
    const hasScriptInit = !!scriptEl?.selected_artifact_id
    const clipsDoneInit = clipEls.length > 0 && clipEls.every(e => !!e.selected_artifact_id)
    if (hasFinalInit) return { product: false, production: false, finish: true }
    if (clipsDoneInit) return { product: false, production: true, finish: true }
    if (hasScriptInit) return { product: false, production: true, finish: false }
    return { product: true, production: true, finish: false }
  })

  const toggleSec = (k: SecKey) => setOpenSecs(cur => ({ ...cur, [k]: !cur[k] }))
  const allOpen = openSecs.product && openSecs.production && openSecs.finish
  const toggleAllSecs = () => setOpenSecs(allOpen ? { product: false, production: false, finish: false } : { product: true, production: true, finish: true })

  const jumpTo = (key: SecKey, ref: React.RefObject<HTMLElement | null>) => {
    setOpenSecs(cur => (cur[key] ? cur : { ...cur, [key]: true }))
    window.setTimeout(() => ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30)
  }

  const productThumbId = useMemo(() => {
    const bId = steps.find(s => s.key === 'product_assets')?.elements[0]?.selected_artifact_id
    const bundle = artifacts.find(a => a.id === bId)
    const members = bundle?.meta?.members
    return Array.isArray(members) && members[0]?.artifact_id ? String(members[0].artifact_id) : null
  }, [steps, artifacts])

  return (
    <div className="cp-workbench" data-testid="factory-workbench">
      <input
        ref={uploadInputRef}
        type="file"
        accept="video/mp4,video/quicktime,video/webm"
        hidden
        onChange={e => void handleUploadFile(e.target.files?.[0])}
      />

      {/* Sticky Product Workbench Bar */}
      <header className="cp-wb-bar">
        <div className="cp-wb-title-area">
          {renaming ? (
            <form className="cp-title-edit" onSubmit={e => { e.preventDefault(); void saveRename() }}>
              <input
                className="cp-input"
                value={nameInput}
                autoFocus
                onChange={e => setNameInput(e.target.value)}
                onKeyDown={e => { if (e.key === 'Escape') setRenaming(false) }}
              />
              <button type="submit" className="cp-icon-btn is-ok" aria-label="Lưu tên"><Check size={15} /></button>
              <button type="button" className="cp-icon-btn" onClick={() => setRenaming(false)} aria-label="Hủy"><X size={15} /></button>
            </form>
          ) : (
            <button type="button" className="cp-wb-name-btn" onClick={() => setRenaming(true)} title="Bấm để đổi tên sản phẩm">
              <h2>{campaign.name}</h2>
              <Pencil size={13} className="cp-wb-pen" />
            </button>
          )}

          {/* Smooth-scroll Jump Pills (bấm tự bung mục nếu đang thu gọn) */}
          <nav className="cp-jump-nav" aria-label="Di chuyển nhanh trong sản phẩm">
            <button type="button" className={`cp-jump-pill ${openSecs.product ? 'is-open' : ''}`} onClick={() => jumpTo('product', secProdRef)}>
              <i className={hasProducts ? 'is-done' : ''} /> 01 Sản phẩm
            </button>
            <button type="button" className={`cp-jump-pill ${openSecs.production ? 'is-open' : ''}`} onClick={() => jumpTo('production', secFlowRef)}>
              <i className={allClipsDone ? 'is-done' : segments.length > 0 ? 'is-info' : ''} /> 02 Kịch bản & Flow {segments.length > 0 ? `(${doneClipsCount}/${segments.length})` : ''}
            </button>
            <button type="button" className={`cp-jump-pill ${openSecs.finish ? 'is-open' : ''}`} onClick={() => jumpTo('finish', secFinishRef)}>
              <i className={finalVideo ? 'is-done' : allClipsDone ? 'is-warn' : ''} /> 03 Hậu kỳ & Đăng
            </button>
            <button
              type="button"
              className="cp-jump-pill cp-jump-toggle-all"
              onClick={toggleAllSecs}
              title={allOpen ? 'Thu gọn tất cả 3 mục' : 'Mở rộng tất cả 3 mục'}
              data-testid="toggle-all-sections"
            >
              <ChevronsUpDown size={11} /> {allOpen ? 'Thu gọn hết' : 'Mở hết'}
            </button>
          </nav>
        </div>

        <div className="cp-wb-controls">
          {editingCap ? (
            <form className="cp-row" onSubmit={e => { e.preventDefault(); void saveCap() }}>
              <input
                className="cp-input cp-narrow"
                inputMode="numeric"
                placeholder="Trần credit"
                value={capInput}
                autoFocus
                onChange={e => setCapInput(e.target.value)}
                onKeyDown={e => { if (e.key === 'Escape') setEditingCap(false) }}
              />
              <button type="submit" className="cp-icon-btn is-ok"><Check size={14} /></button>
              <button type="button" className="cp-icon-btn" onClick={() => setEditingCap(false)}><X size={14} /></button>
            </form>
          ) : (
            <button
              type="button"
              className={`cp-cap-pill cp-tone-${budget.tone}`}
              onClick={() => { setCapInput(campaign.credit_cap?.toString() ?? ''); setEditingCap(true) }}
              title="Bấm để đặt trần credit cho sản phẩm này"
            >
              <Wallet size={12} /> <span className="cp-tabular">{budget.label}</span>
            </button>
          )}

          <div className="cp-menu" ref={menuRef}>
            <button type="button" className="cp-icon-btn cp-menu-btn" onClick={() => setMenuOpen(o => !o)} aria-label="Tác vụ sản phẩm">
              <MoreHorizontal size={16} />
            </button>
            {menuOpen && (
              <div className="cp-menu-pop" role="menu">
                <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); setRenaming(true) }}><Pencil size={13} /> Đổi tên</button>
                <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); setCapInput(campaign.credit_cap?.toString() ?? ''); setEditingCap(true) }}><Wallet size={13} /> Đặt trần credit</button>
                <hr />
                <button type="button" role="menuitem" className="is-danger" onClick={() => { setMenuOpen(false); onDelete() }}><Trash2 size={13} /> Xóa sản phẩm</button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Banner trạng thái AI Intake ngầm */}
      {state.intake?.state === 'analyzing' && (
        <div className="cp-intake-banner">
          <Loader2 size={15} className="spinning" />
          <span>{progressText({ message: state.intake.message || 'AI đang đọc ảnh & điền sẵn USP…', started_at: state.intake.started_at })}</span>
        </div>
      )}
      {state.intake?.state === 'error' && state.intake.error && (
        <RunError text={state.intake.error} prefix="Lưu ý nạp nhanh" />
      )}

      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {/* KHỐI A: TÀI NGUYÊN & THIẾT LẬP SẢN PHẨM (GỌN + THU GỌN ĐƯỢC)            */}
      {/* ═══════════════════════════════════════════════════════════════════════ */}
      <section ref={secProdRef} className={`cp-wb-section ${openSecs.product ? '' : 'is-collapsed'}`} data-testid="wb-section-product">
        <div className="cp-wb-sec-head cp-wb-sec-toggle" onClick={() => toggleSec('product')}>
          <span className="cp-sec-chev">{openSecs.product ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</span>
          <span className="cp-sec-kicker">01</span>
          <h3>Tài nguyên & Thiết lập</h3>
          {!openSecs.product && productThumbId && (
            <img src={artifactUrl(productThumbId)} alt="" className="cp-sec-mini-thumb" />
          )}
          <span className="cp-sec-summary cp-tabular">
            {strategyDraft.product_name ? `${strategyDraft.product_name.slice(0, 38)}${strategyDraft.product_name.length > 38 ? '…' : ''} · ` : ''}
            {stratTotalSec}s ({strategyDurs.length} đoạn) · {strategyDraft.subject_mode === 'product_only' ? 'Không mặt' : 'Có mẫu'} · ~{stratEstCr}cr
          </span>
          {strategyDirty && <span className="cp-badge cp-tone-warn">Chưa lưu</span>}
          <button
            type="button"
            className="btn-g cp-xs cp-push"
            disabled={!hasProducts || analyzing}
            onClick={e => { e.stopPropagation(); if (!openSecs.product) toggleSec('product'); void handleAnalyze() }}
            data-testid="analyze-product-btn"
          >
            {analyzing ? <Loader2 size={12} className="spinning" /> : <Sparkles size={12} />}
            {analyzing ? 'Đang phân tích…' : 'AI đọc ảnh & điền USP'}
          </button>
        </div>

        {openSecs.product && (
          <div className="cp-wb-sec-body">
            {analyzeNote && <p className="cp-ok-note">{analyzeNote}</p>}

            {/* Dải ảnh ngang siêu gọn (1 hàng) */}
            <ImageInputPanel
              campaignId={campaignId}
              stepKey="product_assets"
              title="Ảnh sản phẩm"
              hint="Ảnh chính, góc phụ, cận chất liệu/nhãn, bối cảnh."
              roles={PRODUCT_ROLES}
              maxImages={5}
              compact
              state={state}
              artifacts={artifacts}
              onChanged={onChanged}
              onError={onError}
              onPreview={onPreview}
            />

            {/* Hàng 1: Tên SP + Ngành hàng + Góc Ads trên cùng 1 hàng */}
            <div className="cp-form-grid cp-form-grid-3">
              <label className="cp-field">
                <span>Tên sản phẩm</span>
                <input
                  className="cp-input"
                  value={strategyDraft.product_name}
                  placeholder="Vd: Sữa tắm cánh hoa Weilaiya 450ml"
                  onChange={e => patchStrategy({ product_name: e.target.value })}
                />
              </label>
              <label className="cp-field">
                <span>Ngành hàng</span>
                <select className="cp-input" value={strategyDraft.category} onChange={e => patchStrategy({ category: e.target.value })}>
                  {categories.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select>
              </label>
              <label className="cp-field">
                <span>Góc quảng cáo (Ad Angle)</span>
                <select className="cp-input" value={strategyDraft.angle_id} onChange={e => patchStrategy({ angle_id: e.target.value })}>
                  {angles.length > 0 ? angles.map(a => <option key={a.id} value={a.id}>{a.name_vi}</option>) : (
                    <option value="product_showcase">Trình bày toàn diện sản phẩm</option>
                  )}
                </select>
              </label>
            </div>

            <label className="cp-field">
              <span>Điểm bán hàng nổi bật (USP)</span>
              <AutoText
                label="USP sản phẩm"
                value={strategyDraft.usp}
                minRows={2}
                placeholder="Điểm khiến khách phải mua ngay (chất liệu, công dụng, mùi hương, thiết kế…)"
                onChange={v => patchStrategy({ usp: v })}
              />
            </label>

            {/* Thanh cấu hình gọn 2 hàng: Nhân vật + Thời lượng */}
            <div className="cp-config-rows cp-config-compact">
              <div className="cp-config-row">
                <span className="cp-config-lbl">Nhân vật</span>
                <div className="cp-pill-row">
                  <button
                    type="button"
                    className={`cp-chip-btn ${strategyDraft.subject_mode === 'product_only' ? 'is-active' : ''}`}
                    onClick={() => patchStrategy({ subject_mode: 'product_only' as SubjectMode })}
                  >
                    <ShieldCheck size={12} /> Chỉ SP (Không mặt)
                  </button>
                  <button
                    type="button"
                    className={`cp-chip-btn ${strategyDraft.subject_mode === 'with_cast' ? 'is-active' : ''}`}
                    onClick={() => patchStrategy({ subject_mode: 'with_cast' as SubjectMode })}
                  >
                    <UserRound size={12} /> Có nhân vật (KOC)
                  </button>
                </div>
              </div>

              <div className="cp-config-row">
                <span className="cp-config-lbl">Thời lượng</span>
                <div className="cp-pill-row">
                  {DURATION_PILLS.map(p => (
                    <button
                      key={p.id}
                      type="button"
                      className={`cp-chip-btn ${strategyDraft.duration_preset === p.id ? 'is-active' : ''}`}
                      onClick={() => patchStrategy({
                        duration_preset: p.id,
                        ...(p.id === 'custom' && !strategyDraft.custom_segments?.length ? { custom_segments: [15, 10] } : {}),
                      })}
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              {strategyDraft.duration_preset === 'custom' && (
                <div className="cp-custom-segs">
                  {(strategyDraft.custom_segments?.length ? strategyDraft.custom_segments : [15]).map((sec, idx) => (
                    <div key={idx} className="cp-custom-seg-chip">
                      <span>Đ{idx + 1}</span>
                      <select
                        value={sec}
                        onChange={e => {
                          const arr = [...(strategyDraft.custom_segments?.length ? strategyDraft.custom_segments : [15])]
                          arr[idx] = Number(e.target.value)
                          patchStrategy({ custom_segments: arr })
                        }}
                      >
                        {Array.from({ length: 13 }, (_, k) => k + 3).map(n => <option key={n} value={n}>{n}s</option>)}
                      </select>
                      {(strategyDraft.custom_segments?.length ?? 1) > 1 && (
                        <button
                          type="button"
                          className="cp-icon-btn"
                          onClick={() => patchStrategy({ custom_segments: (strategyDraft.custom_segments ?? []).filter((_, i) => i !== idx) })}
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </div>
                  ))}
                  {(strategyDraft.custom_segments?.length ?? 1) < 6 && (
                    <button
                      type="button"
                      className="btn-g cp-xs"
                      onClick={() => patchStrategy({ custom_segments: [...(strategyDraft.custom_segments ?? [15]), 15] })}
                    >
                      <Plus size={12} /> Thêm đoạn
                    </button>
                  )}
                </div>
              )}
            </div>

            {strategyDraft.subject_mode === 'with_cast' && (
              <div className="cp-v4-cast-drawer">
                <ImageInputPanel
                  campaignId={campaignId}
                  stepKey="cast"
                  title="Ảnh nhân vật tham chiếu"
                  hint="1 ảnh rõ nét, ưu tiên nhân vật AI hư cấu."
                  roles={CAST_ROLES}
                  maxImages={1}
                  allowClear
                  compact
                  state={state}
                  artifacts={artifacts}
                  onChanged={onChanged}
                  onError={onError}
                  onPreview={onPreview}
                />
                <Fold title="Chọn từ Thư viện nhân vật" meta="dùng lại giữa các SP">
                  <CastLibrary
                    campaignId={campaignId}
                    state={state}
                    artifacts={artifacts}
                    onChanged={onChanged}
                    onError={onError}
                    onPreview={onPreview}
                    confirm={confirm}
                  />
                </Fold>
              </div>
            )}

            <Fold title="Thông tin bán hàng & cấu hình mở rộng" meta={`${strategyDraft.aspect} · ${strategyDraft.language.toUpperCase()} · ${strategyDraft.platform}`}>
              <div className="cp-form-grid" style={{ marginTop: 8 }}>
                <label className="cp-field">
                  <span>Nỗi đau khách hàng</span>
                  <input className="cp-input" value={strategyDraft.pain_points} onChange={e => patchStrategy({ pain_points: e.target.value })} />
                </label>
                <label className="cp-field">
                  <span>Đối tượng mục tiêu</span>
                  <input className="cp-input" value={strategyDraft.audience} onChange={e => patchStrategy({ audience: e.target.value })} />
                </label>
                <label className="cp-field">
                  <span>Giá bán</span>
                  <input className="cp-input" value={strategyDraft.price} placeholder="Vd: 299k" onChange={e => patchStrategy({ price: e.target.value })} />
                </label>
                <label className="cp-field">
                  <span>Ưu đãi / CTA</span>
                  <input className="cp-input" value={strategyDraft.promo} placeholder="Vd: Freeship" onChange={e => patchStrategy({ promo: e.target.value })} />
                </label>
                <label className="cp-field">
                  <span>Tỉ lệ khung hình</span>
                  <select className="cp-input" value={strategyDraft.aspect} onChange={e => patchStrategy({ aspect: e.target.value as '9:16' | '16:9' })}>
                    <option value="9:16">9:16 Dọc</option>
                    <option value="16:9">16:9 Ngang</option>
                  </select>
                </label>
                <label className="cp-field">
                  <span>Âm thanh mặc định</span>
                  <select className="cp-input" value={strategyDraft.audio_mode} onChange={e => patchStrategy({ audio_mode: e.target.value as AudioMode })}>
                    <option value="flow_native">Âm thanh gốc từ Flow</option>
                    <option value="voice_bgm">Giọng đọc TTS + Nhạc</option>
                    <option value="music_only">Chỉ nhạc nền</option>
                    <option value="silent">Tắt tiếng</option>
                  </select>
                </label>
                <label className="cp-field">
                  <span>Ngôn ngữ</span>
                  <select className="cp-input" value={strategyDraft.language} onChange={e => patchStrategy({ language: e.target.value as 'vi' | 'en' })}>
                    <option value="vi">Tiếng Việt</option>
                    <option value="en">English</option>
                  </select>
                </label>
                <label className="cp-field">
                  <span>Nền tảng chính</span>
                  <select className="cp-input" value={strategyDraft.platform} onChange={e => patchStrategy({ platform: e.target.value as StrategyParams['platform'] })}>
                    <option value="tiktok">TikTok / TikTok Shop</option>
                    <option value="reels">Facebook / IG Reels</option>
                    <option value="shopee">Shopee Video</option>
                    <option value="shorts">YouTube Shorts</option>
                  </select>
                </label>
              </div>
            </Fold>

            {strategyDirty && (
              <div className="cp-inline-save" role="status">
                <span className="cp-dirty">Thiết lập sản phẩm đã chỉnh sửa</span>
                <button type="button" className="btn-g cp-xs" disabled={savingStrategy} onClick={() => setStrategyDraft(savedStrategy)}>
                  <Undo2 size={12} /> Hoàn tác
                </button>
                <button type="button" className="btn-p cp-xs" disabled={savingStrategy} onClick={() => void saveStrategy()}>
                  {savingStrategy ? <Loader2 size={12} className="spinning" /> : <Save size={12} />} Lưu thiết lập
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {/* KHỐI B: KỊCH BẢN & RENDER GOOGLE FLOW (THU GỌN / MỞ RỘNG ĐƯỢC)         */}
      {/* ═══════════════════════════════════════════════════════════════════════ */}
      <section ref={secFlowRef} className={`cp-wb-section ${openSecs.production ? '' : 'is-collapsed'}`} data-testid="wb-section-production">
        <div className="cp-wb-sec-head cp-wb-sec-toggle" onClick={() => toggleSec('production')}>
          <span className="cp-sec-chev">{openSecs.production ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</span>
          <span className="cp-sec-kicker">02</span>
          <h3>Kịch bản & Render Google Flow</h3>
          <span className="cp-sec-summary cp-tabular">
            {segments.length > 0 ? `${doneClipsCount}/${segments.length} clip · ${totalScriptSec}s` : 'Chưa viết kịch bản'}
          </span>
          {scriptDirty && <span className="cp-badge cp-tone-warn">Chưa lưu</span>}

          <div className="cp-row cp-push" onClick={e => e.stopPropagation()}>
            <div className="cp-tier-pill" role="radiogroup" aria-label="Độ phân giải Flow">
              <button type="button" className={tier === 'draft' ? 'is-active' : ''} onClick={() => onTier('draft')}>360p</button>
              <button type="button" className={tier === 'final' ? 'is-active' : ''} onClick={() => onTier('final')}>720p</button>
            </div>

            <button
              type="button"
              className="btn-g cp-xs"
              disabled={!hasProducts || (strategyDraft.subject_mode === 'with_cast' && !hasCast) || busy || runningAny}
              onClick={() => { if (!openSecs.production) toggleSec('production'); void handleGenerateScript() }}
              data-testid="generate-script-btn"
            >
              {runningScript ? <Loader2 size={12} className="spinning" /> : <Sparkles size={12} />}
              {scriptDraft ? 'Viết lại KB (0cr)' : 'Viết kịch bản (0cr)'}
            </button>

            {runningAny ? (
              <button
                type="button"
                className="btn-g cp-xs is-danger"
                onClick={() => void cancelRun(campaignId).then(onChanged).catch(e => onError(errorMessage(e)))}
              >
                <Square size={11} /> Dừng
              </button>
            ) : segments.length > 0 && (
              <button
                type="button"
                className="btn-p cp-xs"
                disabled={busy || runningAny}
                onClick={() => void handleRunChain()}
                data-testid="run-chain-btn"
              >
                <Clapperboard size={12} />
                {segments.length === 1
                  ? `Đẩy Flow (~${totalScriptCr}cr)`
                  : `Đẩy ${segments.length} đoạn (~${totalScriptCr}cr)`}
              </button>
            )}
          </div>
        </div>

        {openSecs.production && (
          <div className="cp-wb-sec-body">

        {flow === 'off' && (
          <div className="cp-warn-inline">
            <AlertTriangle size={14} />
            <span>Extension Google Flow chưa kết nối. Mở tab Google Flow trên Chrome trước khi đẩy lệnh render.</span>
          </div>
        )}
        {runningScript && scriptEl?.progress && (
          <p className="cp-running-note"><Loader2 size={13} className="spinning" /> {progressText(scriptEl.progress)}</p>
        )}
        {scriptEl?.last_run?.state === 'error' && <RunError text={scriptEl.last_run.error} prefix="Lỗi viết kịch bản" />}

        {!scriptDraft ? (
          <div className="cp-empty-inline">
            <Sparkles size={18} />
            <span>
              {hasProducts
                ? 'Đã có ảnh & thông tin sản phẩm. Chỉnh sửa USP ở trên nếu cần rồi bấm “Viết kịch bản AI (0cr)”.'
                : 'Tải ít nhất 1 ảnh sản phẩm ở Khối 01 để bắt đầu viết kịch bản.'}
            </span>
          </div>
        ) : (
          <div className="cp-chain-list">
            {segments.map((seg, idx) => {
              const el = clipMap.get(seg.key)
              const prevSeg = idx > 0 ? segments[idx - 1] : null
              const prevEl = prevSeg ? clipMap.get(prevSeg.key) : undefined
              const waitingPrev = idx > 0 && !prevEl?.selected_artifact_id
              const videos = getVideoArtifacts(seg.key)
              const selectedVid = videos.find(v => v.id === el?.selected_artifact_id) ?? videos[0]
              const lastFrameId = getLastFrameId(selectedVid, seg.key)
              const segCr = estimateSegmentCredits(seg.duration, tier)
              const syl = countSyllables(seg.voiceover)
              const maxSyl = maxSyllables(seg.duration)
              const unknownRun = el?.last_run?.state === 'unknown'
              const isUploading = uploadingKey === seg.key

              return (
                <div key={seg.key} className="cp-chain-item" data-testid={`segment-${seg.key}`}>
                  <div className={`cp-seg-card cp-seg-flat ${waitingPrev ? 'is-waiting' : ''} ${selectedVid ? 'is-ready' : ''}`}>
                    <div className="cp-row cp-seg-head">
                      <span className="cp-seg-num">{elementLabel(seg.key)}</span>
                      {idx > 0 && (
                        <span className="cp-tag cp-tag-chain"><Link2 size={11} /> Nối frame cuối {elementLabel(prevSeg!.key)}</span>
                      )}
                      <input
                        className="cp-input cp-seg-title-input"
                        value={seg.title}
                        onChange={e => updateSegment(idx, { title: e.target.value })}
                      />
                      <select
                        className="cp-input cp-seg-dur"
                        value={seg.duration}
                        onChange={e => updateSegment(idx, { duration: Number(e.target.value) })}
                      >
                        {Array.from({ length: 13 }, (_, k) => k + 3).map(n => (
                          <option key={n} value={n}>{n}s (~{estimateSegmentCredits(n, tier)}cr)</option>
                        ))}
                      </select>
                      <Badge badge={describeElement(el)} />
                      {segments.length > 1 && (
                        <button type="button" className="cp-icon-btn" disabled={runningAny} onClick={() => removeSegment(idx)} title="Xóa đoạn">
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>

                    {el?.active_run && el.progress && (
                      <p className="cp-running-note"><Loader2 size={13} className="spinning" /> {progressText(el.progress)}</p>
                    )}
                    {unknownRun && el && (
                      <div className="cp-warn-inline is-danger">
                        <AlertTriangle size={14} />
                        <span>Lần chạy trước chưa rõ kết quả trên Flow. Kiểm tra tab Flow trước khi tạo lại.</span>
                        <button type="button" className="btn-g cp-xs cp-push" onClick={() => void handleResolveUnknown(el)}>Xác nhận chưa gửi</button>
                      </div>
                    )}
                    {el?.last_run?.state === 'error' && <RunError text={el.last_run.error} prefix={`Lỗi ${elementLabel(seg.key)}`} />}

                    <div className="cp-seg-body">
                      <div className="cp-col">
                        <label className="cp-field">
                          <span>Mô tả diễn biến (tiếng Việt)</span>
                          <AutoText label={`Mô tả ${seg.key}`} value={seg.summary_vi} minRows={2} onChange={v => updateSegment(idx, { summary_vi: v })} />
                        </label>
                        <div className="cp-form-grid">
                          <label className="cp-field">
                            <span>Lời thoại <small className={syl > maxSyl ? 'cp-over' : ''}>({syl}/{maxSyl} âm tiết)</small></span>
                            <AutoText label={`Lời thoại ${seg.key}`} value={seg.voiceover} minRows={2} onChange={v => updateSegment(idx, { voiceover: v })} />
                          </label>
                          <label className="cp-field">
                            <span>Chữ nổi trên màn hình</span>
                            <AutoText label={`Chữ nổi ${seg.key}`} value={seg.on_screen_text} minRows={2} onChange={v => updateSegment(idx, { on_screen_text: v })} />
                          </label>
                        </div>

                        <Fold title="Prompt tiếng Anh & Ảnh tham chiếu gửi Flow" meta={seg.ref_roles.map(r => ROLE_LABELS[r] || r).join(' · ')}>
                          <label className="cp-field" style={{ marginTop: 6 }}>
                            <span>Prompt Flow (English)</span>
                            <AutoText label={`Prompt Flow ${seg.key}`} value={seg.visual_prompt} minRows={3} onChange={v => updateSegment(idx, { visual_prompt: v })} />
                          </label>
                          <button type="button" className="btn-g cp-xs" disabled={waitingPrev || previewBusy[seg.key]} onClick={() => void loadPreview(seg.key)}>
                            {previewBusy[seg.key] ? <Loader2 size={11} className="spinning" /> : <Eye size={11} />} Xem chính xác ảnh & prompt sẽ gửi
                          </button>
                          {previews[seg.key] && (
                            <div className="cp-preview-box">
                              <div className="cp-ref-strip">
                                {previews[seg.key]!.ref_order.map((ref, rIdx) => (
                                  <div key={rIdx} className="cp-ref-chip">
                                    <span>#{rIdx + 1}: {ref.label || ref.role}</span>
                                    {ref.artifact_id && <img src={artifactUrl(ref.artifact_id)} alt={ref.role} onClick={() => onPreview(artifactUrl(ref.artifact_id!))} />}
                                  </div>
                                ))}
                              </div>
                              <pre className="cp-pre">{previews[seg.key]!.prompt}</pre>
                            </div>
                          )}
                        </Fold>
                      </div>

                      <div className="cp-seg-media">
                        {selectedVid ? (
                          <div className="cp-seg-video-wrap">
                            <video key={selectedVid.id} src={artifactUrl(selectedVid.id)} controls playsInline className="cp-seg-video" />
                            <div className="cp-row cp-seg-vid-meta">
                              <small>
                                {selectedVid.meta?.source === 'manual_upload'
                                  ? `Clip thật · ${selectedVid.meta?.filename || 'đã tải'}`
                                  : `Flow · ${selectedVid.meta?.resolution || tier} · ${selectedVid.meta?.duration || seg.duration}s`}
                              </small>
                              {videos.length > 1 && (
                                <select
                                  className="cp-input cp-ver-select"
                                  value={selectedVid.id}
                                  onChange={e => void selectArtifact(campaignId, 'clip', e.target.value, seg.key).then(onChanged).catch(err => onError(errorMessage(err)))}
                                >
                                  {videos.map((v, vi) => (
                                    <option key={v.id} value={v.id}>Bản #{videos.length - vi} ({v.meta?.resolution || v.meta?.source || 'clip'})</option>
                                  ))}
                                </select>
                              )}
                            </div>
                          </div>
                        ) : (
                          <div className="cp-seg-placeholder">
                            {waitingPrev ? (
                              <><Lock size={20} /><strong>Chờ {elementLabel(prevSeg!.key)} hoàn thành</strong><small>Tự lấy frame cuối làm Ảnh #1 nối khung.</small></>
                            ) : (
                              <><Film size={20} /><strong>Chưa có video ({seg.duration}s)</strong><small>Dự kiến ~{segCr} credit ({tier === 'final' ? '720p' : '360p'})</small></>
                            )}
                          </div>
                        )}

                        <div className="cp-seg-actions">
                          <button
                            type="button"
                            className={selectedVid ? 'btn-g cp-xs' : 'btn-p cp-xs'}
                            disabled={waitingPrev || busy || runningAny || unknownRun}
                            onClick={() => void handleRunClip(seg.key, !!selectedVid)}
                            data-testid={`run-clip-${seg.key}`}
                          >
                            {el?.active_run ? <Loader2 size={12} className="spinning" /> : selectedVid ? <RefreshCw size={12} /> : <Clapperboard size={12} />}
                            {selectedVid ? `Tạo lại (~${segCr}cr)` : `Tạo đoạn này (~${segCr}cr)`}
                          </button>
                          <button
                            type="button"
                            className="btn-g cp-xs"
                            disabled={runningAny || isUploading}
                            onClick={() => triggerUploadClip(seg.key)}
                            title="Tải clip quay thật (.mp4) vào đoạn này (0 credit)"
                          >
                            {isUploading ? <Loader2 size={12} className="spinning" /> : <Upload size={12} />} Clip thật
                          </button>
                          {el?.pinned && (
                            <button type="button" className="btn-g cp-xs" disabled={runningAny} onClick={() => void setPin(campaignId, 'clip', false, seg.key).then(onChanged)}>
                              <Unlock size={11} /> Mở khóa
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {idx < segments.length - 1 && (
                    <div className="cp-chain-link">
                      <ArrowDown size={14} />
                      {lastFrameId ? (
                        <div className="cp-chain-thumb">
                          <img src={artifactUrl(lastFrameId)} alt="Frame cuối" onClick={() => onPreview(artifactUrl(lastFrameId))} />
                          <span><Check size={11} /> Frame cuối {elementLabel(seg.key)} → <strong>Ảnh #1</strong> cho {elementLabel(segments[idx + 1].key)}</span>
                        </div>
                      ) : (
                        <span className="cp-note">Tự trích frame cuối {elementLabel(seg.key)} làm Ảnh #1 cho {elementLabel(segments[idx + 1].key)}.</span>
                      )}
                    </div>
                  )}
                </div>
              )
            })}

            <div className="cp-row" style={{ justifyContent: 'space-between', marginTop: 4 }}>
              <button type="button" className="btn-g cp-xs" disabled={segments.length >= 6 || runningAny} onClick={addSegment}>
                <Plus size={13} /> Thêm đoạn nối tiếp ({segments.length}/6)
              </button>
              {scriptDirty && (
                <div className="cp-inline-save">
                  <span className="cp-dirty">Kịch bản có thay đổi chưa lưu</span>
                  <button type="button" className="btn-g cp-xs" disabled={savingScript} onClick={() => setScriptDraft(savedDoc)}><Undo2 size={12} /> Hoàn tác</button>
                  <button type="button" className="btn-p cp-xs" disabled={savingScript} onClick={() => void saveScript()}>
                    {savingScript ? <Loader2 size={12} className="spinning" /> : <Save size={12} />} Lưu kịch bản
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
          </div>
        )}
      </section>

      {/* ═══════════════════════════════════════════════════════════════════════ */}
      {/* KHỐI C: DUYỆT CLIP & HẬU KỲ FFMPEG (THU GỌN / MỞ RỘNG ĐƯỢC)            */}
      {/* ═══════════════════════════════════════════════════════════════════════ */}
      <section ref={secFinishRef} className={`cp-wb-section ${openSecs.finish ? '' : 'is-collapsed'}`} data-testid="wb-section-finish">
        <div className="cp-wb-sec-head cp-wb-sec-toggle" onClick={() => toggleSec('finish')}>
          <span className="cp-sec-chev">{openSecs.finish ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</span>
          <span className="cp-sec-kicker">03</span>
          <h3>Hậu kỳ FFmpeg, Nhân bản Hook & Đăng bài</h3>
          <span className="cp-sec-summary cp-tabular">
            {finalVideo
              ? `Thành phẩm ${finalVideo.meta?.seconds || ''}s · ${finalVideo.meta?.size || ''}`
              : allClipsDone
                ? 'Clip đã xong — mở để ghép video (0 credit)'
                : '0 credit Flow'}
          </span>
          <span className="cp-push"><Badge badge={describeElement(assembleEl)} /></span>
        </div>

        {openSecs.finish && (
          <div className="cp-wb-sec-body">

        {allClipsDone && !finalVideo && (
          <div className="cp-review-callout">
            <Eye size={15} />
            <span>
              <strong>Clip Flow đã sẵn sàng để bạn kiểm duyệt!</strong> Xem lại chất lượng clip ở Khối 02 (có thể bấm “Tạo lại” nếu chưa đạt). Khi ưng ý, tùy chỉnh âm thanh/phụ đề rồi bấm <strong>“Ghép video hoàn chỉnh”</strong>.
            </span>
          </div>
        )}

        <div className="cp-wb-finish-grid">
          <div className="cp-col">
            <div className="cp-form-grid">
              <label className="cp-field">
                <span>Chế độ âm thanh</span>
                <select className="cp-input" value={audioMode} disabled={runningAny} onChange={e => setAsmOpt({ audio_mode: e.target.value })}>
                  <option value="flow_native">Âm thanh gốc từ Flow (Mặc định)</option>
                  <option value="voice_bgm">Giọng đọc TTS (VieNeu) + Nhạc</option>
                  <option value="music_only">Chỉ nhạc nền</option>
                  <option value="silent">Tắt tiếng (Gắn sound TikTok)</option>
                </select>
              </label>

              {audioMode === 'voice_bgm' && (
                <label className="cp-field">
                  <span><Mic size={12} /> Giọng đọc VieNeu</span>
                  <select
                    className="cp-input"
                    value={voiceId}
                    disabled={runningAny}
                    onChange={e => void setParams(campaignId, 'voice', { voice_id: e.target.value }).then(onChanged).catch(err => onError(errorMessage(err)))}
                  >
                    <option value="">-- Chọn giọng --</option>
                    {voices.map(v => <option key={v.value} value={v.value}>{v.label}</option>)}
                  </select>
                </label>
              )}

              {audioMode !== 'silent' && (
                <label className="cp-field">
                  <span>Nhạc nền (Thư viện)</span>
                  <select className="cp-input" value={bgmId} disabled={runningAny} onChange={e => setAsmOpt({ bgm: e.target.value ? [e.target.value] : [] })}>
                    <option value="">Không chèn nhạc nền</option>
                    {tracks.map(t => <option key={t.id} value={t.id}>{t.name} {t.seconds ? `(${Math.round(t.seconds)}s)` : ''}</option>)}
                  </select>
                </label>
              )}

              {bgmId && audioMode !== 'silent' && (
                <label className="cp-field">
                  <span>Âm lượng nhạc ({Math.round(volume * 100)}%)</span>
                  <input type="range" min={0.04} max={0.4} step={0.02} value={volume}
                         onChange={e => setVolume(Number(e.target.value))}
                         onMouseUp={() => setAsmOpt({ bgm_volume: volume })}
                         onTouchEnd={() => setAsmOpt({ bgm_volume: volume })} />
                </label>
              )}
            </div>

            <div className="cp-form-grid cp-form-grid-3">
              <label className="cp-field">
                <span>Phụ đề</span>
                <select className="cp-input" value={captionStyle} disabled={runningAny} onChange={e => setAsmOpt({ caption_style: e.target.value })}>
                  <option value="pop">Viền nổi (Pop)</option>
                  <option value="box">Hộp tối</option>
                  <option value="none">Không phụ đề</option>
                </select>
              </label>
              <label className="cp-field">
                <span>Màu chữ</span>
                <select className="cp-input" value={captionColor} disabled={runningAny || captionStyle === 'none'} onChange={e => setAsmOpt({ caption_color: e.target.value })}>
                  <option value="white">Trắng</option>
                  <option value="yellow">Vàng</option>
                </select>
              </label>
              <label className="cp-field">
                <span>Kiểu kết video</span>
                <select className="cp-input" value={endingMode} disabled={runningAny} onChange={e => setAsmOpt({ ending_mode: e.target.value })}>
                  <option value="cta_overlay">CTA nổi (2,2s)</option>
                  <option value="loop">Loop mượt</option>
                  <option value="end_card">Thẻ kết nền tối</option>
                </select>
              </label>
            </div>

            {segments.length > 1 && (
              <div className="cp-form-grid">
                <label className="cp-field">
                  <span>Chuyển cảnh nối đoạn</span>
                  <select className="cp-input" value={transition} disabled={runningAny} onChange={e => setAsmOpt({ transition: e.target.value })}>
                    <option value="cut">Nối cứng liền mạch (khuyên dùng)</option>
                    <option value="fade">Fade</option>
                    <option value="slide">Slide</option>
                    <option value="zoom">Zoom</option>
                  </select>
                </label>
                <label className="cp-switch" style={{ alignSelf: 'end', paddingBottom: 8 }}>
                  <input type="checkbox" checked={chainTrimOn} disabled={runningAny} onChange={e => setAsmOpt({ chain_trim_head: e.target.checked })} />
                  Cắt 0,08s đầu đoạn nối tiếp
                </label>
              </div>
            )}

            <label className="cp-field">
              <span>Chữ CTA cuối video</span>
              <input className="cp-input" value={ctaText} disabled={runningAny} onChange={e => setAsmOpt({ cta_text: e.target.value })} placeholder="Vd: Bấm giỏ hàng xem ưu đãi" />
            </label>

            <div className="cp-row" style={{ gap: 16 }}>
              <label className="cp-switch">
                <input type="checkbox" checked={openingOn} disabled={runningAny} onChange={e => setAsmOpt({ opening_text: e.target.checked })} />
                Hook mở màn (0–1,2s)
              </label>
              <label className="cp-switch">
                <input type="checkbox" checked={aiLabelOn} disabled={runningAny} onChange={e => setAsmOpt({ ai_label: e.target.checked })} />
                Nhãn “Hình ảnh tạo bằng AI”
              </label>
            </div>

            {runningFinish && (assembleEl?.progress || voiceEl?.progress) && (
              <p className="cp-running-note"><Loader2 size={13} className="spinning" /> {progressText(assembleEl?.progress || voiceEl?.progress)}</p>
            )}
            {assembleEl?.last_run?.state === 'error' && <RunError text={assembleEl.last_run.error} prefix="Lỗi ghép video" />}

            <div className="cp-row" style={{ marginTop: 4 }}>
              <button
                type="button"
                className="btn-p"
                disabled={!canAssemble || busy || runningAny}
                onClick={() => void handleAssemble()}
                data-testid="assemble-btn"
              >
                <Film size={14} /> {finalVideo ? 'Ghép lại video (0 credit)' : 'Ghép video hoàn chỉnh (0 credit)'}
              </button>
              {!allClipsDone && <span className="cp-note">Hoàn thành clip Flow ở Khối 02 trước khi ghép.</span>}
            </div>

            {postText && (
              <div className="cp-copy-box">
                <div className="cp-row" style={{ justifyContent: 'space-between' }}>
                  <strong style={{ fontSize: 12.5 }}>Caption & Hashtag đăng bài</strong>
                  <button type="button" className="btn-g cp-xs" onClick={() => void copyPostText()}>
                    {copied ? <><Check size={11} /> Đã chép</> : <><Copy size={11} /> Sao chép</>}
                  </button>
                </div>
                <pre className="cp-pre cp-copy-pre">{postText}</pre>
              </div>
            )}
          </div>

          <div className="cp-col">
            {finalVideo ? (
              <>
                <SafeZoneVideoPlayer src={previewUrl || artifactUrl(finalVideo.id)} ctaText={ctaText} key={previewUrl || finalVideo.id} />
                {previewUrl && (
                  <button type="button" className="btn-g cp-xs" onClick={() => setPreviewUrl(null)}>Quay lại bản chính</button>
                )}
                <div className="cp-row" style={{ gap: 8 }}>
                  <DownloadMenu
                    campaignId={campaignId}
                    videoId={finalVideo.id}
                    fileName={`${campaign.name}.mp4`}
                    watermarkTool={wmTool}
                    onError={onError}
                  />
                  {onOpenPublisher && (
                    <button type="button" className="btn-p cp-small" onClick={onOpenPublisher} data-testid="open-publisher-btn">
                      <Send size={13} /> Đẩy sang Lên lịch Pippit
                    </button>
                  )}
                </div>
              </>
            ) : (
              <div className="cp-seg-placeholder" style={{ minHeight: 240 }}>
                <Film size={26} />
                <strong>Chưa ghép video thành phẩm</strong>
                <small>Kiểm duyệt clip Flow ở trên, sau đó bấm “Ghép video hoàn chỉnh (0 credit)”.</small>
              </div>
            )}
          </div>
        </div>

        {finalVideo && (
          <Fold title="Nhân bản 3–5 biến thể Hook A/B test" meta="0 credit Flow · từ cùng bộ clip đã dựng">
            <div style={{ marginTop: 10 }}>
              <HookMultiplierPanel
                campaignId={campaignId}
                videoId={finalVideo.id}
                hasVideo={!!finalVideo}
                isFresh={isFinalFresh}
                defaultAudioMode={audioMode}
                defaultEndingMode={endingMode}
                defaultCtaText={ctaText}
                onError={onError}
                onPreviewVideo={url => setPreviewUrl(url)}
              />
            </div>
          </Fold>
        )}
          </div>
        )}
      </section>
    </div>
  )
}
