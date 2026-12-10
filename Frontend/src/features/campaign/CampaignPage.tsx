import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, Check, Clapperboard, Film, Loader2, Package } from 'lucide-react'
import './campaign.css'
import { KeepAlive } from '../../shared/KeepAlive'
import { useConfirm, type Confirm } from '../../shared/ConfirmDialog'
import { useFlowState } from '../topbar/useFlowState'
import {
  createCampaign,
  deleteCampaign,
  getBackendMeta,
  listCampaigns,
  listPresets,
  runTarget,
  updateCampaign,
} from './services/campaignApi.ts'
import {
  backendMismatch,
  errorMessage,
  initialWizardStep,
  nothingToRunMessage,
} from './services/campaignView.ts'
import {
  RunNeedsConfirmation,
  type CampaignPresets,
  type CampaignSummary,
  type Tier,
  type WizardStep,
} from './types.ts'
import { RETRY_MS, useCampaign } from './hooks/useCampaign.ts'
import { UnsavedContext, type Unsaved } from './hooks/useUnsaved.ts'
import { CampaignHeader } from './components/CampaignHeader.tsx'
import { CampaignPicker, NewCampaignForm } from './components/CampaignPicker.tsx'
import { ErrorBanner, Lightbox, PanelBoundary } from './components/Common.tsx'
import { SetupStep } from './components/SetupStep.tsx'
import { ProductionStep } from './components/ProductionStep.tsx'
import { FinishStep } from './components/FinishStep.tsx'

const read = (key: string): string | null => { try { return localStorage.getItem(key) } catch { return null } }
const write = (key: string, value: string | null) => { try { value ? localStorage.setItem(key, value) : localStorage.removeItem(key) } catch { /* bỏ qua */ } }
const LAST_KEY = 'campaign:lastId'
const stepKey = (id: string) => `campaign:step:${id}`
const readStep = (id: string): WizardStep | null => {
  const n = Number(read(stepKey(id)))
  return n === 1 || n === 2 || n === 3 ? n : null
}

/** Trang Chiến dịch AI v4: 3 bước gọn nhẹ (Sản phẩm & Chiến lược -> Kịch bản & Video Flow -> Hậu kỳ & Đăng bài). */
export function CampaignPage({ active = true, onOpenPublisher }: { active?: boolean; onOpenPublisher?: () => void }) {
  const [campaigns, setCampaigns] = useState<CampaignSummary[] | null>(null)
  const [presets, setPresets] = useState<CampaignPresets | null>(null)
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
    const [list, presetRes, meta] = await Promise.allSettled([listCampaigns(), listPresets(), getBackendMeta()])
    if (list.status === 'fulfilled') {
      setCampaigns(list.value)
      setSelectedId(cur => (cur && list.value.some(c => c.id === cur) ? cur : list.value[0]?.id ?? null))
    }
    if (presetRes.status === 'fulfilled') setPresets(presetRes.value)
    if (meta.status === 'fulfilled') setBackendWarning(backendMismatch(meta.value))
    setLoadFailed(list.status === 'rejected')
  }, [])

  useEffect(() => { if (active) void reload() }, [active, reload])
  useEffect(() => {
    if (!active || !loadFailed) return
    const t = window.setInterval(() => void reload(), RETRY_MS)
    return () => window.clearInterval(t)
  }, [active, loadFailed, reload])
  useEffect(() => { if (campaigns) write(LAST_KEY, selectedId) }, [campaigns, selectedId])

  const leaveOk = useCallback(async (): Promise<boolean> => {
    const names = Object.values(unsaved.current)
    if (names.length === 0) return true
    return confirm({
      title: 'Bỏ phần chưa lưu?',
      message: `Chưa lưu: ${names.join(', ')}. Đổi chiến dịch sẽ mất phần này.`,
      confirmLabel: 'Bỏ và đổi chiến dịch',
      danger: true,
    })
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
    } catch (e) {
      setCreateError(errorMessage(e))
      return false
    }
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
            <Workspace
              key={selectedId}
              campaignId={selectedId}
              active={active}
              presets={presets}
              campaigns={campaigns}
              unsaved={unsavedIds}
              confirm={confirm}
              onSelect={id => void select(id)}
              onCreate={create}
              onListChanged={reload}
              onOpenPublisher={onOpenPublisher}
            />
          </UnsavedContext.Provider>
        ) : (
          <section className="cp-card cp-first" data-testid="first-campaign">
            <h2>Tạo chiến dịch quảng cáo đầu tiên</h2>
            <p className="cp-hint">
              Hỗ trợ mọi ngành hàng (mỹ phẩm, thời trang, gia dụng, F&B, công nghệ…). Tải 1–5 ảnh sản phẩm thật, tạo video Flow Omni 1.2 mặc định 15 giây (không cần mặt nhân vật) hoặc nối tuần tự từ frame cuối lên 20–45 giây.
            </p>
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
  presets: CampaignPresets | null
  campaigns: CampaignSummary[]
  unsaved: string[]
  confirm: Confirm
  onSelect: (id: string) => void
  onCreate: (name: string) => Promise<boolean>
  onListChanged: () => Promise<void>
  onOpenPublisher?: () => void
}

