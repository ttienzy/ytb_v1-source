import { Component, type ErrorInfo, type ReactNode } from 'react'
import './pageBoundary.css'

/** Lỗi tải module (trình duyệt đã ghi nhớ là hỏng): thử vẽ lại vô ích, phải tải lại cửa sổ. */
const isLoadError = (e: Error) => /dynamically imported module|does not provide an export|Importing a module script failed|Element type is invalid/i.test(e.message)

interface Props {
  /** Tên hiện cho người dùng, vd. tên trang. */
  name: string
  /** toast = thông báo nhỏ ở góc, cho hộp thoại / ngăn kéo. */
  variant?: 'page' | 'toast'
  /** Thay cho thông báo lỗi (vd. thanh đầu rút gọn). */
  fallback?: ReactNode
  children: ReactNode
}

/** Chặn lỗi trong MỘT phần giao diện: phần đó báo lỗi, thanh bên và các trang khác vẫn dùng được (không có lớp này thì trắng cả app). */
export class PageBoundary extends Component<Props, { error: Error | null }> {
  state: { error: Error | null } = { error: null }

  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : new Error(String(error)) }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(`[${this.props.name}] gặp lỗi nên tạm ẩn`, error, info.componentStack)
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    if (this.props.fallback !== undefined) return this.props.fallback
    const reset = () => this.setState({ error: null })
    const toast = this.props.variant === 'toast'
    return (
      <section className={`pgb ${toast ? 'is-toast' : ''}`} role="alert" data-testid="page-crash">
        <h2>{this.props.name} gặp lỗi</h2>
        <p>Các trang khác vẫn dùng được. Tải lại app thì phần đang làm mà chưa lưu sẽ mất.</p>
        <div className="pgb-actions">
          <button type="button" className="is-primary" onClick={() => window.location.reload()}>Tải lại app</button>
          {(toast || !isLoadError(error)) && <button type="button" onClick={reset}>{toast ? 'Đóng' : 'Thử lại'}</button>}
        </div>
        <details>
          <summary>Chi tiết lỗi</summary>
          <pre>{error.message}</pre>
        </details>
      </section>
    )
  }
}
