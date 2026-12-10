import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, Clapperboard, Layers, Loader2, Plus, Sparkles } from 'lucide-react'
import './campaign.css'
import { useConfirm } from '../../shared/ConfirmDialog'
import { useFlowState } from '../topbar/useFlowState'
import {
  batchRun,
  cancelRun,
  deleteCampaign,
  getBackendMeta,
  getBoard,
  listPresets,
  runTarget,
  updateCampaign,
} from './services/campaignApi.ts'
import {
  backendMismatch,
  errorMessage,
  isBoardItemActive,
  nothingToRunMessage,
} from './services/campaignView.ts'
import {
  BatchNeedsConfirmation,
  RunNeedsConfirmation,
  type CampaignPresets,
  type FactoryBoard,
  type FactoryBoardItem,
  type Tier,
} from './types.ts'
import { RETRY_MS, useCampaign } from './hooks/useCampaign.ts'
import { ErrorBanner, Lightbox, PanelBoundary } from './components/Common.tsx'
import { FactoryConveyor } from './components/FactoryConveyor.tsx'
import { FactoryWorkbench } from './components/FactoryWorkbench.tsx'
import { QuickIntakeModal } from './components/QuickIntakeModal.tsx'

const read = (key: string): string | null => { try { return localStorage.getItem(key) } catch { return null } }
const write = (key: string, value: string | null) => { try { value ? localStorage.setItem(key, value) : localStorage.removeItem(key) } catch { /* bỏ qua */ } }
const LAST_KEY = 'campaign:lastId'
const BOARD_POLL_MS = 2200

