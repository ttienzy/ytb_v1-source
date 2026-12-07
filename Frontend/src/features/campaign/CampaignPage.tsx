import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertCircle, Loader2 } from 'lucide-react'
import './campaign.css'
import { KeepAlive } from '../../shared/KeepAlive'
import { useConfirm, type Confirm } from '../../shared/ConfirmDialog'
import { useFlowState } from '../topbar/useFlowState'
import {
  cancelRun, createCampaign, deleteCampaign, getBackendMeta, listCampaigns, listFormats, runTarget, updateCampaign,
} from './services/campaignApi.ts'
import { STAGES, focusSection, focusStage, pendingTasks, sectionDef, sectionStatus, sectionsOf, type SectionId, type StageId } from './services/campaignGuide.ts'
import { backendMismatch, errorMessage, isRunning, nothingToRunMessage } from './services/campaignView.ts'
import { RunNeedsConfirmation, type CampaignSummary, type FormatSummary, type Tier } from './types.ts'
import { RETRY_MS, useCampaign } from './hooks/useCampaign.ts'
import { UnsavedContext, type Unsaved } from './hooks/useUnsaved.ts'
import { CampaignHeader } from './components/CampaignHeader.tsx'
import { CampaignPicker, NewCampaignForm } from './components/CampaignPicker.tsx'
import { ErrorBanner, Fold, Lightbox, PanelBoundary } from './components/Common.tsx'
import { CastLibrary } from './components/CastLibrary.tsx'
import { CastSheetPanel } from './components/CastSheetPanel.tsx'
import { FactSheetPanel } from './components/FactSheetPanel.tsx'
import { ImageInputPanel } from './components/ImageInputPanel.tsx'
import { AssemblePanel } from './components/AssemblePanel.tsx'
import { ClipPanel } from './components/ClipPanel.tsx'
import { BriefPanel, FormatPanel } from './components/FormatPanel.tsx'
import { NextBar } from './components/NextBar.tsx'
import { RunsPanel } from './components/RunsPanel.tsx'
import { SceneAnchorPanel } from './components/SceneAnchorPanel.tsx'
import { ScenesPanel } from './components/ScenesPanel.tsx'
import { ScriptPanel } from './components/ScriptPanel.tsx'
import { Section } from './components/Section.tsx'
import { StageTabs } from './components/StageTabs.tsx'
import { StepList } from './components/StepList.tsx'

const read = (key: string): string | null => { try { return localStorage.getItem(key) } catch { return null } }
const write = (key: string, value: string | null) => { try { value ? localStorage.setItem(key, value) : localStorage.removeItem(key) } catch { /* bỏ qua */ } }
const LAST_KEY = 'campaign:lastId'
const stageKey = (id: string) => `campaign:stage:${id}`
const readStage = (id: string): StageId | null => STAGES.find(s => String(s.id) === read(stageKey(id)))?.id ?? null

const GARMENT_ROLES = [
  { value: 'front', label: 'Mặt trước' },
  { value: 'back', label: 'Mặt sau' },
  { value: 'detail', label: 'Chi tiết / logo' },
  { value: 'label', label: 'Nhãn / tag' },
]
const CAST_ROLES = [{ value: 'identity', label: 'Nhân dạng (mặt, tóc)' }]

