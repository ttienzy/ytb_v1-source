import { useMemo, useState } from 'react'
import {
  AlertTriangle,
  Check,
  Clapperboard,
  Eye,
  Film,
  Loader2,
  Package,
  Plus,
  Search,
  Send,
  Sparkles,
  Square,
} from 'lucide-react'
import { artifactUrl } from '../services/campaignApi.ts'
import { factoryStageMeta, isBoardItemActive, progressText } from '../services/campaignView.ts'
import type { FactoryBoard, FactoryBoardItem, Tier } from '../types.ts'

export type BoardFilter = 'all' | 'draft' | 'scripted' | 'active' | 'review_clips' | 'ready' | 'error'

interface Props {
  board: FactoryBoard | null
  selectedId: string | null
  tier: Tier
  checkedIds: string[]
  onSelect: (id: string) => void
  onToggleCheck: (id: string) => void
  onClearChecks: () => void
  onOpenIntake: () => void
  onQuickAction: (item: FactoryBoardItem, action: 'script' | 'clip' | 'cancel' | 'publish') => void
  onBatchRun: (target: 'script' | 'clip') => void
  batchBusy: boolean
}

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd')

const FILTERS: { id: BoardFilter; label: string }[] = [
  { id: 'all', label: 'Tất cả' },
  { id: 'draft', label: 'Soạn' },
  { id: 'scripted', label: 'Chờ Flow' },
  { id: 'active', label: 'Đang chạy' },
  { id: 'review_clips', label: 'Duyệt clip' },
  { id: 'ready', label: 'Xong' },
  { id: 'error', label: 'Lỗi' },
]

function matchesFilter(item: FactoryBoardItem, filter: BoardFilter): boolean {
  if (filter === 'all') return true
  if (filter === 'error') return item.has_error
  if (filter === 'active') return isBoardItemActive(item.stage)
  if (filter === 'review_clips') return item.stage === 'review_clips' || item.stage === 'partial_clips'
  return item.stage === filter
}

