import { AlertTriangle, ArrowDown, CheckCircle2, Loader2, PlayCircle, Square } from 'lucide-react'
import { nextTask, runningSections, type GuideTask, type SectionId } from '../services/campaignGuide.ts'
import type { CampaignState } from '../types.ts'

interface Props {
  state: CampaignState
  tasks: GuideTask[]
  running: boolean
  onGo: (section: SectionId) => void
  onCancel: () => void
}

/** Một dòng đầu trang: đang chạy gì, hoặc việc tiếp theo là gì, kèm nút đi tới đó. */
export function NextBar({ state, tasks, running, onGo, onCancel }: Props) {
  if (running) {
    const active = runningSections(state)
    return (
      <div className="cp-next is-run" role="status" data-testid="next-bar">
        <Loader2 size={17} className="spinning" aria-hidden />
        <span><b>Đang chạy</b>{active.length ? `: ${active.map(s => s.title).join(', ')}` : ', đang chuẩn bị…'}</span>
        {active[0] && <button type="button" className="btn-g cp-small" onClick={() => onGo(active[0].id)}>Xem</button>}
        <button type="button" className="btn-g cp-small" onClick={onCancel} title="Dừng phần chưa gửi; lệnh đã gửi lên Flow thì không hủy được"><Square size={12} /> Dừng</button>
      </div>
    )
  }
  const task = nextTask(tasks)
  if (task) {
    const check = task.kind === 'check'
    return (
      <div className={`cp-next ${check ? 'is-check' : 'is-do'}`} role="status" data-testid="next-bar">
        {check ? <AlertTriangle size={17} aria-hidden /> : <PlayCircle size={17} aria-hidden />}
        <span><b>{check ? 'Làm ngay' : 'Tiếp theo'}</b>: {task.text}</span>
        <button type="button" className="btn-p cp-small" data-testid="next-go" onClick={() => onGo(task.section)}><ArrowDown size={14} /> Tới đó</button>
      </div>
    )
  }
  const redo = tasks.filter(t => t.kind === 'redo')
  return (
    <div className="cp-next is-done" role="status" data-testid="next-bar">
      <CheckCircle2 size={17} aria-hidden />
      <span><b>Video đã xong.</b>{redo.length > 0 && ` Tùy bạn: ${redo.map(t => t.text.replace(/^./, c => c.toLowerCase())).join('; ')}.`}</span>
      {redo.length > 0 && <button type="button" className="btn-g cp-small" onClick={() => onGo(redo[0].section)}>Xem phần cũ</button>}
      <button type="button" className={`${redo.length ? 'btn-g' : 'btn-p'} cp-small`} data-testid="next-go" onClick={() => onGo('final')}>Xem video</button>
    </div>
  )
}
