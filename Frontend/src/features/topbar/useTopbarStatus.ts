import { useCallback, useEffect, useRef, useState } from 'react'
import { API_URL } from '../../shared/constants'
import type { VeoBridgeStatus, VeoJobOut } from '../veo-studio/types'
import { museRuns } from '../workflow/services/museRunRegistry'
import { asList, flowState, networkView, pushSample, runningTasks, type Sample } from './topbarLogic'

const STATUS_MS = 10000
const NETWORK_MS = 15000

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, { signal: AbortSignal.timeout(8000) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

/** Chạy ngay rồi lặp lại; cửa sổ bị thu nhỏ / che thì nghỉ, hiện lại thì chạy ngay. */
function useWhileVisible(fn: () => void, ms: number) {
  useEffect(() => {
    const tick = () => !document.hidden && fn()
    tick()
    const t = window.setInterval(tick, ms)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(t)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [fn, ms])
}

export function useTopbarStatus() {
  const [veo, setVeo] = useState<VeoBridgeStatus | null>(null)
  const [veoFailed, setVeoFailed] = useState(false)
  const [backendMs, setBackendMs] = useState<number | null>(null)
  const [jobs, setJobs] = useState<VeoJobOut[]>([])
  const [museJobs, setMuseJobs] = useState<{ project_id: string; elapsed_seconds?: number }[]>([])
  const [museCanvas, setMuseCanvas] = useState(0)

  const loadStatus = useCallback(() => {
    const started = performance.now()
    getJson('/api/ping').then(
      () => setBackendMs(Math.max(1, Math.round(performance.now() - started))),
      () => setBackendMs(null),
    )
    getJson<VeoBridgeStatus>('/api/veo/status').then(
      (s) => {
        setVeo(s)
        setVeoFailed(false)
      },
      () => setVeoFailed(true),
    )
    // Không hỏi được thì giữ số cũ: job vẫn chạy phía máy chủ, đừng báo nhầm là đã hết.
    getJson('/api/veo/jobs/active').then((d) => setJobs(asList<VeoJobOut>(d)), () => {})
    getJson<{ jobs?: unknown }>('/api/muse-studio/active').then((d) => setMuseJobs(asList(d?.jobs)), () => {})
    setMuseCanvas(museRuns.runningKeys().length)
  }, [])
  useWhileVisible(loadStatus, STATUS_MS)

  // ---- mạng (Electron đo; mở bằng trình duyệt thường hoặc app chưa khởi động lại sau khi cập nhật thì không có)
  const probeNetwork = window.desktop?.probeNetwork
  const [supported, setSupported] = useState(Boolean(probeNetwork))
  const [samples, setSamples] = useState<Sample[]>([])
  const [internetOk, setInternetOk] = useState(true)
  const [online, setOnline] = useState(navigator.onLine)
  const measuring = useRef(false)

  const measure = useCallback(async () => {
    if (!probeNetwork || measuring.current) return
    measuring.current = true
    try {
      const { flow = null } = await probeNetwork(['flow'])
      if (flow === null) setInternetOk(typeof (await probeNetwork(['internet'])).internet === 'number')
      setSamples((h) => pushSample(h, flow))
    } catch {
      setSupported(false)
    } finally {
      measuring.current = false
    }
  }, [probeNetwork])
  useWhileVisible(measure, NETWORK_MS)

  useEffect(() => {
    const sync = () => {
      setOnline(navigator.onLine)
      setSamples([])
      void measure()
    }
    window.addEventListener('online', sync)
    window.addEventListener('offline', sync)
    return () => {
      window.removeEventListener('online', sync)
      window.removeEventListener('offline', sync)
    }
  }, [measure])

  return {
    flow: flowState(veo, veoFailed),
    accounts: asList<VeoBridgeStatus['accounts'][number]>(veo?.accounts),
    backendMs,
    tasks: runningTasks(jobs, museJobs, museCanvas, Date.now()),
    flowBusy: jobs.length > 0,
    network: supported ? networkView(samples, online, internetOk) : null,
    reload: loadStatus,
  }
}