/** `active` = trang đang hiện. Trang được giữ sống khi sang trang khác nên phải tự tải lại lúc hiện ra. */
export function CampaignPage({ active = true }: { active?: boolean }) {
  // null = CHƯA BIẾT (đang tải hoặc lỗi), khác với danh sách rỗng
  const [campaigns, setCampaigns] = useState<CampaignSummary[] | null>(null)
  const [formats, setFormats] = useState<FormatSummary[] | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(() => read(LAST_KEY))
  const [loadFailed, setLoadFailed] = useState(false)
  const [createError, setCreateError] = useState('')
  const [backendWarning, setBackendWarning] = useState<string | null>(null)
  const [confirm, confirmDialog] = useConfirm()

  const unsaved = useRef<Unsaved>({})
  const [unsavedIds, setUnsavedIds] = useState<string[]>([])
  const reportUnsaved = useCallback((id: string, label: string, dirty: boolean) => {
    if (dirty === id in unsaved.current) return
    if (dirty) unsaved.current[id] = label
    else delete unsaved.current[id]
    setUnsavedIds(Object.keys(unsaved.current))
  }, [])

  const reload = useCallback(async () => {
    const [list, formatList, meta] = await Promise.allSettled([listCampaigns(), listFormats(), getBackendMeta()])
    if (list.status === 'fulfilled') {
      setCampaigns(list.value)
      setSelectedId(cur => (cur && list.value.some(c => c.id === cur) ? cur : list.value[0]?.id ?? null))
    }
    if (formatList.status === 'fulfilled') setFormats(formatList.value)
    if (meta.status === 'fulfilled') setBackendWarning(backendMismatch(meta.value))
    setLoadFailed(list.status === 'rejected' || formatList.status === 'rejected')
  }, [])
  useEffect(() => { if (active) void reload() }, [active, reload])
  useEffect(() => {
    if (!active || !loadFailed) return
    const t = window.setInterval(() => void reload(), RETRY_MS)
    return () => window.clearInterval(t)
  }, [active, loadFailed, reload])
  useEffect(() => { if (campaigns) write(LAST_KEY, selectedId) }, [campaigns, selectedId])

  /** Đổi chiến dịch sẽ bỏ phần đang sửa dở: hỏi trước. */
  const leaveOk = useCallback(async (): Promise<boolean> => {
    const names = Object.values(unsaved.current)
    if (names.length === 0) return true
    return confirm({ title: 'Bỏ phần chưa lưu?', message: `Chưa lưu: ${names.join(', ')}. Đổi chiến dịch sẽ mất phần này.`, confirmLabel: 'Bỏ và đổi chiến dịch', danger: true })
  }, [confirm])
  const select = async (id: string) => { if (await leaveOk()) setSelectedId(id) }
  const create = async (name: string): Promise<boolean> => {
    if (!(await leaveOk())) return false
    try {
      const c = await createCampaign(name)
      await reload()
      setSelectedId(c.id)
      setCreateError('')
      return true
    } catch (e) { setCreateError(errorMessage(e)); return false }
  }

  return (
    <div className="cp-page">
      {confirmDialog}
      {backendWarning && (
        <div className="cp-backend-warning" role="alert">
          <strong>Backend chưa cập nhật.</strong> {backendWarning}
          <button type="button" className="btn-g cp-small" onClick={() => void reload()}>Kiểm tra lại</button>
        </div>
      )}
      <div className="cp-main">
        {loadFailed && (
          <div className="cp-error" role="alert" data-testid="load-error">
            <AlertCircle size={16} aria-hidden />
            <span>Không tải được dữ liệu chiến dịch. App đang tự thử lại.</span>
            <button type="button" className="btn-g cp-small" onClick={() => void reload()}>Thử lại ngay</button>
          </div>
        )}
        <ErrorBanner message={createError} onClose={() => setCreateError('')} />
        {campaigns === null ? (
          !loadFailed && <p className="cp-note"><Loader2 size={14} className="spinning" /> Đang tải chiến dịch…</p>
        ) : selectedId && campaigns.some(c => c.id === selectedId) ? (
          <UnsavedContext.Provider value={reportUnsaved}>
            <Workspace key={selectedId} campaignId={selectedId} active={active} formats={formats} campaigns={campaigns} unsaved={unsavedIds} confirm={confirm}
                       onSelect={id => void select(id)} onCreate={create} onListChanged={reload} />
          </UnsavedContext.Provider>
        ) : (
          <section className="cp-card cp-first" data-testid="first-campaign">
            <h2>Tạo chiến dịch đầu tiên</h2>
            <p className="cp-hint">Mỗi chiến dịch là một sản phẩm: bạn đưa ảnh áo và ảnh người mẫu, app dựng thành video quảng cáo.</p>
            <NewCampaignForm onCreate={create} />
          </section>
        )}
      </div>
    </div>
  )
}

interface WorkspaceProps {
  campaignId: string
  active: boolean
  formats: FormatSummary[] | null
  campaigns: CampaignSummary[]
  unsaved: string[]
  confirm: Confirm
  onSelect: (id: string) => void
  onCreate: (name: string) => Promise<boolean>
  onListChanged: () => Promise<void>
}

/** Mục nào chứa thẻ đang sửa dở. */
const UNSAVED_SECTION: Record<string, SectionId> = { garment_source: 'product', fact_sheet: 'product', brief: 'strategy', cast: 'cast', scenes: 'scenes', script: 'script' }

