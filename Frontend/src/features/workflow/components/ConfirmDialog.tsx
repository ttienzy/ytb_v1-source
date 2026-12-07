/**
 * Hộp xác nhận trong app cho thao tác xóa / không hoàn tác được.
 *   const [confirm, confirmDialog] = useConfirm()
 *   if (await confirm({ title: 'Làm lại từ đầu?', message: '…', confirmLabel: 'Xóa hết' })) …
 *   return <>{confirmDialog} …</>
 */
import { useCallback, useState, type ReactNode } from 'react'
import './museCanvas.css' // .mc-dialog

export interface ConfirmOptions {
  title: string
  message: ReactNode
  confirmLabel: string
}

interface Pending extends ConfirmOptions {
  resolve: (ok: boolean) => void
}

export function useConfirm(): [(opts: ConfirmOptions) => Promise<boolean>, ReactNode] {
  const [pending, setPending] = useState<Pending | null>(null)
  const confirm = useCallback((opts: ConfirmOptions) => new Promise<boolean>((resolve) => setPending({ ...opts, resolve })), [])
  if (!pending) return [confirm, null]
  const close = (ok: boolean) => {
    pending.resolve(ok)
    setPending(null)
  }
  return [
    confirm,
    <div
      key="confirm"
      className="mc-dialog-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && close(false)}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.stopPropagation()
        close(false)
      }}
    >
      <div className="mc-dialog" role="alertdialog" aria-modal="true" aria-label={pending.title}>
        <h3>{pending.title}</h3>
        <p className="mc-dialog-msg">{pending.message}</p>
        <div className="mc-dialog-actions">
          {/* Nút an toàn được chọn sẵn: lỡ bấm Enter không mất gì. */}
          <button type="button" className="mc-mini-btn" autoFocus onClick={() => close(false)}>
            Hủy
          </button>
          <button type="button" className="mc-mini-btn wfh-danger" onClick={() => close(true)}>
            {pending.confirmLabel}
          </button>
        </div>
      </div>
    </div>,
  ]
}
