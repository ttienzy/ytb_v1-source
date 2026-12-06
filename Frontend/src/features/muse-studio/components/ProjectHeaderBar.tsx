import { useCallback, useEffect, useState } from 'react'
import { ExternalLink, FolderOpen, Loader2, MessageSquarePlus, Pencil, Plus, RefreshCw, Settings, Sparkles, Trash2 } from 'lucide-react'
import { HelpHint } from '../../help/components/HelpHint'
import * as museApi from '../services/museApi'
import type { MuseStatus } from '../types'
import { accountChatTag, otherRunningProjects } from '../services/studioLogic'
import type { MuseAccountLite, MuseStudioProject, ProjectSummary } from '../studioTypes'

interface Props {
  projects: ProjectSummary[]
  project: MuseStudioProject | null
  accounts: MuseAccountLite[]
  /** Chưa tải xong danh sách dự án / dự án đang mở — không được báo "Chưa có dự án" / "Chưa chọn tài khoản". */
  loading: boolean
  busy: boolean
  onOpenProject: (id: string) => void
  onCreateProject: () => void
  onRenameProject: () => void
  onDeleteProject: () => void
  onChangeAccount: (accountId: string) => void
  onResetSession: () => void
  onOpenSettings: () => void
}

function accountState(acc: MuseAccountLite | undefined, running: boolean): string {
  if (!acc) return 'Không còn tài khoản'
  if (acc.status === 'error') return 'Hết phiên'
  if (running) return 'Đang chạy'
  return acc.status === 'active' ? 'Sẵn sàng' : 'Hết hạn mức'
}

