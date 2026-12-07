import { useEffect, useState } from 'react'
import { getBridgeStatus } from '../../veo-studio/services/veoApi'
import type { VeoBridgeStatus } from '../../veo-studio/types'
import { flowState, type FlowState } from '../services/canvasHeader'

const POLL_MS = 15000

/** Trạng thái Flow (bridge + extension), hỏi lại định kỳ khi Canvas AI đang hiện. */
export function useFlowStatus(enabled: boolean): FlowState {
  const [status, setStatus] = useState<VeoBridgeStatus | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!enabled) return
    let alive = true
    const check = () =>
      getBridgeStatus().then(
        (s) => {
          if (!alive) return
          setStatus(s)
          setFailed(false)
        },
        () => alive && setFailed(true),
      )
    void check()
    const t = window.setInterval(check, POLL_MS)
    return () => {
      alive = false
      window.clearInterval(t)
    }
  }, [enabled])
  return flowState(status, failed)
}
