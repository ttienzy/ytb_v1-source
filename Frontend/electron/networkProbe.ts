/** Đo độ trễ mạng bằng thời gian bắt tay TCP (không gửi dữ liệu gì, không cần quyền ICMP). */
import { lookup } from 'node:dns/promises'
import { connect } from 'node:net'

export const PROBE_HOSTS = {
  flow: 'labs.google',
  muse: 'hatch.metaaivm.com',
  /** Để phân biệt "mất mạng" với "chỉ không tới được Flow". */
  internet: 'www.google.com',
} as const
export type ProbeTarget = keyof typeof PROBE_HOSTS

export function isProbeTarget(value: unknown): value is ProbeTarget {
  return typeof value === 'string' && Object.keys(PROBE_HOSTS).includes(value)
}

/** ms của một lần bắt tay TCP (đã trừ thời gian tra DNS); null = không tới được. */
export async function tcpLatency(host: string, port = 443, timeoutMs = 4000): Promise<number | null> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs)
  })
  try {
    return await Promise.race([measure(host, port, timeoutMs), timeout])
  } catch {
    return null
  } finally {
    clearTimeout(timer)
  }
}

async function measure(host: string, port: number, timeoutMs: number): Promise<number | null> {
  const addresses = await lookup(host, { all: true })
  const address = (addresses.find((a) => a.family === 4) ?? addresses[0]).address
  return new Promise((resolve) => {
    const started = performance.now()
    const socket = connect({ host: address, port })
    const done = (ms: number | null) => {
      socket.destroy()
      resolve(ms)
    }
    socket.setTimeout(timeoutMs, () => done(null))
    socket.once('connect', () => done(Math.max(1, Math.round(performance.now() - started))))
    socket.once('error', () => done(null))
  })
}

export async function probe(targets: unknown): Promise<Partial<Record<ProbeTarget, number | null>>> {
  const list = Array.isArray(targets) ? targets.filter(isProbeTarget) : []
  return Object.fromEntries(await Promise.all(list.map(async (t) => [t, await tcpLatency(PROBE_HOSTS[t])] as const)))
}