export function ProjectHeaderBar({
  projects, project, accounts, loading, busy, onOpenProject, onCreateProject, onRenameProject, onDeleteProject,
  onChangeAccount, onResetSession, onOpenSettings,
}: Props) {
  const [status, setStatus] = useState<MuseStatus | null>(null)
  const [checking, setChecking] = useState(false)
  const [launching, setLaunching] = useState(false)
  const accountId = project?.muse_binding.account_id || ''
  const hasChat = Boolean(project?.muse_binding.session_id)
  const account = accounts.find((a) => a.id === accountId)
  const running = otherRunningProjects(projects, project?.id)

  const checkStatus = useCallback(async () => {
    if (!accountId) {
      setStatus(null)
      return
    }
    setChecking(true)
    try {
      setStatus(await museApi.getMuseStatus(accountId))
    } catch {
      setStatus(null)
    } finally {
      setChecking(false)
    }
  }, [accountId])

  useEffect(() => {
    checkStatus()
  }, [checkStatus])

  async function openBrowser() {
    setLaunching(true)
    try {
      await museApi.openMuseBrowser(accountId || undefined)
      setTimeout(checkStatus, 3000)
    } catch (err) {
      alert((err as Error)?.message || 'Không thể mở trình duyệt Muse')
    } finally {
      setLaunching(false)
    }
  }

  async function openFolder() {
    try {
      await museApi.openMuseFolder()
    } catch (err) {
      alert((err as Error)?.message || 'Không thể mở thư mục trên máy')
    }
  }

  const connected = Boolean(status?.is_connected)

  return (
    <header className="ms-card ms-header">
      <div className="ms-header-left">
        <div className="ms-logo"><Sparkles size={18} /></div>
        <div>
          <h1 className="ms-title">Muse Studio</h1>
          <div className="ms-hint">GPT lên kịch bản · Muse dựng từng đoạn · mỗi tài khoản một Side Chat của dự án</div>
        </div>
        <div className="ms-project-picker">
          <select
            className="ms-select"
            aria-label="Dự án"
            value={project?.id || ''}
            onChange={(e) => e.target.value && onOpenProject(e.target.value)}
          >
            {projects.length === 0 && <option value="">{loading ? 'Đang tải…' : 'Chưa có dự án'}</option>}
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title} — {p.account_label || 'chưa gắn tài khoản'}{(p.session_count ?? 0) > 1 ? ` · ${p.session_count} chat` : ''}{p.busy ? ' (đang chạy)' : ''}
              </option>
            ))}
          </select>
          <button type="button" className="ms-btn primary small" onClick={onCreateProject}><Plus size={12} /> Dự án mới</button>
          {project && (
            <>
              <button type="button" className="ms-btn ghost small" onClick={onRenameProject} title="Đổi tên dự án"><Pencil size={12} /></button>
              <button type="button" className="ms-btn ghost small danger" onClick={onDeleteProject} disabled={busy} title="Xóa dự án"><Trash2 size={12} /></button>
            </>
          )}
        </div>
        {running.length > 0 && (
          <div className="ms-running" aria-label="Dự án khác đang chạy">
            <span className="ms-hint">Đang chạy:</span>
            {running.map((p) => (
              <button key={p.id} type="button" className="ms-chip run" onClick={() => onOpenProject(p.id)}
                title={`Mở dự án “${p.title}” (${p.account_label || 'chưa gắn tài khoản'})`}>
                <Loader2 size={10} className="animate-spin" /> {p.title}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="ms-header-right">
        {project && (
          <span className={`ms-account${hasChat ? ' locked' : ''}`}
            title={hasChat ? `Side Chat đang dùng: ${project.muse_binding.session_title || project.muse_binding.session_id}` : 'Lượt gửi tiếp theo mở Side Chat mới trên tài khoản này'}>
            Tài khoản Muse:
            <select
              className="ms-select"
              aria-label="Tài khoản Muse của dự án"
              value={accountId}
              onChange={(e) => onChangeAccount(e.target.value)}
              disabled={busy}
            >
              {!accountId && <option value="">— Chọn tài khoản —</option>}
              {accountId && !account && <option value={accountId}>{project.muse_binding.account_label || accountId} — đã bị xóa</option>}
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}{a.status === 'active' ? '' : a.status === 'error' ? ' — hết phiên' : ' — hết hạn mức'}{accountChatTag(project, a.id)}
                </option>
              ))}
            </select>
            {accountId && <span className="ms-hint">{accountState(account, busy)}</span>}
            {hasChat && (
              <button type="button" className="ms-btn ghost small" onClick={onResetSession} disabled={busy}
                title="Bỏ Side Chat của dự án trên tài khoản này; lượt sau mở chat mới (chat trên tài khoản khác vẫn giữ)">
                <MessageSquarePlus size={11} /> Chat mới
              </button>
            )}
          </span>
        )}
        <span
          className={`ms-status${connected ? ' on' : ''}`}
          role="button"
          tabIndex={0}
          onClick={checkStatus}
          onKeyDown={(e) => e.key === 'Enter' && checkStatus()}
          title={status?.message || 'Bấm để kiểm tra lại kết nối của tài khoản đang gắn'}
        >
          <span className="ms-dot" />
          {checking ? 'Đang kiểm tra...' : !accountId ? (loading ? 'Đang tải…' : 'Chưa chọn tài khoản') : connected ? 'Sẵn sàng' : 'Chưa kết nối'}
          <RefreshCw size={11} className={checking ? 'animate-spin' : ''} />
          <HelpHint hint="muse.connect" />
        </span>
        <button type="button" className="ms-btn" onClick={openBrowser} disabled={launching || !accountId}>
          {launching ? <Loader2 size={12} className="animate-spin" /> : <ExternalLink size={12} />} Mở Muse Chrome
        </button>
        <button type="button" className="ms-btn" onClick={openFolder}><FolderOpen size={12} /> Thư mục video</button>
        <button type="button" className="ms-btn ghost" onClick={onOpenSettings} title="Mở cấu hình Muse trong Cài đặt">
          <Settings size={12} /> Cài đặt
        </button>
      </div>
    </header>
  )
}
