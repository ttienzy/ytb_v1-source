import { useEffect, useRef, type ReactNode } from 'react'
import { AlertTriangle, Check, ChevronDown, CircleDashed, Loader2, RefreshCw } from 'lucide-react'
import { KeepAlive } from '../../../shared/KeepAlive'
import type { SectionDef, SectionStatus, SectionTone } from '../services/campaignGuide.ts'

const ICON: Record<SectionTone, typeof Check> = { run: Loader2, check: AlertTriangle, do: CircleDashed, approve: CircleDashed, redo: RefreshCw, wait: CircleDashed, done: Check }

interface Props {
  def: SectionDef
  status: SectionStatus
  open: boolean
  unsaved: boolean
  /** Đổi giá trị = cuộn tới mục này. */
  scrollKey: number
  onToggle: () => void
  children: ReactNode
}

/** Một mục của chặng: gập thành một dòng, mở ra thì hiện các thẻ. Nội dung vẫn sống khi gập nên không mất chữ đang sửa. */
export function Section({ def, status, open, unsaved, scrollKey, onToggle, children }: Props) {
  const Icon = ICON[status.tone]
  const ref = useRef<HTMLElement>(null)
  useEffect(() => { if (scrollKey > 0) ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [scrollKey])
  return (
    <section className={`cp-sec ${open ? 'is-open' : ''}`} ref={ref} data-testid={`sec-${def.id}`}>
      <button type="button" className="cp-sec-head" aria-expanded={open} onClick={onToggle} data-testid={`sec-head-${def.id}`}>
        <span className={`cp-sec-icon is-${status.tone}`}><Icon size={14} strokeWidth={status.tone === 'done' ? 3 : 2} className={status.tone === 'run' ? 'spinning' : ''} aria-hidden /></span>
        <strong>{def.title}</strong>
        <span className={`cp-sec-status is-${status.tone}`}>{status.text}</span>
        {unsaved && <span className="cp-sec-unsaved">Chưa lưu</span>}
        <ChevronDown size={16} className="cp-sec-chevron" aria-hidden />
      </button>
      <KeepAlive active={open} className="cp-sec-body">{children}</KeepAlive>
    </section>
  )
}
