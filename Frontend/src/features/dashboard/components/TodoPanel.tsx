import { useState } from 'react'
import { AlertCircle, CheckCircle2, Clock, HelpCircle, XCircle } from 'lucide-react'
import type { TodoItem, TodoKind } from '../services/dashboardLogic'

const VISIBLE = 4
const ICON = { failed: XCircle, unposted: AlertCircle, warning: Clock }

interface TodoPanelProps {
  kind: TodoKind
  items: TodoItem[]
  onNavigate: (page: string) => void
}

export function TodoPanel({ kind, items, onNavigate }: TodoPanelProps) {
  const [showAll, setShowAll] = useState(false)
  const shown = showAll ? items : items.slice(0, VISIBLE)

  return (
    <section className="dsh-panel" aria-labelledby="dsh-todo-title" data-state={kind}>
      <div className="dsh-panel-head">
        <h2 id="dsh-todo-title">
          Cần xử lý{items.length > 0 && <span className="dsh-count">{items.length}</span>}
        </h2>
      </div>

      {kind === 'error' && (
        <p className="dsh-note">
          <AlertCircle size={16} aria-hidden="true" />
          <span>Chưa biết kênh nào cần đăng vì không tải được trạng thái kênh.</span>
        </p>
      )}
      {kind === 'loading' && items.length === 0 && (
        <div className="dsh-todo-list" aria-busy="true" aria-label="Đang tải việc cần xử lý">
          <span className="dsh-skeleton" style={{ height: 44 }} />
          <span className="dsh-skeleton" style={{ height: 44 }} />
        </div>
      )}
      {kind === 'no-channels' && (
        <div className="dsh-note">
          <HelpCircle size={16} aria-hidden="true" />
          <span>Chưa kết nối kênh nào. Kết nối YouTube hoặc Pippit để theo dõi lịch đăng.</span>
          <button type="button" className="dsh-btn is-primary" onClick={() => onNavigate('Cài đặt')}>
            Mở Cài đặt
          </button>
        </div>
      )}
      {kind === 'unknown' && (
        <p className="dsh-note">
          <HelpCircle size={16} aria-hidden="true" />
          <span>Chưa thấy việc nào, nhưng dữ liệu chưa tải đủ nên chưa chắc chắn.</span>
        </p>
      )}
      {kind === 'clear' && (
        <p className="dsh-note is-ok">
          <CheckCircle2 size={16} aria-hidden="true" />
          <span>Không có việc cần xử lý. Mọi kênh đều đủ bài.</span>
        </p>
      )}

      {items.length > 0 && (
        <ul className="dsh-todo-list">
          {shown.map((item) => {
            const Icon = ICON[item.kind]
            return (
              <li key={item.id} className={`dsh-todo is-${item.kind}`}>
                <Icon size={18} aria-hidden="true" />
                <div className="dsh-todo-text">
                  <strong>{item.title}</strong>
                  <span>{item.detail}</span>
                </div>
                <button
                  type="button"
                  className={`dsh-btn ${item.kind === 'warning' ? '' : 'is-primary'}`}
                  aria-label={`${item.action}: ${item.title}`}
                  onClick={() => onNavigate(item.page)}
                >
                  {item.action}
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {items.length > VISIBLE && (
        <button type="button" className="dsh-link dsh-more" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
          {showAll ? 'Thu gọn' : `Xem thêm ${items.length - VISIBLE} việc`}
        </button>
      )}
    </section>
  )
}
