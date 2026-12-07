/** Ba vạch sóng: số vạch đậm theo chất lượng mạng; `off` thêm gạch chéo. */
const ARCS = ['M8.5 17.2a5 5 0 0 1 7 0', 'M5 13.4a10 10 0 0 1 14 0', 'M1.8 9.4a15 15 0 0 1 20.4 0']

export function WifiIcon({ bars, off = false, size = 18 }: { bars: number; off?: boolean; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" aria-hidden="true">
      {ARCS.map((d, i) => (
        <path key={d} d={d} opacity={i < bars ? 1 : 0.25} />
      ))}
      {off && <path d="M4 20 20 4" />}
    </svg>
  )
}
