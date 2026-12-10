import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  ExternalLink,
  Info,
  Loader2,
  LogOut,
  Plus,
  RefreshCw,
  Search,
  Share2,
  Trash2,
  X,
} from 'lucide-react'
import { API_URL } from '../../../shared/constants'
import type { PippitAccount, PippitTask } from '../types'
import {
  findDuplicateChannelsAcrossAccounts,
  makeChannelSlotKey,
} from '../utils/pippitDuplicates'

type OAuthPlatform = 'facebook' | 'tiktok' | 'instagram'
type NoticeTone = 'ok' | 'err' | 'info'

function FacebookIcon({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
      <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z" />
    </svg>
  )
}

function TikTokIcon({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
      <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64 2.93 2.93 0 0 1 .88.13V9.4a6.84 6.84 0 0 0-1-.05A6.33 6.33 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1.04-.1z" />
    </svg>
  )
}

function InstagramIcon({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z" />
    </svg>
  )
}

function getPlatformLabel(platform: OAuthPlatform): string {
  if (platform === 'facebook') return 'Facebook Page'
  if (platform === 'tiktok') return 'TikTok'
  return 'Instagram'
}

export function PippitSection() {
  const [accounts, setAccounts] = useState<PippitAccount[]>([])
  const [loading, setLoading] = useState(false)
  const [notice, setNotice] = useState<{ tone: NoticeTone; text: string } | null>(null)
  const [connectingKey, setConnectingKey] = useState<string | null>(null)
  const [unbindingKey, setUnbindingKey] = useState<string | null>(null)
  const [clearingSession, setClearingSession] = useState(false)

  const hasDesktopOAuth = Boolean(window.desktop?.openPippitOAuth)

  // Search & Pagination
  const [searchQuery, setSearchQuery] = useState('')
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(5)

  // Add account form
  const [showAddForm, setShowAddForm] = useState(false)
  const [addEmail, setAddEmail] = useState('')
  const [addPassword, setAddPassword] = useState('')
  const [addProxy, setAddProxy] = useState('')

  // Task list modal
  const [viewTasksAcc, setViewTasksAcc] = useState<PippitAccount | null>(null)
  const [tasks, setTasks] = useState<PippitTask[]>([])
  const [tasksLoading, setTasksLoading] = useState(false)

  // Lỗi tải KHÁC danh sách rỗng: lỗi mà hiện "Chưa có tài khoản" sẽ làm người dùng tưởng mất tài khoản.
  const [accountsError, setAccountsError] = useState('')
  const loadPippitAccounts = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/pippit/accounts`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const data: PippitAccount[] = await res.json()
      setAccounts(data)
      setAccountsError('')
    } catch (err) {
      setAccountsError((err as Error)?.message || 'lỗi kết nối backend')
    }
  }, [])

  useEffect(() => {
    loadPippitAccounts()
  }, [loadPippitAccounts])

  async function handleAddAccount(e: React.FormEvent) {
    e.preventDefault()
    if (!addEmail.trim() || !addPassword.trim()) {
      setNotice({ tone: 'err', text: 'Vui lòng nhập đầy đủ Email và Mật khẩu.' })
      return
    }
    setLoading(true)
    setNotice(null)
    try {
      const res = await fetch(`${API_URL}/api/pippit/accounts/login-sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: addEmail.trim(),
          password: addPassword.trim(),
          proxy: addProxy.trim(),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Đăng nhập Pippit thất bại')
      await loadPippitAccounts()
      setShowAddForm(false)
      setAddEmail('')
      setAddPassword('')
      setAddProxy('')
      setNotice({ tone: 'ok', text: `Đã đăng nhập thành công cho ${data.email}!` })
    } catch (err: any) {
      setNotice({ tone: 'err', text: err.message || 'Lỗi đăng nhập tài khoản' })
    } finally {
      setLoading(false)
    }
  }

  async function syncAccountChannels(acc: PippitAccount) {
    const res = await fetch(`${API_URL}/api/pippit/accounts/${acc.id}/refresh-pages`, {
      method: 'POST',
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.detail || 'Quét kênh liên kết thất bại')
    await loadPippitAccounts()
    return data as PippitAccount
  }

  async function handleRefreshPages(acc: PippitAccount) {
    setLoading(true)
    setNotice({ tone: 'info', text: `Đang quét lại các kênh liên kết cho ${acc.email}...` })
    try {
      const data = await syncAccountChannels(acc)
      const fbCount = (data.facebook_pages || []).filter(p => p.page_id).length
      const ttCount = (data.tiktok_channels || []).filter(t => t.channel_id).length
      const igCount = (data.instagram_channels || []).filter(i => i.channel_id).length
      const total = fbCount + ttCount + igCount
      const maxSlots = data.media_limit || 3
      const parts = [
        `${fbCount} Facebook Page`,
        `${ttCount} TikTok`,
        ...(igCount > 0 ? [`${igCount} Instagram`] : []),
      ]
      setNotice({
        tone: 'ok',
        text: `Đã quét xong: ${parts.join(', ')} (${total}/${maxSlots} kênh) cho ${acc.email}.`,
      })
    } catch (err: any) {
      setNotice({ tone: 'err', text: err.message || 'Lỗi quét lại kênh liên kết' })
    } finally {
      setLoading(false)
    }
  }

  async function handleConnectChannel(acc: PippitAccount, platform: OAuthPlatform) {
    const openOAuth = window.desktop?.openPippitOAuth
    if (!openOAuth) {
      setNotice({
        tone: 'err',
        text: 'Tính năng kết nối trực tiếp cần chạy trong ứng dụng CreatorFlow Desktop (Electron).',
      })
      return
    }
    const key = `${acc.id}:${platform}`
    const label = getPlatformLabel(platform)
    setConnectingKey(key)
    setNotice({
      tone: 'info',
      text: `Đang mở cửa sổ kết nối ${label} cho ${acc.email}...`,
    })
    try {
      const result = await openOAuth({ accountId: acc.id, platform })
      if (result.ok) {
        try {
          const synced = await syncAccountChannels(acc)
          const fbCount = (synced.facebook_pages || []).filter(p => p.page_id).length
          const ttCount = (synced.tiktok_channels || []).filter(t => t.channel_id).length
          const igCount = (synced.instagram_channels || []).filter(i => i.channel_id).length
          const total = fbCount + ttCount + igCount
          const maxSlots = synced.media_limit || 3
          setNotice({
            tone: 'ok',
            text: `Đã kết nối ${label} và tự đồng bộ cho ${acc.email} (${total}/${maxSlots} kênh).`,
          })
        } catch {
          setNotice({
            tone: 'ok',
            text: `${result.message} Hãy bấm "Quét lại kênh" nếu kênh chưa hiển thị ngay.`,
          })
        }
        return
      }

      // Nếu người dùng đã tới bước chọn Page Meta rồi tự bấm đóng hoặc báo limit -> quét lại để UI khớp thực tế.
      if (result.reachedMetaSelect || result.status === 'bind_account_limit') {
        try {
          await syncAccountChannels(acc)
        } catch {
          // ignore secondary sync failure
        }
      }

      setNotice({
        tone: result.closedByUser ? 'info' : 'err',
        text: result.message || `Chưa hoàn tất kết nối ${label}.`,
      })
    } catch (err: any) {
      setNotice({
        tone: 'err',
        text: err?.message || `Không mở được cửa sổ kết nối ${label}.`,
      })
    } finally {
      setConnectingKey(null)
    }
  }

  async function handleUnbindChannel(
    acc: PippitAccount,
    platform: OAuthPlatform,
    channelId: string,
    displayName: string
  ) {
    const label = getPlatformLabel(platform)
    if (!confirm(`Gỡ liên kết ${label} "${displayName}" khỏi tài khoản ${acc.email}?`)) return
    const key = `${acc.id}:${platform}:${channelId}`
    setUnbindingKey(key)
    setNotice({ tone: 'info', text: `Đang gỡ liên kết "${displayName}" khỏi ${acc.email}...` })
    try {
      const res = await fetch(`${API_URL}/api/pippit/accounts/${acc.id}/unbind`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform, platform_user_id: channelId }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.detail || 'Gỡ liên kết kênh thất bại')
      await loadPippitAccounts()
      setNotice({
        tone: 'ok',
        text: `Đã gỡ liên kết ${label} "${displayName}" khỏi ${acc.email}.`,
      })
    } catch (err: any) {
      setNotice({ tone: 'err', text: err.message || 'Lỗi gỡ liên kết kênh' })
    } finally {
      setUnbindingKey(null)
    }
  }

  async function handleClearSocialSession() {
    const clearFn = window.desktop?.clearPippitOAuthSession
    if (!clearFn) return
    if (
      !confirm(
        'Xóa phiên đăng nhập Facebook / TikTok / Instagram đã lưu trong cửa sổ kết nối của app?\nLần bấm kết nối tiếp theo bạn sẽ đăng nhập nick mạng xã hội mới.'
      )
    ) {
      return
    }
    setClearingSession(true)
    try {
      await clearFn()
      setNotice({
        tone: 'ok',
        text: 'Đã xóa phiên đăng nhập mạng xã hội trong cửa sổ kết nối. Lần tới bạn có thể đăng nhập nick Facebook / TikTok khác.',
      })
    } catch (err: any) {
      setNotice({ tone: 'err', text: err?.message || 'Không thể xóa phiên mạng xã hội.' })
    } finally {
      setClearingSession(false)
    }
  }

  async function handleViewTasks(acc: PippitAccount) {
    setViewTasksAcc(acc)
    setTasksLoading(true)
    try {
      const res = await fetch(`${API_URL}/api/pippit/accounts/${acc.id}/tasks`)
      if (!res.ok) throw new Error()
      const data = await res.json()
      setTasks(Array.isArray(data) ? data : [])
    } catch {
      setTasks([])
    } finally {
      setTasksLoading(false)
    }
  }

  async function handleDeletePippit(acc: PippitAccount) {
    if (!confirm(`Bạn có chắc muốn xóa tài khoản Pippit ${acc.email}?`)) return
    try {
      const res = await fetch(`${API_URL}/api/pippit/accounts/${acc.id}`, {
        method: 'DELETE',
      })
      if (res.ok) {
        setAccounts(prev => prev.filter(a => a.id !== acc.id))
      }
    } catch {
      // ignore
    }
  }

  const duplicateReport = useMemo(
    () => findDuplicateChannelsAcrossAccounts(accounts),
    [accounts]
  )

  const filteredAccounts = useMemo(() => {
    if (!searchQuery.trim()) return accounts
    const q = searchQuery.trim().toLowerCase()
    return accounts.filter(acc => {
      const emailMatch = acc.email?.toLowerCase().includes(q)
      const wsMatch = acc.workspace_id?.toLowerCase().includes(q)
      const pageMatch = acc.facebook_pages?.some(
        p => p.page_name?.toLowerCase().includes(q) || p.page_id?.includes(q)
      )
      const ttMatch = acc.tiktok_channels?.some(
        t => t.nickname?.toLowerCase().includes(q) || t.channel_id?.includes(q)
      )
      const igMatch = acc.instagram_channels?.some(
        i =>
          i.nickname?.toLowerCase().includes(q) ||
          i.handle?.toLowerCase().includes(q) ||
          i.channel_id?.includes(q)
      )
      return Boolean(emailMatch || wsMatch || pageMatch || ttMatch || igMatch)
    })
  }, [accounts, searchQuery])

  const totalItems = filteredAccounts.length
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize))
  const safePage = Math.min(currentPage, totalPages)
  const startIndex = (safePage - 1) * pageSize
  const paginatedAccounts = filteredAccounts.slice(startIndex, startIndex + pageSize)

  return (
    <div className="mailtm-container">
      <div className="mailtm-card">
        <div className="mailtm-card-header">
          <div className="gemini-card-title-group">
            <div className="gemini-badge-icon">
              <Bot size={17} />
            </div>
            <div>
              <h3 className="gemini-title">Pippit AI (Quản lý tài khoản &amp; Real Facebook Pages)</h3>
              <p className="gemini-subtitle">
                Sử dụng Pure HTTP Reverse-Engineered REST API để đăng nhập, kéo Facebook Pages thật và lên lịch video.
              </p>
            </div>
          </div>
        </div>

        <div className="mailtm-card-body">
          <div
            className="mailtm-table-header"
            style={{ borderTop: 'none', margin: '0 0 12px', paddingTop: 0 }}
          >
            <div className="mailtm-table-title">
              <span>Danh sách tài khoản Pippit</span>
              <span className="mailtm-count-badge">{filteredAccounts.length}</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <div className="pip-search-wrap">
                <Search size={12} className="pip-search-icon" />
                <input
                  className="pip-search-input"
                  placeholder="Tìm email, Page..."
                  value={searchQuery}
                  onChange={e => {
                    setSearchQuery(e.target.value)
                    setCurrentPage(1)
                  }}
                />
              </div>
              {hasDesktopOAuth && (
                <button
                  type="button"
                  className="mailtm-btn-refresh"
                  onClick={handleClearSocialSession}
                  disabled={clearingSession || Boolean(connectingKey)}
                  title="Xóa phiên đăng nhập Facebook / TikTok / Instagram đã lưu trong cửa sổ kết nối để đổi sang nick khác"
                >
                  {clearingSession ? <Loader2 size={12} className="spin" /> : <LogOut size={12} />}{' '}
                  Đổi nick FB/TT
                </button>
              )}
              <button
                type="button"
                className="mailtm-btn-refresh"
                onClick={() => setShowAddForm(!showAddForm)}
              >
                <Plus size={12} /> {showAddForm ? 'Đóng form' : 'Thêm tài khoản'}
              </button>
              <button
                type="button"
                className="mailtm-btn-refresh"
                onClick={loadPippitAccounts}
              >
                <RefreshCw size={12} /> Làm mới
              </button>
            </div>
          </div>

          {showAddForm && (
            <form
              onSubmit={handleAddAccount}
              style={{
                background: '#f8fafc',
                padding: 14,
                borderRadius: 10,
                border: '1px solid #e2e8f0',
                marginBottom: 14,
              }}
            >
              <div className="mailtm-form-grid">
                <div className="mailtm-field">
                  <label className="mailtm-label">Email Pippit</label>
                  <input
                    className="mailtm-input"
                    value={addEmail}
                    onChange={e => setAddEmail(e.target.value)}
                    placeholder="vd: user@domain.com"
                    disabled={loading}
                  />
                </div>
                <div className="mailtm-field">
                  <label className="mailtm-label">Mật khẩu</label>
                  <input
                    className="mailtm-input"
                    type="password"
                    value={addPassword}
                    onChange={e => setAddPassword(e.target.value)}
                    placeholder="Mật khẩu..."
                    disabled={loading}
                  />
                </div>
                <div className="mailtm-field">
                  <label className="mailtm-label">
                    Proxy riêng <span>(tùy chọn: host:port)</span>
                  </label>
                  <input
                    className="mailtm-input"
                    value={addProxy}
                    onChange={e => setAddProxy(e.target.value)}
                    placeholder="user:pass@host:port"
                    disabled={loading}
                  />
                </div>
              </div>
              <div className="mailtm-actions">
                <button
                  type="submit"
                  className="mailtm-btn-primary"
                  disabled={loading}
                >
                  {loading ? (
                    <Loader2 size={14} className="spin" />
                  ) : (
                    <Bot size={14} />
                  )}{' '}
                  Đăng nhập Pure HTTP &amp; Kéo Pages
                </button>
              </div>
            </form>
          )}

          {duplicateReport.groups.length > 0 && (
            <div role="status" className="pip-dup-summary-banner">
              <AlertCircle size={14} style={{ flexShrink: 0 }} />
              <span>
                Phát hiện <strong>{duplicateReport.groups.length}</strong> kênh đang gắn trùng trên nhiều tài khoản Pippit (bấm tên kênh để lọc và gỡ bản thừa):
              </span>
              {duplicateReport.groups.map(group => (
                <button
                  key={group.key}
                  type="button"
                  className="pip-dup-chip"
                  onClick={() => {
                    setSearchQuery(group.channelName)
                    setCurrentPage(1)
                  }}
                  title={`Đang gắn ở: ${group.emails.join(', ')}`}
                >
                  {group.channelName} ({group.emails.length} acc)
                </button>
              ))}
            </div>
          )}

          {accountsError ? (
            <div
              role="alert"
              style={{
                padding: '16px',
                textAlign: 'center',
                background: '#fef2f2',
                borderRadius: 8,
                border: '1px solid #fecaca',
                color: '#b91c1c',
                fontSize: 12,
              }}
            >
              Không tải được danh sách tài khoản Pippit: {accountsError}{' '}
              <button type="button" onClick={() => loadPippitAccounts()} style={{ textDecoration: 'underline', fontWeight: 600 }}>
                Thử lại
              </button>
            </div>
          ) : accounts.length === 0 ? (
            <div
              style={{
                padding: '24px 16px',
                textAlign: 'center',
                background: '#f8fafc',
                borderRadius: 8,
                border: '1px dashed #e2e8f0',
                color: '#94a3b8',
                fontSize: 12,
              }}
            >
              Chưa có tài khoản Pippit nào. Hãy bấm{' '}
              <strong>“Đăng nhập &amp; Kéo Pages”</strong> trên bảng Mail.tm ở trên hoặc
              bấm <strong>“Thêm tài khoản”</strong> để bắt đầu!
            </div>
          ) : filteredAccounts.length === 0 ? (
            <div
              style={{
                padding: '24px 16px',
                textAlign: 'center',
                background: '#f8fafc',
                borderRadius: 8,
                border: '1px dashed #e2e8f0',
                color: '#94a3b8',
                fontSize: 12,
              }}
            >
              Không tìm thấy tài khoản nào khớp với từ khóa tìm kiếm "{searchQuery}".
            </div>
          ) : (
            <>
              <div className="pip-acc-grid">
                {paginatedAccounts.map(acc => {
                  const connectedFb = (acc.facebook_pages || []).filter(p => p.page_id)
                  const connectedTt = (acc.tiktok_channels || []).filter(t => t.channel_id)
                  const connectedIg = (acc.instagram_channels || []).filter(i => i.channel_id)
                  const maxSlots = acc.media_limit || 3
                  const totalConnected = connectedFb.length + connectedTt.length + connectedIg.length
                  const remainingSlots = Math.max(0, maxSlots - totalConnected)
                  const isAnyConnecting = Boolean(connectingKey)

                  return (
                    <div key={acc.id} className="pip-acc-card">
                      <div className="pip-acc-top">
                        <div className="pip-acc-meta">
                          <span className="pip-email-title">
                            <Bot size={15} style={{ color: '#4f46e5' }} /> {acc.email}
                          </span>
                          <span className="pip-status-pill">
                            <span className="pip-status-dot" /> {acc.status}
                          </span>
                          {acc.workspace_id && (
                            <span className="pip-badge-meta">
                              ws: {acc.workspace_id}
                            </span>
                          )}
                          {acc.proxy && (
                            <span className="pip-badge-meta">
                              proxy: {acc.proxy.split('@').pop()}
                            </span>
                          )}
                          <span
                            className={`pip-quota-badge ${
                              totalConnected >= maxSlots
                                ? 'max'
                                : totalConnected > 0
                                ? 'active'
                                : 'empty'
                            }`}
                            title={`Mỗi tài khoản Pippit hỗ trợ tối đa ${maxSlots} kênh liên kết tổng cộng (Facebook Pages, TikTok, Instagram)`}
                          >
                            <Share2 size={11} /> {totalConnected}/{maxSlots} Kênh
                            {totalConnected >= maxSlots ? ' (Tối đa)' : ''}
                          </span>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <button
                            type="button"
                            className="mailtm-btn-refresh"
                            onClick={() => handleRefreshPages(acc)}
                            disabled={loading || isAnyConnecting}
                            title="Quét lại các kênh Facebook Pages, TikTok &amp; Instagram từ Pippit"
                          >
                            <RefreshCw size={11} className={loading ? 'spin' : ''} />{' '}
                            Quét lại kênh
                          </button>
                          <button
                            type="button"
                            className="mailtm-btn-refresh"
                            onClick={() => handleViewTasks(acc)}
                            title="Xem lịch bài đăng của tài khoản này"
                          >
                            <Clock3 size={11} /> Lịch đăng ({totalConnected})
                          </button>
                          <button
                            type="button"
                            className="mailtm-btn-del"
                            onClick={() => handleDeletePippit(acc)}
                            title="Xóa tài khoản Pippit"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>

                      {/* Connected Channels: Facebook Pages, TikTok & Instagram */}
                      {totalConnected > 0 && (
                        <div className="pip-channels-wrap">
                          {/* Facebook Pages */}
                          {connectedFb.map((fb, idx) => {
                            const uKey = `${acc.id}:facebook:${fb.page_id}`
                            const isUnbinding = unbindingKey === uKey
                            const dupInfo = duplicateReport.bySlotKey.get(
                              makeChannelSlotKey(acc.id, 'facebook', fb.page_id)
                            )
                            const dupShort = dupInfo
                              ? dupInfo.otherEmails.map(e => e.split('@')[0]).join(', ')
                              : ''
                            return (
                              <div
                                key={`fb-${fb.page_id || idx}`}
                                className={`pip-channel-card${dupInfo ? ' is-duplicate' : ''}`}
                              >
                                <div className="pip-channel-avatar-wrap">
                                  {fb.avatar_url ? (
                                    <img
                                      src={fb.avatar_url}
                                      alt=""
                                      className="pip-channel-avatar"
                                    />
                                  ) : (
                                    <div className="pip-channel-avatar-placeholder fb">
                                      <FacebookIcon size={12} />
                                    </div>
                                  )}
                                  <span className="pip-platform-badge fb" title="Facebook Fanpage">
                                    <FacebookIcon size={7} />
                                  </span>
                                </div>
                                <div className="pip-channel-info">
                                  <span className="pip-channel-name" title={fb.page_name}>
                                    {fb.page_name}
                                  </span>
                                  <span className="pip-channel-sub">ID: {fb.page_id}</span>
                                  {dupInfo && (
                                    <span
                                      className="pip-channel-dup-sub"
                                      title={`Đang gắn trùng ở: ${dupInfo.otherEmails.join(', ')}`}
                                    >
                                      Trùng: {dupShort}
                                    </span>
                                  )}
                                </div>
                                {dupInfo ? (
                                  <span
                                    className="pip-channel-status dup"
                                    title={`Kênh này cũng đang gắn ở: ${dupInfo.otherEmails.join(', ')}`}
                                  >
                                    Trùng kênh
                                  </span>
                                ) : (
                                  <span
                                    className={`pip-channel-status ${
                                      fb.un_expired ? 'ready' : 'warn'
                                    }`}
                                    title={fb.un_expired ? 'Sẵn sàng đăng bài' : 'Cần cấp quyền'}
                                  >
                                    {fb.un_expired ? 'Sẵn sàng' : 'Cần cấp quyền'}
                                  </span>
                                )}
                                <button
                                  type="button"
                                  className="pip-channel-unbind"
                                  onClick={() =>
                                    handleUnbindChannel(acc, 'facebook', fb.page_id, fb.page_name)
                                  }
                                  disabled={isUnbinding || isAnyConnecting}
                                  title={`Gỡ liên kết Facebook Page "${fb.page_name}"`}
                                >
                                  {isUnbinding ? <Loader2 size={11} className="spin" /> : <X size={12} />}
                                </button>
                              </div>
                            )
                          })}

                          {/* TikTok Channels */}
                          {connectedTt.map((tt, idx) => {
                            const uKey = `${acc.id}:tiktok:${tt.channel_id}`
                            const isUnbinding = unbindingKey === uKey
                            const dupInfo = duplicateReport.bySlotKey.get(
                              makeChannelSlotKey(acc.id, 'tiktok', tt.channel_id)
                            )
                            const dupShort = dupInfo
                              ? dupInfo.otherEmails.map(e => e.split('@')[0]).join(', ')
                              : ''
                            return (
                              <div
                                key={`tt-${tt.channel_id || idx}`}
                                className={`pip-channel-card${dupInfo ? ' is-duplicate' : ''}`}
                              >
                                <div className="pip-channel-avatar-wrap">
                                  {tt.avatar_url ? (
                                    <img
                                      src={tt.avatar_url}
                                      alt=""
                                      className="pip-channel-avatar"
                                    />
                                  ) : (
                                    <div className="pip-channel-avatar-placeholder tt">
                                      <TikTokIcon size={12} />
                                    </div>
                                  )}
                                  <span className="pip-platform-badge tt" title="TikTok Channel">
                                    <TikTokIcon size={7} />
                                  </span>
                                </div>
                                <div className="pip-channel-info">
                                  <span className="pip-channel-name" title={tt.nickname}>
                                    {tt.nickname}{' '}
                                    {tt.handle && (
                                      <small className="pip-channel-handle">@{tt.handle}</small>
                                    )}
                                  </span>
                                  <span className="pip-channel-sub">ID: {tt.channel_id}</span>
                                  {dupInfo && (
                                    <span
                                      className="pip-channel-dup-sub"
                                      title={`Đang gắn trùng ở: ${dupInfo.otherEmails.join(', ')}`}
                                    >
                                      Trùng: {dupShort}
                                    </span>
                                  )}
                                </div>
                                {dupInfo ? (
                                  <span
                                    className="pip-channel-status dup"
                                    title={`Kênh này cũng đang gắn ở: ${dupInfo.otherEmails.join(', ')}`}
                                  >
                                    Trùng kênh
                                  </span>
                                ) : (
                                  <span
                                    className={`pip-channel-status ${
                                      tt.un_expired ? 'ready' : 'warn'
                                    }`}
                                    title={
                                      tt.un_expired ? 'Sẵn sàng đăng video' : 'Hết hạn ủy quyền'
                                    }
                                  >
                                    {tt.un_expired ? 'Sẵn sàng' : 'Hết hạn'}
                                  </span>
                                )}
                                <button
                                  type="button"
                                  className="pip-channel-unbind"
                                  onClick={() =>
                                    handleUnbindChannel(acc, 'tiktok', tt.channel_id, tt.nickname)
                                  }
                                  disabled={isUnbinding || isAnyConnecting}
                                  title={`Gỡ liên kết TikTok "${tt.nickname}"`}
                                >
                                  {isUnbinding ? <Loader2 size={11} className="spin" /> : <X size={12} />}
                                </button>
                              </div>
                            )
                          })}

                          {/* Instagram Channels */}
                          {connectedIg.map((ig, idx) => {
                            const uKey = `${acc.id}:instagram:${ig.channel_id}`
                            const isUnbinding = unbindingKey === uKey
                            const dupInfo = duplicateReport.bySlotKey.get(
                              makeChannelSlotKey(acc.id, 'instagram', ig.channel_id)
                            )
                            const dupShort = dupInfo
                              ? dupInfo.otherEmails.map(e => e.split('@')[0]).join(', ')
                              : ''
                            return (
                              <div
                                key={`ig-${ig.channel_id || idx}`}
                                className={`pip-channel-card${dupInfo ? ' is-duplicate' : ''}`}
                              >
                                <div className="pip-channel-avatar-wrap">
                                  {ig.avatar_url ? (
                                    <img
                                      src={ig.avatar_url}
                                      alt=""
                                      className="pip-channel-avatar"
                                    />
                                  ) : (
                                    <div className="pip-channel-avatar-placeholder ig">
                                      <InstagramIcon size={12} />
                                    </div>
                                  )}
                                  <span className="pip-platform-badge ig" title="Instagram Account">
                                    <InstagramIcon size={7} />
                                  </span>
                                </div>
                                <div className="pip-channel-info">
                                  <span className="pip-channel-name" title={ig.nickname}>
                                    {ig.nickname}{' '}
                                    {ig.handle && (
                                      <small className="pip-channel-handle">@{ig.handle}</small>
                                    )}
                                  </span>
                                  <span className="pip-channel-sub">ID: {ig.channel_id}</span>
                                  {dupInfo && (
                                    <span
                                      className="pip-channel-dup-sub"
                                      title={`Đang gắn trùng ở: ${dupInfo.otherEmails.join(', ')}`}
                                    >
                                      Trùng: {dupShort}
                                    </span>
                                  )}
                                </div>
                                {dupInfo ? (
                                  <span
                                    className="pip-channel-status dup"
                                    title={`Kênh này cũng đang gắn ở: ${dupInfo.otherEmails.join(', ')}`}
                                  >
                                    Trùng kênh
                                  </span>
                                ) : (
                                  <span
                                    className={`pip-channel-status ${
                                      ig.un_expired ? 'ready' : 'warn'
                                    }`}
                                    title={
                                      ig.un_expired ? 'Đã liên kết trên Pippit' : 'Hết hạn ủy quyền'
                                    }
                                  >
                                    {ig.un_expired ? 'Đã nối' : 'Hết hạn'}
                                  </span>
                                )}
                                <button
                                  type="button"
                                  className="pip-channel-unbind"
                                  onClick={() =>
                                    handleUnbindChannel(acc, 'instagram', ig.channel_id, ig.nickname)
                                  }
                                  disabled={isUnbinding || isAnyConnecting}
                                  title={`Gỡ liên kết Instagram "${ig.nickname}"`}
                                >
                                  {isUnbinding ? <Loader2 size={11} className="spin" /> : <X size={12} />}
                                </button>
                              </div>
                            )
                          })}
                        </div>
                      )}

                      {/* Direct In-App Connect Bar whenever slots remain */}
                      {remainingSlots > 0 && (
                        <div className="pip-connect-bar">
                          <div className="pip-connect-actions">
                            <button
                              type="button"
                              className="pip-connect-btn fb"
                              onClick={() => handleConnectChannel(acc, 'facebook')}
                              disabled={isAnyConnecting || loading}
                              title="Mở cửa sổ kết nối Facebook Page trực tiếp vào tài khoản Pippit này"
                            >
                              {connectingKey === `${acc.id}:facebook` ? (
                                <Loader2 size={11} className="spin" />
                              ) : (
                                <FacebookIcon size={11} />
                              )}{' '}
                              + Facebook Page
                            </button>
                            <button
                              type="button"
                              className="pip-connect-btn tt"
                              onClick={() => handleConnectChannel(acc, 'tiktok')}
                              disabled={isAnyConnecting || loading}
                              title="Mở cửa sổ kết nối TikTok trực tiếp vào tài khoản Pippit này"
                            >
                              {connectingKey === `${acc.id}:tiktok` ? (
                                <Loader2 size={11} className="spin" />
                              ) : (
                                <TikTokIcon size={11} />
                              )}{' '}
                              + TikTok
                            </button>
                            <button
                              type="button"
                              className="pip-connect-btn ig"
                              onClick={() => handleConnectChannel(acc, 'instagram')}
                              disabled={isAnyConnecting || loading}
                              title="Mở cửa sổ kết nối Instagram (Business/Creator qua Meta) trực tiếp vào tài khoản Pippit này"
                            >
                              {connectingKey === `${acc.id}:instagram` ? (
                                <Loader2 size={11} className="spin" />
                              ) : (
                                <InstagramIcon size={11} />
                              )}{' '}
                              + Instagram
                            </button>
                          </div>
                          <span className="pip-slots-remaining">
                            Còn trống {remainingSlots}/{maxSlots} slot
                          </span>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>

              {/* Pagination Controls */}
              {totalItems > 0 && (
                <div className="pip-pagination-bar">
                  <div className="pip-pagination-info">
                    Hiển thị <strong>{startIndex + 1}</strong> -{' '}
                    <strong>{Math.min(startIndex + pageSize, totalItems)}</strong>{' '}
                    trên <strong>{totalItems}</strong> tài khoản
                  </div>
                  <div className="pip-pagination-controls">
                    <button
                      type="button"
                      className="pip-page-btn"
                      onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                      disabled={safePage <= 1}
                      title="Trang trước"
                    >
                      <ChevronLeft size={14} />
                    </button>
                    {Array.from({ length: totalPages }, (_, i) => i + 1)
                      .filter(
                        p =>
                          p === 1 ||
                          p === totalPages ||
                          Math.abs(p - safePage) <= 1
                      )
                      .map((p, idx, arr) => {
                        const prev = arr[idx - 1]
                        const showEllipsis = prev && p - prev > 1
                        return (
                          <span
                            key={p}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                            }}
                          >
                            {showEllipsis && (
                              <span
                                style={{
                                  padding: '0 4px',
                                  color: '#94a3b8',
                                }}
                              >
                                …
                              </span>
                            )}
                            <button
                              type="button"
                              className={`pip-page-btn ${
                                p === safePage ? 'active' : ''
                              }`}
                              onClick={() => setCurrentPage(p)}
                            >
                              {p}
                            </button>
                          </span>
                        )
                      })}
                    <button
                      type="button"
                      className="pip-page-btn"
                      onClick={() =>
                        setCurrentPage(p => Math.min(totalPages, p + 1))
                      }
                      disabled={safePage >= totalPages}
                      title="Trang sau"
                    >
                      <ChevronRight size={14} />
                    </button>
                    <select
                      className="pip-page-select"
                      value={pageSize}
                      onChange={e => {
                        setPageSize(Number(e.target.value))
                        setCurrentPage(1)
                      }}
                      title="Số tài khoản trên mỗi trang"
                    >
                      <option value={5}>5 / trang</option>
                      <option value={10}>10 / trang</option>
                      <option value={20}>20 / trang</option>
                      <option value={50}>50 / trang</option>
                    </select>
                  </div>
                </div>
              )}
            </>
          )}

          {notice && (
            <div
              role={notice.tone === 'err' ? 'alert' : 'status'}
              className={`pip-status-banner ${notice.tone}`}
            >
              {notice.tone === 'ok' ? (
                <CheckCircle2 size={14} />
              ) : notice.tone === 'err' ? (
                <AlertCircle size={14} />
              ) : (
                <Info size={14} />
              )}
              <span>{notice.text}</span>
            </div>
          )}
        </div>
      </div>

      {/* View Tasks Modal */}
      {viewTasksAcc && (
        <div
          className="mtm-modal-backdrop"
          onClick={() => setViewTasksAcc(null)}
        >
          <div
            className="mtm-modal-card"
            style={{ maxWidth: 640 }}
            onClick={e => e.stopPropagation()}
          >
            <div className="mtm-modal-hdr">
              <div>
                <h3>Lịch bài đăng Pippit (Facebook)</h3>
                <span style={{ fontSize: 11, color: '#64748b' }}>
                  Tài khoản: {viewTasksAcc.email}
                </span>
              </div>
              <button
                type="button"
                className="icon-button"
                onClick={() => setViewTasksAcc(null)}
              >
                <X size={18} />
              </button>
            </div>

            <div className="mtm-modal-body" style={{ padding: 18 }}>
              {tasksLoading ? (
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    padding: 30,
                    color: '#64748b',
                  }}
                >
                  <Loader2 size={20} className="spin" /> Đang tải danh sách bài
                  đăng...
                </div>
              ) : tasks.length === 0 ? (
                <div
                  style={{
                    padding: 30,
                    textAlign: 'center',
                    color: '#94a3b8',
                    fontSize: 13,
                  }}
                >
                  Chưa có bài đăng nào được lên lịch qua tài khoản này.
                </div>
              ) : (
                <div
                  style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
                >
                  {tasks.map((t, i) => (
                    <div
                      key={t.task_id || i}
                      style={{
                        padding: 12,
                        background: '#f8fafc',
                        borderRadius: 10,
                        border: '1px solid #e2e8f0',
                        fontSize: 12.5,
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          marginBottom: 6,
                        }}
                      >
                        <strong>
                          {t.page_name || `Page ID: ${t.page_id}`}
                        </strong>
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 700,
                            color: t.published ? '#16a34a' : '#4f46e5',
                          }}
                        >
                          {t.published ? 'ĐÃ ĐĂNG' : 'ĐANG HẸN GIỜ'}
                        </span>
                      </div>
                      <div style={{ color: '#475569', marginBottom: 4 }}>
                        {t.description || t.title || '(Không có nội dung)'}
                      </div>
                      {t.post_url && (
                        <a
                          href={t.post_url}
                          target="_blank"
                          rel="noreferrer"
                          style={{
                            color: '#2563eb',
                            fontSize: 11.5,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                          }}
                        >
                          <ExternalLink size={12} /> Xem bài đăng Facebook
                        </a>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
