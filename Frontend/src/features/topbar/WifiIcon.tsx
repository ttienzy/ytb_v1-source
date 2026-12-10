/** Ba cột sóng tín hiệu bo tròn: số cột đậm theo chất lượng mạng (0–3); `off` thêm gạch chéo. */
const BARS = [
  { x: 2, y: 10.5, height: 3.5 },
  { x: 6.8, y: 6.8, height: 7.2 },
  { x: 11.6, y: 2.8, height: 11.2 },
]

export function WifiIcon({ bars, off = false, size = 16 }: { bars: number; off?: boolean; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true">
      {BARS.map((b, i) => (
        <rect
          key={b.x}
          x={b.x}
          y={b.y}
          width={2.4}
          height={b.height}
          rx={1}
          fill="currentColor"
          opacity={i < bars ? 1 : 0.22}
        />
      ))}
      {off && <path d="M2.5 13.5 13.5 2.5" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" />}
    </svg>
  )
}
