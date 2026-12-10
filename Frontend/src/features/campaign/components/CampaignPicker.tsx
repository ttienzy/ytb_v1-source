import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Loader2, Plus, Search } from 'lucide-react'
import { shortDate } from '../services/campaignView.ts'
import type { CampaignSummary } from '../types.ts'

const SEARCH_FROM = 6           // ô tìm chỉ hiện khi danh sách đủ dài
/** So tên không phân biệt hoa thường và dấu tiếng Việt. */
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd')

/** Ô đặt tên chiến dịch mới. */
export function NewCampaignForm({ onCreate, autoFocus = true }: { onCreate: (name: string) => Promise<boolean>; autoFocus?: boolean }) {
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const submit = async () => {
    const n = name.trim()
    if (!n || saving) return
    setSaving(true)
    const ok = await onCreate(n)
    setSaving(false)
    if (ok) setName('')
  }
  return (
    <form className="cp-pick-new" onSubmit={e => { e.preventDefault(); void submit() }}>
      <input className="cp-input" value={name} onChange={e => setName(e.target.value)} placeholder="Tên chiến dịch mới, vd: Sữa tắm Weilaiya / Tai nghe…" aria-label="Tên chiến dịch mới" autoFocus={autoFocus} />
      <button type="submit" className="btn-p cp-small" disabled={!name.trim() || saving}>
        {saving ? <Loader2 size={13} className="spinning" /> : <Plus size={13} />} Tạo
      </button>
    </form>
  )
}

interface Props {
  campaigns: CampaignSummary[]
  current: CampaignSummary
  onSelect: (id: string) => void
  onCreate: (name: string) => Promise<boolean>
}

/** Tên chiến dịch đang mở, bấm để đổi sang chiến dịch khác hoặc tạo mới. */
export function CampaignPicker({ campaigns, current, onSelect, onCreate }: Props) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    setQuery('')
    const down = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key) }
  }, [open])

  const q = fold(query.trim())
  const shown = q ? campaigns.filter(c => fold(c.name).includes(q)) : campaigns

  return (
    <div className="cp-pick" ref={box}>
      <button type="button" className="cp-pick-btn" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(o => !o)} data-testid="campaign-picker" title="Đổi hoặc tạo chiến dịch">
        <span>{current.name}</span><ChevronDown size={18} aria-hidden />
      </button>
      {open && (
        <div className="cp-pick-pop" role="dialog" aria-label="Chọn chiến dịch">
          {campaigns.length >= SEARCH_FROM && (
            <label className="cp-pick-search"><Search size={14} aria-hidden />
              <input value={query} onChange={e => setQuery(e.target.value)} placeholder="Tìm chiến dịch" aria-label="Tìm chiến dịch" autoFocus /></label>
          )}
          <ul>
            {shown.map(c => (
              <li key={c.id}>
                <button type="button" aria-current={c.id === current.id ? 'true' : undefined} onClick={() => { setOpen(false); if (c.id !== current.id) onSelect(c.id) }}>
                  <span className="cp-pick-check">{c.id === current.id && <Check size={14} aria-hidden />}</span>
                  <span className="cp-pick-name">{c.name}</span>
                  <small>{shortDate(c.created_at)}</small>
                </button>
              </li>
            ))}
          </ul>
          {q && shown.length === 0 && <p className="cp-note">Không có chiến dịch nào khớp “{query}”.</p>}
          <NewCampaignForm autoFocus={false} onCreate={async name => { const ok = await onCreate(name); if (ok) setOpen(false); return ok }} />
        </div>
      )}
    </div>
  )
}
