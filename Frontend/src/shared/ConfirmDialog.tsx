/**
 * Hộp xác nhận trong app cho thao tác xóa / tốn credit / không hoàn tác được.
 *   const [confirm, confirmDialog] = useConfirm()
 *   if (await confirm({ title: 'Làm lại từ đầu?', message: '…', confirmLabel: 'Xóa hết', danger: true })) …
 *   return <>{confirmDialog} …</>
 */
import { useCallback, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import './confirmDialog.css'

export interface ConfirmOptions {
  title: string
  message: ReactNode
  confirmLabel: string
  danger?: boolean
}

interface Pending extends ConfirmOptions {
  resolve: (ok: boolean) => void
}

export type Confirm = (opts: ConfirmOptions) => Promise<boolean>

export function useConfirm(): [Confirm, ReactNode] {
  const [pending, setPending] = useState<Pending | null>(null)
  const confirm = useCallback(
    (opts: ConfirmOptions) =>
      new Promise<boolean>((resolve) =>
        setPending((prev) => {
          prev?.resolve(false) // hộp cũ còn mở: coi như hủy
          return { ...opts, resolve }
        }),
      ),
    [],
  )
  if (!pending) return [confirm, null]
  const close = (ok: boolean) => {
    pending.resolve(ok)
    setPending(null)
  }
  return [
    confirm,
    createPortal(
      <div
        className="cfd-backdrop"
        onMouseDown={(e) => e.target === e.currentTarget && close(false)}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return
          e.stopPropagation()
          close(false)
        }}
      >
        <div className="cfd" role="alertdialog" aria-modal="true" aria-label={pending.title}>
          <h3>{pending.title}</h3>
          <p>{pending.message}</p>
          <div className="cfd-actions">
            {/* Nút an toàn được chọn sẵn: lỡ bấm Enter không mất gì. */}
            <button type="button" autoFocus onClick={() => close(false)}>
              Hủy
            </button>
            <button type="button" className={pending.danger ? 'is-danger' : 'is-primary'} onClick={() => close(true)}>
              {pending.confirmLabel}
            </button>
          </div>
        </div>
      </div>,
      document.body,
      'confirm',
    ),
  ]
}
