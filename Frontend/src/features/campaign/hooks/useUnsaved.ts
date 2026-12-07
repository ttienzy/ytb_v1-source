import { createContext, useContext, useEffect } from 'react'

/** id -> tên hiển thị của những chỗ đang sửa dở trong chiến dịch. */
export type Unsaved = Record<string, string>
type Report = (id: string, label: string, dirty: boolean) => void

export const UnsavedContext = createContext<Report>(() => {})

/** Thẻ có form tự lưu tay gọi hàm này để trang biết còn chỗ chưa lưu (hỏi trước khi đổi chiến dịch, gắn nhãn "Chưa lưu"). */
export function useUnsaved(id: string, label: string, dirty: boolean) {
  const report = useContext(UnsavedContext)
  useEffect(() => {
    report(id, label, dirty)
    return () => report(id, label, false)
  }, [id, label, dirty, report])
}