/** Cột trái chế độ Factory: Băng chuyền đa sản phẩm realtime + nút thao tác nhanh + chạy hàng loạt. */
export function FactoryConveyor({
  board,
  selectedId,
  tier,
  checkedIds,
  onSelect,
  onToggleCheck,
  onClearChecks,
  onOpenIntake,
  onQuickAction,
  onBatchRun,
  batchBusy,
}: Props) {
  const [filter, setFilter] = useState<BoardFilter>('all')
  const [query, setQuery] = useState('')

  const items = board?.items ?? []
  const counts = board?.counts
  const checkedSet = useMemo(() => new Set(checkedIds), [checkedIds])

  const visible = useMemo(() => {
    const q = fold(query.trim())
    return items.filter(it => matchesFilter(it, filter) && (!q || fold(it.name).includes(q)))
  }, [items, filter, query])

  return (
    <aside className="cp-conveyor" aria-label="Băng chuyền sản phẩm" data-testid="factory-conveyor">
      <div className="cp-conveyor-top">
        <div className="cp-row" style={{ justifyContent: 'space-between' }}>
          <h3 className="cp-conveyor-title">
            Dây chuyền <span className="cp-count-pill">{counts?.all ?? items.length}</span>
          </h3>
          <button type="button" className="btn-p cp-small" onClick={onOpenIntake} data-testid="conveyor-add-btn">
            <Plus size={13} /> Nạp SP
          </button>
        </div>

        <label className="cp-search-box">
          <Search size={13} aria-hidden />
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Tìm sản phẩm trên dây chuyền…"
            aria-label="Tìm sản phẩm"
          />
        </label>

        <div className="cp-filter-strip" role="tablist" aria-label="Lọc trạng thái dây chuyền">
          {FILTERS.map(f => {
            const c = counts ? counts[f.id] : 0
            const active = filter === f.id
            if (f.id === 'error' && c === 0 && !active) return null
            return (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`cp-filter-chip ${active ? 'is-active' : ''} ${f.id === 'error' && c > 0 ? 'is-err' : ''}`}
                onClick={() => setFilter(f.id)}
              >
                {f.label} {c > 0 && <span>{c}</span>}
              </button>
            )
          })}
        </div>

        {checkedIds.length > 0 && (
          <div className="cp-batch-bar" data-testid="factory-batch-bar">
            <strong>Đã chọn {checkedIds.length} SP</strong>
            <div className="cp-row" style={{ gap: 6 }}>
              <button type="button" className="btn-g cp-xs" disabled={batchBusy} onClick={() => onBatchRun('script')}>
                <Sparkles size={11} /> Viết KB (0cr)
              </button>
              <button type="button" className="btn-p cp-xs" disabled={batchBusy} onClick={() => onBatchRun('clip')}>
                <Clapperboard size={11} /> Đẩy Flow
              </button>
              <button type="button" className="cp-link-btn" onClick={onClearChecks}>Bỏ chọn</button>
            </div>
          </div>
        )}
      </div>

      <div className="cp-conveyor-list">
        {visible.length === 0 ? (
          <div className="cp-conveyor-empty">
            <Package size={24} />
            <p>{items.length === 0 ? 'Chưa có sản phẩm nào trên dây chuyền.' : 'Không có sản phẩm khớp bộ lọc.'}</p>
            {items.length === 0 && (
              <button type="button" className="btn-p cp-small" onClick={onOpenIntake}>
                <Plus size={13} /> Nạp sản phẩm đầu tiên
              </button>
            )}
          </div>
        ) : (
          visible.map(item => {
            const meta = factoryStageMeta(item)
            const active = item.id === selectedId
            const checked = checkedSet.has(item.id)
            const estCr = tier === 'final' ? item.est_credit_final : item.est_credit_draft
            const liveLine = item.live_message
              ? progressText({ message: item.live_message, started_at: item.live_started_at ?? Date.now() / 1000 })
              : ''

            return (
              <div
                key={item.id}
                className={`cp-conv-card ${active ? 'is-selected' : ''} ${meta.busy ? 'is-busy' : ''} ${item.has_error ? 'has-error' : ''}`}
                onClick={() => onSelect(item.id)}
                data-testid={`conv-item-${item.id}`}
              >
                <div className="cp-conv-head">
                  <label className="cp-conv-check" onClick={e => e.stopPropagation()} title="Chọn để chạy hàng loạt">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => onToggleCheck(item.id)}
                      aria-label={`Chọn ${item.name}`}
                    />
                  </label>
                  <div className="cp-conv-thumb">
                    {item.thumb_artifact_id ? (
                      <img src={artifactUrl(item.thumb_artifact_id)} alt={item.name} loading="lazy" />
                    ) : (
                      <Package size={18} />
                    )}
                  </div>
                  <div className="cp-conv-meta">
                    <strong className="cp-conv-name" title={item.name}>{item.name}</strong>
                    <div className="cp-conv-sub">
                      <span>{item.total_seconds}s</span>
                      <span>·</span>
                      <span>{item.subject_mode === 'product_only' ? 'Không mặt' : 'Có mẫu'}</span>
                      <span>·</span>
                      <span className="cp-tabular">~{estCr}cr</span>
                    </div>
                  </div>
                  <span className={`cp-badge cp-tone-${meta.tone} cp-conv-badge`}>
                    {meta.busy && <Loader2 size={10} className="spinning" />}
                    {meta.label}
                  </span>
                </div>

                {/* 4 trạm băng chuyền ngang: Ảnh -> KB -> Flow -> Ghép */}
                <div className="cp-track" aria-label="Tiến độ dây chuyền">
                  {([
                    { key: 'assets', label: 'Ảnh', st: meta.stations.assets },
                    { key: 'script', label: 'Kịch bản', st: meta.stations.script },
                    { key: 'flow', label: item.clips_total > 1 ? `Flow ${item.clips_done}/${item.clips_total}` : 'Flow', st: meta.stations.flow },
                    { key: 'assemble', label: 'Thành phẩm', st: meta.stations.assemble },
                  ] as const).map(node => (
                    <span key={node.key} className={`cp-track-node is-${node.st}`}>
                      <i>{node.st === 'done' ? <Check size={9} strokeWidth={3} /> : null}</i>
                      {node.label}
                    </span>
                  ))}
                </div>

                {/* Trạng thái live / lỗi / nút thao tác 1-click */}
                <div className="cp-conv-foot" onClick={e => e.stopPropagation()}>
                  {meta.busy ? (
                    <>
                      <span className="cp-conv-live" title={liveLine}>{liveLine || meta.label}</span>
                      {item.active_exec && (
                        <button type="button" className="btn-g cp-xs is-danger" onClick={() => onQuickAction(item, 'cancel')}>
                          <Square size={10} /> Dừng
                        </button>
                      )}
                    </>
                  ) : item.has_error ? (
                    <>
                      <span className="cp-conv-err" title={item.last_error}>
                        <AlertTriangle size={12} /> {item.has_unknown_run ? 'Chưa rõ kết quả Flow' : (item.last_error.slice(0, 48) || 'Gặp lỗi')}
                      </span>
                      <button type="button" className="btn-g cp-xs" onClick={() => onSelect(item.id)}>
                        Kiểm tra
                      </button>
                    </>
                  ) : (
                    <>
                      <span className="cp-conv-credit cp-tabular">
                        {item.spent_credit > 0 ? `Đã dùng ${item.spent_credit}cr` : `${item.product_count} ảnh SP`}
                      </span>
                      {item.stage === 'draft' && item.product_count > 0 && (
                        <button type="button" className="btn-g cp-xs" onClick={() => onQuickAction(item, 'script')}>
                          <Sparkles size={11} /> Viết KB
                        </button>
                      )}
                      {(item.stage === 'scripted' || item.stage === 'partial_clips') && (
                        <button type="button" className="btn-p cp-xs" onClick={() => onQuickAction(item, 'clip')}>
                          <Clapperboard size={11} /> Đẩy Flow
                        </button>
                      )}
                      {item.stage === 'review_clips' && (
                        <button type="button" className="btn-g cp-xs is-amber" onClick={() => onSelect(item.id)}>
                          <Eye size={11} /> Duyệt & Ghép
                        </button>
                      )}
                      {item.stage === 'ready' && (
                        <button type="button" className="btn-g cp-xs is-ok" onClick={() => onQuickAction(item, 'publish')}>
                          <Send size={11} /> Đăng Pippit
                        </button>
                      )}
                      {item.stage === 'draft' && item.product_count === 0 && (
                        <button type="button" className="btn-g cp-xs" onClick={() => onSelect(item.id)}>
                          <Film size={11} /> Nạp ảnh
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            )
          })
        )}
      </div>
    </aside>
  )
}
