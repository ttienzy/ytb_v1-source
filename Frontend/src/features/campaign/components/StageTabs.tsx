import { Check } from 'lucide-react'
import { STAGES, stageStatus, type GuideTask, type StageId } from '../services/campaignGuide.ts'
import type { CampaignState } from '../types.ts'

interface Props {
  state: CampaignState
  tasks: GuideTask[]
  active: StageId
  onSelect: (stage: StageId) => void
}

/** Ba chặng; dưới tên chặng là việc còn lại của chặng đó. */
export function StageTabs({ state, tasks, active, onSelect }: Props) {
  return (
    <nav className="cp-stages" aria-label="Các chặng của chiến dịch">
      {STAGES.map(stage => {
        const status = stageStatus(state, stage.id, tasks)
        return (
          <button key={stage.id} type="button" className={`cp-stage is-${status.tone} ${active === stage.id ? 'is-active' : ''}`}
                  aria-current={active === stage.id ? 'step' : undefined} data-testid={`stage-tab-${stage.id}`} onClick={() => onSelect(stage.id)}>
            <span className="cp-stage-num">{status.tone === 'done' ? <Check size={13} strokeWidth={3} /> : stage.id}</span>
            <span className="cp-stage-text">
              <strong>{stage.title}</strong>
              <small title={status.text}>{status.text}</small>
            </span>
          </button>
        )
      })}
    </nav>
  )
}
