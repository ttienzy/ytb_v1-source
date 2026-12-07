import { useCallback, useEffect, useRef, useState } from 'react'
import { getState, listArtifacts, listRuns } from '../services/campaignApi.ts'
import { errorMessage, isRunning } from '../services/campaignView.ts'
import type { ArtifactView, CampaignState, RunView, Tier } from '../types.ts'

const POLL_MS = 1500
/** Không tải được (backend đang khởi động lại…): tự thử lại, người dùng không phải bấm gì. */
export const RETRY_MS = 5000

/** Tải trạng thái chiến dịch + ảnh + sổ chạy; tự cập nhật khi đang có lượt chạy, tự thử lại khi mất kết nối. */
export function useCampaign(campaignId: string | null, tier: Tier = 'draft') {
  const [state, setState] = useState<CampaignState | null>(null)
  const [artifacts, setArtifacts] = useState<ArtifactView[]>([])
  const [runs, setRuns] = useState<RunView[]>([])
  const [loading, setLoading] = useState(false)
  /** Lỗi của thao tác (chạy, duyệt, lưu…): ở lại tới khi người dùng đóng. */
  const [error, setError] = useState('')
  /** Lỗi khi tải trạng thái: tự hết khi tải lại được. */
  const [loadError, setLoadError] = useState('')
  const currentId = useRef(campaignId)
  currentId.current = campaignId
  const currentTier = useRef(tier)
  currentTier.current = tier
  const seenExecErrorId = useRef<string | null>(null)

  const refresh = useCallback(async () => {
    const id = currentId.current
    if (!id) return
    try {
      const [s, a, r] = await Promise.all([getState(id, currentTier.current), listArtifacts(id), listRuns(id)])
      if (currentId.current !== id) return            // đã đổi chiến dịch trong lúc chờ
      setState(s)
      setArtifacts(a)
      setRuns(r.runs)
      if (r.last_exec?.state === 'error' && r.last_exec.error && r.last_exec.id !== seenExecErrorId.current) {
        seenExecErrorId.current = r.last_exec.id
        setError(`Lượt chạy gặp lỗi: ${r.last_exec.error}`)
      }
      setLoadError('')
    } catch (e) {
      if (currentId.current === id) setLoadError(errorMessage(e))
    }
  }, [])

  useEffect(() => {
    setState(null)
    setArtifacts([])
    setRuns([])
    setError('')
    setLoadError('')
    seenExecErrorId.current = null
    if (!campaignId) return
    setLoading(true)
    refresh().finally(() => setLoading(false))
  }, [campaignId, refresh])

  // Đổi tier (nháp/chốt) -> tải lại trạng thái theo vân tay của tier đó (không xóa màn hình đang hiện)
  useEffect(() => { if (currentId.current) void refresh() }, [tier, refresh])

  const running = isRunning(state)
  const failed = loadError !== ''
  useEffect(() => {
    if (!running && !failed) return
    const timer = setInterval(() => { void refresh() }, failed ? RETRY_MS : POLL_MS)
    return () => clearInterval(timer)
  }, [running, failed, refresh])

  return { state, artifacts, runs, loading, error, setError, loadError, refresh }
}