function Workspace({
  campaignId,
  active,
  presets,
  campaigns,
  unsaved,
  confirm,
  onSelect,
  onCreate,
  onListChanged,
  onOpenPublisher,
}: WorkspaceProps) {
  const [tier, setTier] = useState<Tier>('final')
  const { state, artifacts, loading, error, setError, loadError, refresh } = useCampaign(campaignId, tier)
  const [step, setStepState] = useState<WizardStep | null>(() => readStep(campaignId))
  const [busy, setBusy] = useState(false)
  const [lightbox, setLightbox] = useState<string | null>(null)

  const wasActive = useRef(active)
  useEffect(() => {
    if (active && !wasActive.current) void refresh()
    wasActive.current = active
  }, [active, refresh])

  const shownStep: WizardStep = step ?? initialWizardStep(state)
  const flow = useFlowState(active && shownStep === 2)

  const setStep = useCallback((s: WizardStep) => {
    setStepState(s)
    write(stepKey(campaignId), String(s))
  }, [campaignId])

  useEffect(() => {
    if (state && step === null) setStepState(initialWizardStep(state))
  }, [state, step])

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
        if (e.kind === 'over_budget') {
          throw new Error(`Vượt trần credit của chiến dịch (cần khoảng ${credit}, đã dùng ${e.plan.spent_credit}, trần ${e.plan.credit_cap}).`)
        }
        const runCount = e.plan.items.filter(i => i.step_key === 'clip' && i.action === 'run').length
        const ok = await confirm({
          title: runCount > 1
            ? `Chạy nối khung ${runCount} đoạn, tốn khoảng ${credit} credit Flow?`
            : `Tạo video trên Google Flow, tốn khoảng ${credit} credit?`,
          message: [
            runCount > 1 ? 'Hệ thống chạy tuần tự từng đoạn, tự trích frame cuối đoạn trước để nối đoạn sau; nếu lỗi giữa chừng sẽ dừng ngay để bảo toàn credit.' : '',
            flow === 'off' ? 'Google Flow đang chưa kết nối extension: hãy mở tab Google Flow trước khi xác nhận.' : 'Lệnh đã gửi lên Flow sẽ tiêu tốn credit thật.',
          ].filter(Boolean).join(' '),
          confirmLabel: `Xác nhận tạo (~${credit} credit)`,
        })
        if (!ok) return
        started = await runTarget(campaignId, target, runTier, true, elements)
      }
      if (!started.exec_id) setError(nothingToRunMessage(started.plan, target))
    } catch (e) {
      setError(errorMessage(e))
    } finally {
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
    const ok = await confirm({
      title: `Xóa chiến dịch “${state.campaign.name}”?`,
      message: 'Toàn bộ ảnh và video của chiến dịch này sẽ bị xóa vĩnh viễn.',
      confirmLabel: 'Xóa chiến dịch',
      danger: true,
    })
    if (!ok) return
    try { await deleteCampaign(campaignId); await onListChanged() } catch (e) { setError(errorMessage(e)) }
  }

  const progress = useMemo(() => {
    const steps = state?.blocks.flatMap(b => b.steps) ?? []
    const hasProducts = !!steps.find(s => s.key === 'product_assets')?.elements[0]?.selected_artifact_id
    const hasScript = !!steps.find(s => s.key === 'script')?.elements[0]?.selected_artifact_id
    const clips = steps.find(s => s.key === 'clip')?.elements.filter(e => e.element_key) ?? []
    const clipsDone = clips.filter(e => !!e.selected_artifact_id).length
    const hasFinal = !!steps.find(s => s.key === 'assemble')?.elements[0]?.selected_artifact_id
    return {
      step1Done: hasProducts,
      step2Done: hasScript && clips.length > 0 && clipsDone === clips.length,
      step2Sub: clips.length > 0 ? `${clipsDone}/${clips.length} đoạn` : hasScript ? 'Đã có kịch bản' : 'Chưa viết kịch bản',
      step3Done: hasFinal,
    }
  }, [state])

  if (!state?.campaign) {
    return loadError
      ? (
        <div className="cp-error" role="alert" data-testid="load-error">
          <AlertCircle size={16} aria-hidden />
          <span>Không tải được chiến dịch này. App đang tự thử lại.</span>
          <button type="button" className="btn-g cp-small" onClick={() => void refresh()}>Thử lại ngay</button>
        </div>
      )
      : <p className="cp-note">{loading && <Loader2 size={14} className="spinning" />} Đang tải chiến dịch…</p>
  }

  const WIZARD_STEPS: { id: WizardStep; title: string; sub: string; done: boolean; icon: typeof Package; dirty: boolean }[] = [
    { id: 1, title: '1. Sản phẩm & Chiến lược', sub: progress.step1Done ? 'Đã nạp ảnh SP' : 'Tải ảnh sản phẩm', done: progress.step1Done, icon: Package, dirty: unsaved.some(u => u === 'product_assets' || u === 'strategy' || u === 'cast') },
    { id: 2, title: '2. Kịch bản & Video Flow', sub: progress.step2Sub, done: progress.step2Done, icon: Clapperboard, dirty: unsaved.includes('script') },
    { id: 3, title: '3. Hậu kỳ & Đăng bài', sub: progress.step3Done ? 'Đã ghép video' : 'Ghép & Hook A/B', done: progress.step3Done, icon: Film, dirty: false },
  ]

  return (
    <>
      <CampaignHeader
        campaign={state.campaign}
        spent={state.spent_credit}
        onRename={rename}
        onSetCap={saveCap}
        onDelete={() => void remove()}
        picker={<CampaignPicker campaigns={campaigns} current={state.campaign} onSelect={onSelect} onCreate={onCreate} />}
      />

      {/* Thanh 3 bước v4 */}
      <nav className="cp-stepper" aria-label="Quy trình 3 bước Chiến dịch AI">
        {WIZARD_STEPS.map(ws => {
          const Icon = ws.icon
          const isActive = shownStep === ws.id
          return (
            <button
              key={ws.id}
              type="button"
              className={`cp-step-tab ${isActive ? 'is-active' : ''} ${ws.done ? 'is-done' : ''}`}
              aria-current={isActive ? 'step' : undefined}
              onClick={() => setStep(ws.id)}
              data-testid={`wizard-step-${ws.id}`}
            >
              <span className="cp-step-ico">{ws.done ? <Check size={14} strokeWidth={3} /> : <Icon size={14} />}</span>
              <span className="cp-step-text">
                <strong>{ws.title}</strong>
                <small>{ws.dirty ? 'Có thay đổi chưa lưu' : ws.sub}</small>
              </span>
            </button>
          )
        })}
      </nav>

      {loadError && (
        <div className="cp-error" role="alert">
          <AlertCircle size={16} aria-hidden />
          <span>Mất kết nối, đang hiển thị dữ liệu cũ. App đang tự thử lại.</span>
        </div>
      )}
      <ErrorBanner message={error} onClose={() => setError('')} />

      <KeepAlive active={shownStep === 1} className="cp-panels">
        <PanelBoundary label="Sản phẩm & Chiến lược">
          <SetupStep
            campaignId={campaignId}
            state={state}
            artifacts={artifacts}
            presets={presets}
            confirm={confirm}
            onChanged={refresh}
            onError={setError}
            onPreview={setLightbox}
            onNext={() => setStep(2)}
          />
        </PanelBoundary>
      </KeepAlive>

      <KeepAlive active={shownStep === 2} className="cp-panels">
        <PanelBoundary label="Kịch bản & Video Flow">
          <ProductionStep
            campaignId={campaignId}
            state={state}
            artifacts={artifacts}
            busy={busy}
            tier={tier}
            onTier={setTier}
            flow={flow}
            confirm={confirm}
            onChanged={refresh}
            onRun={onRun}
            onError={setError}
            onPreview={setLightbox}
            onNext={() => setStep(3)}
          />
        </PanelBoundary>
      </KeepAlive>

      <KeepAlive active={shownStep === 3} className="cp-panels">
        <PanelBoundary label="Hậu kỳ & Đăng bài">
          <FinishStep
            campaignId={campaignId}
            state={state}
            artifacts={artifacts}
            busy={busy}
            onChanged={refresh}
            onRun={onRun}
            onError={setError}
            onOpenPublisher={onOpenPublisher}
          />
        </PanelBoundary>
      </KeepAlive>

      <Lightbox src={lightbox} onClose={() => setLightbox(null)} />
    </>
  )
}

export default CampaignPage