/** Chiến dịch AI — Chế độ Ads Factory: Băng chuyền đa sản phẩm realtime (trái) + Bàn thao tác liền mạch (phải). */
export function CampaignPage({ active = true, onOpenPublisher }: { active?: boolean; onOpenPublisher?: () => void }) {
  const [tier, setTier] = useState<Tier>('final')
  const [board, setBoard] = useState<FactoryBoard | null>(null)
  const [presets, setPresets] = useState<CampaignPresets | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(() => read(LAST_KEY))
  const [checkedIds, setCheckedIds] = useState<string[]>([])
  const [intakeOpen, setIntakeOpen] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [actionError, setActionError] = useState('')
  const [backendWarning, setBackendWarning] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [batchBusy, setBatchBusy] = useState(false)
  const [lightbox, setLightbox] = useState<string | null>(null)
  const [confirm, confirmDialog] = useConfirm()

  const flow = useFlowState(active)
  const { state, artifacts, loading, error, setError, loadError, refresh } = useCampaign(selectedId, tier)

  const refreshBoard = useCallback(async () => {
    try {
      const b = await getBoard(tier)
      setBoard(b)
      setLoadFailed(false)
      setSelectedId(cur => (cur && b.items.some(i => i.id === cur) ? cur : b.items[0]?.id ?? null))
      setCheckedIds(cur => cur.filter(id => b.items.some(i => i.id === id)))
    } catch {
      setLoadFailed(true)
    }
  }, [tier])

  const reloadAll = useCallback(async () => {
    const [bRes, pRes, mRes] = await Promise.allSettled([getBoard(tier), listPresets(), getBackendMeta()])
    if (bRes.status === 'fulfilled') {
      setBoard(bRes.value)
      setSelectedId(cur => (cur && bRes.value.items.some(i => i.id === cur) ? cur : bRes.value.items[0]?.id ?? null))
    }
    if (pRes.status === 'fulfilled') setPresets(pRes.value)
    if (mRes.status === 'fulfilled') setBackendWarning(backendMismatch(mRes.value))
    setLoadFailed(bRes.status === 'rejected')
  }, [tier])

  useEffect(() => { if (active) void reloadAll() }, [active, reloadAll])
  useEffect(() => { if (board) write(LAST_KEY, selectedId) }, [board, selectedId])

  const anyActiveOnBoard = useMemo(
    () => (board?.items ?? []).some(it => isBoardItemActive(it.stage)),
    [board],
  )

  useEffect(() => {
    if (!active) return
    if (!anyActiveOnBoard && !loadFailed) return
    const timer = window.setInterval(() => {
      void refreshBoard()
    }, loadFailed ? RETRY_MS : BOARD_POLL_MS)
    return () => window.clearInterval(timer)
  }, [active, anyActiveOnBoard, loadFailed, refreshBoard])

  // Khi SP đang chọn vừa xong intake/run trên board -> đồng bộ ngay cột phải
  const prevBoardStage = useRef<string>('')
  useEffect(() => {
    const curItem = board?.items.find(i => i.id === selectedId)
    const sig = curItem ? `${curItem.stage}:${curItem.clips_done}:${curItem.has_final}:${curItem.updated_at}` : ''
    if (sig && prevBoardStage.current && sig !== prevBoardStage.current) {
      void refresh()
    }
    prevBoardStage.current = sig
  }, [board, selectedId, refresh])

  const refreshBoth = useCallback(async () => {
    await Promise.all([refresh(), refreshBoard()])
  }, [refresh, refreshBoard])

  const runForCampaign = useCallback(async (cid: string, target: string, elements?: string[], tierOverride?: Tier) => {
    const runTier = tierOverride ?? tier
    setBusy(true)
    setError('')
    setActionError('')
    try {
      let started
      try {
        started = await runTarget(cid, target, runTier, false, elements)
      } catch (e) {
        if (!(e instanceof RunNeedsConfirmation)) throw e
        const credit = e.plan.estimated_credit ?? e.plan.total_credit
        if (e.kind === 'over_budget') {
          throw new Error(`Vượt trần credit của chiến dịch (cần ~${credit}, đã dùng ${e.plan.spent_credit}, trần ${e.plan.credit_cap}).`)
        }
        const runCount = e.plan.items.filter(i => i.step_key === 'clip' && i.action === 'run').length
        const ok = await confirm({
          title: runCount > 1
            ? `Đẩy chuỗi ${runCount} đoạn vào hàng đợi Flow (~${credit} credit)?`
            : `Đẩy video vào hàng đợi Google Flow (~${credit} credit)?`,
          message: [
            'Sau khi Flow render xong, video sẽ chờ bạn kiểm duyệt trước khi ghép FFmpeg (không tự ghép).',
            flow === 'off' ? 'Cảnh báo: Extension Google Flow chưa kết nối.' : '',
          ].filter(Boolean).join(' '),
          confirmLabel: `Đẩy vào hàng đợi (~${credit}cr)`,
        })
        if (!ok) return
        started = await runTarget(cid, target, runTier, true, elements)
      }
      if (!started.exec_id) setActionError(nothingToRunMessage(started.plan, target))
    } catch (e) {
      setActionError(errorMessage(e))
    } finally {
      setBusy(false)
      await refreshBoth()
    }
  }, [confirm, flow, refreshBoth, setError, tier])

  const handleQuickAction = useCallback(async (item: FactoryBoardItem, action: 'script' | 'clip' | 'cancel' | 'publish') => {
    if (action === 'publish') {
      onOpenPublisher?.()
      return
    }
    if (action === 'cancel') {
      try { await cancelRun(item.id); await refreshBoth() } catch (e) { setActionError(errorMessage(e)) }
      return
    }
    await runForCampaign(item.id, action, undefined, tier)
  }, [onOpenPublisher, refreshBoth, runForCampaign, tier])

  const handleBatchRun = useCallback(async (target: 'script' | 'clip', overrideIds?: string[]) => {
    const ids = overrideIds ?? checkedIds
    if (!ids.length) return
    setBatchBusy(true)
    setActionError('')
    try {
      let res
      try {
        res = await batchRun(ids, target, tier, false)
      } catch (e) {
        if (!(e instanceof BatchNeedsConfirmation)) throw e
        const p = e.payload
        const listText = (p.campaigns ?? []).map(c => `• ${c.name} (~${c.credit}cr)`).join('\n')
        const ok = await confirm({
          title: `Đẩy ${p.campaigns?.length ?? 0} sản phẩm vào hàng đợi Flow (~${p.total_credit} credit)?`,
          message: `${listText}\n\nCác sản phẩm sẽ xếp hàng chạy tuần tự an toàn qua Google Flow; xong video nào bạn duyệt trước rồi mới ghép FFmpeg.`,
          confirmLabel: `Đẩy hàng loạt (~${p.total_credit}cr)`,
        })
        if (!ok) return
        res = await batchRun(ids, target, tier, true)
      }
      if ((res.started?.length ?? 0) === 0 && res.skipped.length > 0) {
        setActionError(`Chưa chạy được SP nào: ${res.skipped.map(s => `${s.name || s.id}: ${s.reason}`).join('; ')}`)
      } else {
        setCheckedIds([])
      }
    } catch (e) {
      setActionError(errorMessage(e))
    } finally {
      setBatchBusy(false)
      await refreshBoth()
    }
  }, [checkedIds, confirm, refreshBoth, tier])

  const scriptedReadyIds = useMemo(
    () => (board?.items ?? []).filter(i => i.stage === 'scripted' || i.stage === 'partial_clips').map(i => i.id),
    [board],
  )

  const queue = board?.queue ?? { flow_running: 0, flow_queued: 0, llm_running: 0, local_running: 0 }

  return (
    <div className="cp-page cp-factory-page" data-testid="campaign-factory-page">
      {confirmDialog}

      {/* Enterprise Factory Top Control Bar */}
      <header className="cp-factory-topbar">
        <div className="cp-factory-brand">
          <div className="cp-factory-ico"><Layers size={17} /></div>
          <div>
            <h1>Chiến dịch AI · Ads Factory</h1>
            <p className="cp-note">Dây chuyền sản xuất đa sản phẩm · Google Flow Omni 1.2 (mặc định 15s không mặt + nối frame cuối)</p>
          </div>
        </div>

        <div className="cp-factory-status-group">
          {/* Trạng thái hàng đợi Flow & kết nối */}
          <div className={`cp-queue-pill ${queue.flow_running > 0 ? 'is-active' : ''}`} data-testid="flow-queue-pill">
            <span className={`cp-dot ${flow === 'off' ? 'is-off' : queue.flow_running > 0 ? 'is-busy' : 'is-ok'}`} />
            <span>
              {flow === 'off'
                ? 'Flow chưa kết nối'
                : queue.flow_running > 0
                  ? `Flow: đang render ${queue.flow_running}${queue.flow_queued > 0 ? ` · chờ ${queue.flow_queued}` : ''}`
                  : 'Flow sẵn sàng'}
            </span>
          </div>

          {/* Chọn nhanh chất lượng chung toàn dây chuyền */}
          <div className="cp-tier-pill" role="radiogroup" aria-label="Chất lượng Flow toàn dây chuyền">
            <button type="button" className={tier === 'draft' ? 'is-active' : ''} onClick={() => setTier('draft')}>360p (rẻ)</button>
            <button type="button" className={tier === 'final' ? 'is-active' : ''} onClick={() => setTier('final')}>720p (nét)</button>
          </div>

          {scriptedReadyIds.length > 1 && (
            <button
              type="button"
              className="btn-g cp-small"
              disabled={batchBusy}
              onClick={() => void handleBatchRun('clip', scriptedReadyIds)}
              data-testid="push-all-scripted-btn"
            >
              <Clapperboard size={13} /> Đẩy {scriptedReadyIds.length} SP vào Flow
            </button>
          )}

          <button type="button" className="btn-p cp-small" onClick={() => setIntakeOpen(true)} data-testid="open-intake-btn">
            <Plus size={14} /> Nạp SP mới
          </button>
        </div>
      </header>

      {backendWarning && (
        <div className="cp-backend-warning" role="alert">
          <strong>Backend chưa cập nhật.</strong> {backendWarning}
          <button type="button" className="btn-g cp-small" onClick={() => void reloadAll()}>Kiểm tra lại</button>
        </div>
      )}
      {(loadFailed || loadError) && (
        <div className="cp-error" role="alert" data-testid="load-error">
          <AlertCircle size={15} />
          <span>Không kết nối được máy chủ nội bộ. Đang tự thử lại…</span>
          <button type="button" className="btn-g cp-xs" onClick={() => void reloadAll()}>Thử lại</button>
        </div>
      )}
      <ErrorBanner message={actionError || error} onClose={() => { setActionError(''); setError('') }} />

      {/* 2-Column Enterprise Factory Split */}
      <div className="cp-factory-split">
        <FactoryConveyor
          board={board}
          selectedId={selectedId}
          tier={tier}
          checkedIds={checkedIds}
          onSelect={id => setSelectedId(id)}
          onToggleCheck={id => setCheckedIds(cur => (cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id]))}
          onClearChecks={() => setCheckedIds([])}
          onOpenIntake={() => setIntakeOpen(true)}
          onQuickAction={(item, act) => void handleQuickAction(item, act)}
          onBatchRun={target => void handleBatchRun(target)}
          batchBusy={batchBusy}
        />

        <main className="cp-factory-detail">
          {selectedId && state?.campaign && state.campaign.id === selectedId ? (
            <PanelBoundary label={state.campaign.name}>
              <FactoryWorkbench
                key={selectedId}
                campaignId={selectedId}
                state={state}
                artifacts={artifacts}
                presets={presets}
                busy={busy}
                tier={tier}
                onTier={setTier}
                flow={flow}
                confirm={confirm}
                onChanged={refreshBoth}
                onRun={(target, elements, t) => runForCampaign(selectedId, target, elements, t)}
                onRename={async name => {
                  try { await updateCampaign(selectedId, { name }); await refreshBoth(); return true } catch (e) { setActionError(errorMessage(e)); return false }
                }}
                onSetCap={async cap => {
                  try { await updateCampaign(selectedId, { credit_cap: cap }); await refreshBoth(); return true } catch (e) { setActionError(errorMessage(e)); return false }
                }}
                onDelete={async () => {
                  const ok = await confirm({
                    title: `Xóa sản phẩm “${state.campaign!.name}”?`,
                    message: 'Toàn bộ ảnh và video của sản phẩm này sẽ bị xóa khỏi dây chuyền.',
                    confirmLabel: 'Xóa',
                    danger: true,
                  })
                  if (!ok) return
                  try { await deleteCampaign(selectedId); await refreshBoard() } catch (e) { setActionError(errorMessage(e)) }
                }}
                onError={setActionError}
                onPreview={setLightbox}
                onOpenPublisher={onOpenPublisher}
              />
            </PanelBoundary>
          ) : loading && selectedId ? (
            <div className="cp-factory-placeholder">
              <Loader2 size={22} className="spinning" />
              <span>Đang tải thông tin sản phẩm…</span>
            </div>
          ) : (
            <div className="cp-factory-placeholder" data-testid="first-campaign">
              <Sparkles size={28} />
              <h2>Bắt đầu dây chuyền Ads Factory</h2>
              <p className="cp-hint" style={{ maxWidth: 480 }}>
                Nạp đồng thời nhiều sản phẩm (SP 1, SP 2, SP 3…). Trong lúc SP 1 render trên Google Flow, bạn vẫn tự do nạp ảnh, chỉnh USP và viết kịch bản cho các sản phẩm kế tiếp ngay trên cùng một màn hình.
              </p>
              <button type="button" className="btn-p" onClick={() => setIntakeOpen(true)}>
                <Plus size={15} /> Nạp sản phẩm đầu tiên
              </button>
            </div>
          )}
        </main>
      </div>

      <QuickIntakeModal
        open={intakeOpen}
        presets={presets}
        tier={tier}
        onClose={() => setIntakeOpen(false)}
        onCreated={async id => {
          setSelectedId(id)
          await refreshBoard()
        }}
        onError={setActionError}
      />

      <Lightbox src={lightbox} onClose={() => setLightbox(null)} />
    </div>
  )
}

export default CampaignPage