function Workspace({ campaignId, active, formats, campaigns, unsaved, confirm, onSelect, onCreate, onListChanged }: WorkspaceProps) {
  const [tier, setTier] = useState<Tier>('draft')
  const { state, artifacts, runs, loading, error, setError, loadError, refresh } = useCampaign(campaignId, tier)
  const [stage, setStageState] = useState<StageId | null>(() => readStage(campaignId))
  const [open, setOpen] = useState<Partial<Record<SectionId, boolean>>>({})
  const [scrollTo, setScrollTo] = useState<{ section: SectionId; n: number } | null>(null)
  const [busy, setBusy] = useState(false)
  const [lightbox, setLightbox] = useState<string | null>(null)

  // Trang hiện lại sau khi ở trang khác: có thể đã có kết quả mới
  const wasActive = useRef(active)
  useEffect(() => {
    if (active && !wasActive.current) void refresh()
    wasActive.current = active
  }, [active, refresh])

  const tasks = useMemo(() => (state ? pendingTasks(state) : []), [state])
  const shownStage: StageId = stage ?? (state ? focusStage(state, tasks) : 1)
  const flow = useFlowState(active && shownStage === 3)

  const setStage = useCallback((s: StageId) => { setStageState(s); write(stageKey(campaignId), String(s)) }, [campaignId])

  // Vào một chặng lần đầu: mở sẵn đúng một mục. Sau đó giữ nguyên lựa chọn của người dùng (không tự gập mục đang xem).
  useEffect(() => {
    if (!state) return
    setStageState(cur => cur ?? focusStage(state, pendingTasks(state)))
    setOpen(cur => (sectionsOf(shownStage).some(s => s.id in cur) ? cur : { ...cur, [focusSection(state, shownStage, tasks)]: true }))
  }, [state, shownStage, tasks])

  const goTo = useCallback((section: SectionId) => {
    setStage(sectionDef(section).stage)
    setOpen(cur => ({ ...cur, [section]: true }))
    setScrollTo(cur => ({ section, n: (cur?.n ?? 0) + 1 }))
  }, [setStage])

  const onRun = useCallback(async (target: string, elements?: string[], tierOverride?: Tier) => {
    const runTier = tierOverride ?? tier
    setBusy(true)
    setError('')
    try {
      let started
      try {
        started = await runTarget(campaignId, target, runTier, false, elements)
      } catch (e) {
        if (!(e instanceof RunNeedsConfirmation)) throw e
        const credit = e.plan.estimated_credit ?? e.plan.total_credit
        if (e.kind === 'over_budget') throw new Error(`Vượt trần credit của chiến dịch (cần khoảng ${credit}, đã dùng ${e.plan.spent_credit}, trần ${e.plan.credit_cap}).`)
        const ok = await confirm({
          title: `Tạo clip, tốn khoảng ${credit} credit Flow?`,
          message: [
            e.plan.unknown_cost_items ? `${e.plan.unknown_cost_items} việc chưa đo được giá nên đây là số dự kiến.` : '',
            flow === 'off' ? 'Flow đang chưa kết nối: mở tab Google Flow trước, nếu không lệnh sẽ lỗi.' : 'Lệnh đã gửi lên Flow thì không hủy được.',
          ].filter(Boolean).join(' '),
          confirmLabel: `Tạo (khoảng ${credit} credit)`,
        })
        if (!ok) return
        started = await runTarget(campaignId, target, runTier, true, elements)
      }
      if (!started.exec_id) setError(nothingToRunMessage(started.plan, target))
    } catch (e) { setError(errorMessage(e)) } finally {
      setBusy(false)
      await refresh()
    }
  }, [campaignId, confirm, flow, refresh, setError, tier])

  const saveCap = async (value: number | null): Promise<boolean> => {
    try { await updateCampaign(campaignId, { credit_cap: value }); await refresh(); return true } catch (e) { setError(errorMessage(e)); return false }
  }
  const rename = async (name: string): Promise<boolean> => {
    try { await updateCampaign(campaignId, { name }); await refresh(); await onListChanged(); return true } catch (e) { setError(errorMessage(e)); return false }
  }
  const remove = async () => {
    if (!state?.campaign) return
    const ok = await confirm({ title: `Xóa chiến dịch “${state.campaign.name}”?`, message: 'Toàn bộ ảnh và kết quả của chiến dịch sẽ bị xóa, không hoàn tác được.', confirmLabel: 'Xóa chiến dịch', danger: true })
    if (!ok) return
    try { await deleteCampaign(campaignId); await onListChanged() } catch (e) { setError(errorMessage(e)) }
  }

  if (!state?.campaign) {
    return loadError
      ? <div className="cp-error" role="alert" data-testid="load-error"><AlertCircle size={16} aria-hidden /><span>Không tải được chiến dịch này. App đang tự thử lại.</span>
          <button type="button" className="btn-g cp-small" onClick={() => void refresh()}>Thử lại ngay</button></div>
      : <p className="cp-note">{loading && <Loader2 size={14} className="spinning" />} Đang tải chiến dịch…</p>
  }

  const running = isRunning(state)
  const formatList = formats ?? []
  const formatId = String(state.blocks.flatMap(b => b.steps).find(s => s.key === 'format')?.params.format_id ?? '')
  const formatName = formatList.find(f => f.id === formatId)?.name_vi ?? ''
  const common = { campaignId, state, artifacts, onChanged: refresh, onError: setError, onPreview: setLightbox }
  const unknownRuns = runs.filter(r => r.state === 'unknown').length
  const stageBlocks: Record<StageId, number[]> = { 1: [1], 2: [2, 3, 4], 3: [5, 6] }

  const content: Record<SectionId, () => ReactNode> = {
    product: () => (
      <div className="cp-split cp-split-sticky">
        <ImageInputPanel {...common} stepKey="garment_source" title="Ảnh sản phẩm" roles={GARMENT_ROLES} maxImages={4}
          hint="Ảnh áo thật: mặt trước (dùng cho ảnh mẫu và khung chốt), chi tiết/logo (dùng cho shot cận), mặt sau, nhãn. Gemini xem tất cả." />
        <FactSheetPanel {...common} busy={busy} onRun={onRun} />
      </div>
    ),
    strategy: () => (
      <>
        <BriefPanel campaignId={campaignId} state={state} onChanged={refresh} onError={setError} />
        <FormatPanel campaignId={campaignId} state={state} formats={formatList} loading={formats === null} busy={busy} onChanged={refresh} onError={setError} />
      </>
    ),
    cast: () => (
      <div className="cp-split">
        <div className="cp-col">
          <ImageInputPanel {...common} stepKey="cast" title="Ảnh nhân vật" roles={CAST_ROLES} maxImages={1}
            hint="Một ảnh rõ mặt và tóc, nền càng sạch càng tốt. Ảnh có chữ/phụ đề đóng cứng có thể lọt vào ảnh tạo ra." />
          <CastLibrary {...common} confirm={confirm} />
        </div>
        <CastSheetPanel {...common} busy={busy} onRun={onRun} />
      </div>
    ),
    scenes: () => <ScenesPanel {...common} formats={formatList} busy={busy} onRun={onRun} />,
    anchors: () => <SceneAnchorPanel {...common} busy={busy} onRun={onRun} />,
    script: () => <ScriptPanel {...common} busy={busy} onRun={onRun} />,
    clips: () => <ClipPanel {...common} formats={formatList} busy={busy} onRun={onRun} tier={tier} onTier={setTier} flow={flow} confirm={confirm} />,
    final: () => <AssemblePanel {...common} busy={busy} onRun={onRun} />,
  }

  return (
    <>
      <CampaignHeader campaign={state.campaign} spent={state.spent_credit} onRename={rename} onSetCap={saveCap} onDelete={() => void remove()}
                      picker={<CampaignPicker campaigns={campaigns} current={state.campaign} onSelect={onSelect} onCreate={onCreate} />} />

      <StageTabs state={state} tasks={tasks} active={shownStage} onSelect={setStage} />
      {loadError && <div className="cp-error" role="alert"><AlertCircle size={16} aria-hidden /><span>Mất kết nối, đang hiện dữ liệu cũ. App đang tự thử lại.</span></div>}
      <ErrorBanner message={error} onClose={() => setError('')} />
      <NextBar state={state} tasks={tasks} running={running} onGo={goTo}
               onCancel={() => void cancelRun(campaignId).then(refresh).catch(e => setError(errorMessage(e)))} />

      {STAGES.map(st => (
        <KeepAlive key={st.id} active={shownStage === st.id} className="cp-panels">
          {sectionsOf(st.id).map(def => (
            <Section key={def.id} def={def} status={sectionStatus(state, def.id, tasks, formatName)} open={open[def.id] ?? false}
                     unsaved={unsaved.some(id => UNSAVED_SECTION[id] === def.id)}
                     scrollKey={scrollTo?.section === def.id ? scrollTo.n : 0}
                     onToggle={() => setOpen(cur => ({ ...cur, [def.id]: !(cur[def.id] ?? false) }))}>
              <PanelBoundary label={def.title}>{content[def.id]()}</PanelBoundary>
            </Section>
          ))}
          <Fold className="cp-fold-card" key={`tech-${unknownRuns > 0}`} defaultOpen={unknownRuns > 0} testId={`tech-details-${st.id}`}
                title="Chi tiết kỹ thuật" meta={unknownRuns > 0 ? `${unknownRuns} lần chạy chưa rõ kết quả cần kiểm tra` : `sổ chạy (${runs.length})`}>
            {state.blocks.filter(b => stageBlocks[st.id].includes(b.block)).map(b => <StepList key={b.block} block={b} />)}
            <RunsPanel runs={runs} confirm={confirm} onChanged={refresh} onError={setError} />
          </Fold>
        </KeepAlive>
      ))}
      <Lightbox src={lightbox} onClose={() => setLightbox(null)} />
    </>
  )
}

export default CampaignPage
