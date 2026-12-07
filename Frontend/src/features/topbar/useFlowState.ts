import { useEffect, useState } from 'react'
import { API_URL } from '../../shared/constants'
import type { VeoBridgeStatus } from '../veo-studio/types'
import { flowState, type FlowState } from './topbarLogic'

/** Flow đã kết nối chưa, hỏi lại định kỳ khi `enabled` (dùng ở chỗ sắp tốn credit). */
export function useFlowState(enabled: boolean): FlowState {
  const [status, setStatus] = useState<VeoBridgeStatus | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!enabled) return
    let alive = true
    const check = async () => {
      try {
        const res = await fetch(`${API_URL}/api/veo/status`, { signal: AbortSignal.timeout(8000) })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const s = await res.json()
        if (alive) { setStatus(s); setFailed(false) }
      } catch {
        if (alive) setFailed(true)
      }
    }
    void check()
    const t = window.setInterval(check, 10000)
    return () => { alive = false; window.clearInterval(t) }
  }, [enabled])
  return flowState(status, failed)
}
