import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

export interface ToolbarMenuItem {
  label: string
  icon?: ReactNode
  count?: number
  /** Có lý do = mục bị khóa, hiện lý do ngay dưới tên. */
  disabledReason?: string
  danger?: boolean
  onSelect: () => void
}

interface ToolbarMenuProps {
  label: string
  /** Chỉ hiện biểu tượng; `label` thành tên cho trình đọc màn hình. */
  iconOnly?: boolean
  icon: ReactNode
  items: ToolbarMenuItem[]
}

export function ToolbarMenu({ label, iconOnly, icon, items }: ToolbarMenuProps) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false)
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div className="wfh-menu" ref={box}>
      <button
        type="button"
        className={`wfh-btn ${iconOnly ? 'is-icon' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={iconOnly ? label : undefined}
        title={iconOnly ? label : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        {icon}
        {!iconOnly && <span>{label}</span>}
        {!iconOnly && <ChevronDown size={14} aria-hidden="true" />}
      </button>
      {open && (
        <div className="wfh-menu-list" role="menu">
          {items.map((it) => (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              className={it.danger ? 'is-danger' : ''}
              disabled={Boolean(it.disabledReason)}
              onClick={() => {
                setOpen(false)
                it.onSelect()
              }}
            >
              {it.icon}
              <span>
                {it.label}
                {it.disabledReason && <small>{it.disabledReason}</small>}
              </span>
              {typeof it.count === 'number' && <b>{it.count}</b>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
