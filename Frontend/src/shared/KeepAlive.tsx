import { useEffect, useRef, useState, type ReactNode } from 'react'

/**
 * Giữ nội dung sống (state, job đang chờ) khi người dùng chuyển sang chỗ khác: lần đầu `active` mới dựng, sau đó chỉ ẩn.
 * Ẩn thì dừng mọi video / âm thanh bên trong. Nội dung bên trong phải tự tắt phím tắt toàn trang khi bị ẩn
 * (vd. React Flow nghe Delete trên document).
 */
export function KeepAlive({ active, className, children }: { active: boolean; className?: string; children: ReactNode }) {
  const [opened, setOpened] = useState(active)
  const ref = useRef<HTMLDivElement>(null)
  if (active && !opened) setOpened(true)

  useEffect(() => {
    if (!active) ref.current?.querySelectorAll<HTMLMediaElement>('video, audio').forEach((m) => m.pause())
  }, [active])

  if (!active && !opened) return null
  return (
    <div ref={ref} className={className} style={active ? undefined : { display: 'none' }} inert={!active}>
      {children}
    </div>
  )
}
