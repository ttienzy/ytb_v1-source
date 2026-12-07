import { useRef } from 'react'
import { Clapperboard, Crosshair, Film, FolderOpen, ImageIcon, MoreHorizontal, RotateCcw, Trash2, Zap, Loader2 } from 'lucide-react'
import { openHelp } from '../../help/openHelp'
import { CANVAS_TABS, nextTab, runLabel, type CanvasTabId, type FlowState } from '../services/canvasHeader'
import { ToolbarMenu } from './ToolbarMenu'
import './workflowToolbar.css'

const TAB_INFO: Record<CanvasTabId, { title: string; description: string; Icon: typeof Film }> = {
  chaining: { title: 'Kịch Bản Liên Hoàn', description: 'Từ ảnh sản phẩm: phân tích, viết kịch bản rồi tạo chuỗi clip nối tiếp', Icon: Film },
  motion: { title: 'Motion Control', description: 'Chuyển động tác từ một video mẫu sang nhân vật và bối cảnh của bạn', Icon: Crosshair },
  muse: { title: 'Muse Canvas', description: 'Canvas tự do: tạo ảnh, kịch bản bằng Muse hoặc ChatGPT rồi tạo clip Flow', Icon: Clapperboard },
}

const FLOW_TEXT: Record<FlowState, string> = {
  checking: 'Đang kiểm tra Flow',
  ready: 'Flow sẵn sàng',
  off: 'Flow chưa kết nối',
  unknown: 'Chưa rõ trạng thái Flow',
}

interface WorkflowToolbarProps {
  activeTab: CanvasTabId
  onTabChange: (tab: CanvasTabId) => void
  running: Record<CanvasTabId, boolean>
  flow: FlowState
  exportedCount: number
  imageCount: number
  onOpenLibrary: () => void
  onOpenImageLibrary: () => void
  /** Chỗ để Motion Control / Muse Canvas đặt nút riêng của mình lên thanh này (createPortal). */
  slotRef: (el: HTMLDivElement | null) => void
  startNodeType?: string
  startNodeTitle: string
  isRunning: boolean
  onRun: () => void
  orphanCount: number
  onCleanOrphans: () => void
  onReset: () => void
}

export function WorkflowToolbar(p: WorkflowToolbarProps) {
  const tabs = useRef<Partial<Record<CanvasTabId, HTMLButtonElement | null>>>({})
  const busy = p.running.chaining

  return (
    <header className="wfh">
      <div className="wfh-tabs" role="tablist" aria-label="Chế độ làm việc Canvas AI">
        {CANVAS_TABS.map((id) => {
          const { title, description, Icon } = TAB_INFO[id]
          const selected = id === p.activeTab
          return (
            <button
              key={id}
              ref={(el) => {
                tabs.current[id] = el
              }}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              className="wfh-tab"
              title={description}
              onClick={() => p.onTabChange(id)}
              onKeyDown={(e) => {
                const to = nextTab(id, e.key)
                if (!to) return
                e.preventDefault()
                p.onTabChange(to)
                tabs.current[to]?.focus()
              }}
            >
              <Icon size={15} aria-hidden="true" />
              <span>{title}</span>
              {p.running[id] && <i className="wfh-dot is-running" role="img" aria-label="đang chạy" title="Đang chạy" />}
            </button>
          )
        })}
      </div>

      <div className="wfh-actions">
        <button
          type="button"
          className={`wfh-flow is-${p.flow}`}
          disabled={p.flow === 'ready' || p.flow === 'checking'}
          aria-label={FLOW_TEXT[p.flow]}
          title={p.flow === 'off' ? 'Bấm để xem cách kết nối Google Flow' : p.flow === 'unknown' ? 'App chưa hỏi được máy chủ nội bộ, đang tự thử lại' : FLOW_TEXT[p.flow]}
          onClick={() => openHelp('Canvas AI', 'problems')}
        >
          <i className="wfh-dot" aria-hidden="true" />
          <span>{FLOW_TEXT[p.flow]}</span>
        </button>

        <ToolbarMenu
          label="Thư viện"
          icon={<FolderOpen size={15} aria-hidden="true" />}
          items={[
            { label: 'Thư Viện Video', icon: <Film size={15} />, count: p.exportedCount, onSelect: p.onOpenLibrary },
            { label: 'Thư Viện Ảnh', icon: <ImageIcon size={15} />, count: p.imageCount, onSelect: p.onOpenImageLibrary },
          ]}
        />

        <div className="wfh-slot" ref={p.slotRef} />

        {p.activeTab === 'chaining' && (
          <>
            <ToolbarMenu
              label="Thêm thao tác"
              iconOnly
              icon={<MoreHorizontal size={16} aria-hidden="true" />}
              items={[
                ...(p.orphanCount > 0
                  ? [{ label: `Xóa ${p.orphanCount} node chưa nối dây`, icon: <Trash2 size={15} />, disabledReason: busy ? 'Đang chạy, chờ xong đã' : undefined, onSelect: p.onCleanOrphans }]
                  : []),
                { label: 'Làm lại từ đầu', icon: <RotateCcw size={15} />, danger: true, disabledReason: busy ? 'Đang chạy, chờ xong đã' : undefined, onSelect: p.onReset },
              ]}
            />
            <button
              type="button"
              className="wfh-btn is-primary"
              disabled={p.isRunning}
              title={`Bắt đầu từ node chính: ${p.startNodeTitle}. Chưa tạo video nên không tốn credit Flow.`}
              onClick={p.onRun}
            >
              {p.isRunning ? <Loader2 size={15} className="animate-spin" aria-hidden="true" /> : <Zap size={15} aria-hidden="true" />}
              <span>{p.isRunning ? 'Đang chạy…' : runLabel(p.startNodeType)}</span>
            </button>
          </>
        )}
      </div>
    </header>
  )
}
