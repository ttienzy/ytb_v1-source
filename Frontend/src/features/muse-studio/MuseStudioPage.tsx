/**
 * Muse Studio — một không gian "Dự án GPT + Muse":
 * cột trái GPT lên kịch bản từng Đoạn, cột phải làm việc với Muse trong Side Chat của dự án trên tài khoản đang dùng
 * (đổi tài khoản được: mỗi tài khoản một Side Chat riêng của dự án). Backend: /api/muse-studio/* (Backend/app/muse_studio).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, Loader2, Plus, X } from 'lucide-react'
import { useTextPrompt } from '../workflow/components/TextPromptDialog'
import { MuseDirectorPanel } from './components/MuseDirectorPanel'
import { ProjectHeaderBar } from './components/ProjectHeaderBar'
import { ScriptPlannerPanel } from './components/ScriptPlannerPanel'
import * as api from './services/studioApi'
import {
  accountsNotice,
  buildQuoteSummary,
  hasPendingTurn,
  loadedAccounts,
  pageView,
  pickDefaultPreview,
  segmentOfOutput,
  segmentSendBlocker,
  switchAccountConfirm,
  type AccountsLoad,
  type PreviewChoice,
} from './services/studioLogic'
import type {
  MuseStudioProject,
  ProjectList,
  ProjectPatch,
  ReferenceMedia,
  StudioSegment,
  TurnOutput,
} from './studioTypes'
import './museStudio.css'

interface Props {
  setActivePage: (page: string) => void
}

const POLL_MS = 1000
const LIST_POLL_MS = 4000

function previewExists(p: MuseStudioProject, c: PreviewChoice | null): boolean {
  if (!c) return false
  if (c.kind === 'merged') return p.merged_videos.some((m) => m.id === c.id)
  return p.segments.some((s) => s.id === c.segmentId && s.versions.some((v) => v.id === c.versionId))
}

function mediaSignature(p: MuseStudioProject): string {
  return `${p.id}:${p.merged_videos.length}:${p.segments.map((s) => s.versions.length).join(',')}`
}

export function MuseStudioPage({ setActivePage }: Props) {
  const [accountsLoad, setAccountsLoad] = useState<AccountsLoad>({ state: 'loading' })
  const accounts = loadedAccounts(accountsLoad)
  const [list, setList] = useState<ProjectList | null>(null)
  const [project, setProject] = useState<MuseStudioProject | null>(null)
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState('')
  const [gptBusy, setGptBusy] = useState<string | null>(null)
  const [preview, setPreview] = useState<PreviewChoice | null>(null)
  const [quote, setQuote] = useState<TurnOutput | null>(null)
  const [askText, textDialog] = useTextPrompt()
  const flushRef = useRef<() => Promise<void>>(async () => undefined)
  const lastSig = useRef('')

  const registerFlush = useCallback((fn: () => Promise<void>) => {
    flushRef.current = fn
  }, [])

  const report = (err: unknown) => setError((err as Error)?.message || 'Có lỗi xảy ra.')

  const refreshList = useCallback(async () => {
    try {
      setList(await api.listProjects())
    } catch (err) {
      report(err)
    }
  }, [])

  const loadAccounts = useCallback(async () => {
    try {
      setAccountsLoad({ state: 'ok', accounts: await api.listMuseAccounts() })
    } catch (err) {
      setAccountsLoad({ state: 'error', message: (err as Error)?.message || 'lỗi kết nối backend' })
    }
  }, [])

  // Quay lại cửa sổ app (vd. vừa đăng nhập Muse trong Chrome / thêm tài khoản ở Cài đặt): tải lại danh sách tài khoản
  useEffect(() => {
    const onFocus = () => void loadAccounts()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [loadAccounts])

  // Lần đầu: mở dự án đang chọn NGAY khi danh sách dự án về. Tài khoản tải song song, không chặn: backend dò Chrome
  // của từng tài khoản nên chậm hơn nhiều; nút gửi tự chờ (segmentSendBlocker) tới khi có danh sách tài khoản.
  useEffect(() => {
    let alive = true
    void loadAccounts()
    ;(async () => {
      try {
        const idx = await api.listProjects()
        if (!alive) return
        const id = idx.active_id || idx.projects[0]?.id
        setOpening(Boolean(id))
        setList(idx)
        if (id) {
          const p = await api.getProject(id)
          if (alive) setProject(p)
        }
      } catch (err) {
        if (alive) report(err)
      } finally {
        if (alive) setOpening(false)
      }
    })()
    return () => {
      alive = false
    }
  }, [loadAccounts])

  // Khung xem: giữ lựa chọn nếu còn; có video mới (bản gộp / clip) thì nhảy sang video mặc định mới nhất
  useEffect(() => {
    if (!project) {
      setPreview(null)
      lastSig.current = ''
      return
    }
    const sig = mediaSignature(project)
    const changed = sig !== lastSig.current
    lastSig.current = sig
    setPreview((cur) => (changed || !previewExists(project, cur) ? pickDefaultPreview(project) : cur))
  }, [project])

  // Đang có lượt chạy nền: hỏi lại dự án định kỳ (F5 / đổi trang vẫn tiếp tục — lượt chạy ở backend)
  const pending = project ? hasPendingTurn(project) : false
  useEffect(() => {
    if (!project || !pending) return
    const id = project.id
    const t = setInterval(async () => {
      try {
        const fresh = await api.getProject(id)
        setProject((cur) => (cur && cur.id === id ? fresh : cur))
        if (!hasPendingTurn(fresh)) {
          void refreshList()
          void loadAccounts()
        }
      } catch {
        /* backend đang bận / khởi động lại: thử lại lượt sau */
      }
    }, POLL_MS)
    return () => clearInterval(t)
  }, [project?.id, pending, refreshList, loadAccounts])

  // Dự án khác đang chạy song song: hỏi danh sách định kỳ để chip "Đang chạy" và nhãn (đang chạy) đúng
  const anyRunning = Boolean(list?.projects.some((p) => p.busy))
  useEffect(() => {
    if (!anyRunning) return
    const t = setInterval(() => void refreshList(), LIST_POLL_MS)
    return () => clearInterval(t)
  }, [anyRunning, refreshList])

  const run = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setError('')
    try {
      return await fn()
    } catch (err) {
      report(err)
      return undefined
    }
  }

  const patch = useCallback(async (body: ProjectPatch) => {
    if (!project) return
    const id = project.id
    try {
      const p = await api.patchProject(id, body)
      setProject((cur) => (cur && cur.id === id ? p : cur))
    } catch (err) {
      report(err)
    }
  }, [project?.id])

  async function openProject(id: string) {
    await flushRef.current()
    setQuote(null)
    const p = await run(() => api.openProject(id))
    if (p) {
      setProject(p)
      void refreshList()
    }
  }

  async function createProject() {
    const title = await askText({ title: 'Dự án Muse Studio mới', label: 'Tên dự án', placeholder: 'Chuyện 2 con mèo', maxLength: 120 })
    if (!title) return
    await flushRef.current()
    const list = accounts ?? []
    const account = list.find((a) => a.status === 'active') ?? list[0]
    const p = await run(() => api.createProject({ title, account_id: account?.id || '', segment_seconds: 10 }))
    if (p) {
      setProject(p)
      setQuote(null)
      void refreshList()
    }
  }

  async function renameProject() {
    if (!project) return
    const title = await askText({ title: 'Đổi tên dự án', label: 'Tên dự án', defaultValue: project.title, maxLength: 120 })
    if (title && title !== project.title) {
      await patch({ title })
      void refreshList()
    }
  }

  async function deleteProject() {
    if (!project) return
    if (!window.confirm(`Xóa dự án “${project.title}”? Dự án vào thùng rác; video đã tải vẫn còn trong thư mục video.`)) return
    const idx = await run(() => api.deleteProject(project.id))
    if (!idx) return
    setList(idx)
    const next = idx.active_id || idx.projects[0]?.id
    setProject(next ? await api.getProject(next).catch(() => null) : null)
  }

  async function changeAccount(accountId: string) {
    if (!project) return
    const label = accounts?.find((a) => a.id === accountId)?.label || accountId
    const ask = switchAccountConfirm(project, accountId, label)
    if (ask && !window.confirm(ask)) return
    setQuote(null) // clip đang trích thuộc chat của tài khoản cũ
    await patch({ account_id: accountId })
    void refreshList()
  }

  async function resetSession() {
    if (!project) return
    const who = project.muse_binding.account_label || project.muse_binding.account_id
    const ok = window.confirm(
      `Mở chat mới cho “${project.title}” trên tài khoản “${who}”?\n\nDự án bỏ Side Chat hiện tại của tài khoản này; lượt gửi ` +
      'tiếp theo mở Side Chat MỚI (tự gửi kèm ảnh tham chiếu và Hồ sơ khóa). Muse ở chat mới không nhớ các đoạn đã làm. ' +
      'Chat của dự án trên các tài khoản khác vẫn giữ nguyên.',
    )
    if (!ok) return
    const p = await run(() => api.resetSession(project.id))
    if (p) {
      setProject(p)
      void refreshList()
    }
  }

  async function plan() {
    if (!project) return
    await flushRef.current()
    const replace = project.segments.some((s) => s.versions.length > 0)
    if (replace && !window.confirm('Các đoạn hiện tại đã có video. Thay toàn bộ kịch bản bằng bản GPT mới? (Video đã tạo vẫn còn trong dòng thời gian.)')) return
    setGptBusy('plan')
    const r = await run(() => api.planProject(project.id, { replace }))
    setGptBusy(null)
    if (r) setProject(r.project)
  }

  async function rewrite(seg: StudioSegment) {
    if (!project) return
    const instruction = await askText({
      title: `GPT sửa Đoạn ${seg.index}`, label: 'Muốn sửa gì?', placeholder: 'Thêm một câu đùa ở cuối, giảm thoại cho bớt dày…',
      confirmLabel: 'Nhờ GPT sửa', maxLength: 4000,
    })
    if (!instruction) return
    await flushRef.current()
    setGptBusy(`rewrite:${seg.id}`)
    const r = await run(() => api.rewriteSegment(project.id, seg.id, instruction))
    setGptBusy(null)
    if (r) setProject(r.project)
  }

  async function extend() {
    if (!project) return
    const note = await askText({
      title: 'Nhờ GPT viết tiếp', label: 'Ghi chú (số đoạn, hướng câu chuyện)', defaultValue: 'Viết tiếp 1 đoạn',
      confirmLabel: 'Viết tiếp', maxLength: 4000,
    })
    if (!note) return
    const count = Math.min(10, Math.max(1, Number(note.match(/\d+/)?.[0]) || 1))
    await flushRef.current()
    setGptBusy('extend')
    const r = await run(() => api.extendSegments(project.id, count, note))
    setGptBusy(null)
    if (r) setProject(r.project)
  }

  async function sendSegment(seg: StudioSegment) {
    if (!project) return
    await flushRef.current()
    const r = await run(() => api.sendTurn(project.id, { kind: 'segment', segment_id: seg.id }))
    if (r) setProject(r.project)
  }

  async function sendChat(text: string, attachments: ReferenceMedia[]): Promise<boolean> {
    if (!project) return false
    const body = quote
      ? {
          kind: 'edit' as const, prompt: text, attachments, in_reply_to_message_id: quote.message_id,
          target_segment_id: segmentOfOutput(project, quote.id)?.id ?? null,
          in_reply_to_label: buildQuoteSummary(project, quote).replace(/^↪ Đang sửa /, ''),
        }
      : { kind: 'chat' as const, prompt: text, attachments }
    const r = await run(() => api.sendTurn(project.id, body))
    if (!r) return false
    setProject(r.project)
    setQuote(null)
    return true
  }

  async function uploadRefs(files: File[]) {
    if (!project) return
    const added: ReferenceMedia[] = []
    for (const f of files) {
      const ref = await run(() => api.uploadReference(project.id, f))
      if (ref) added.push(ref)
    }
    if (added.length) await patch({ reference_media: [...project.reference_media, ...added] })
  }

  async function uploadAttachment(file: File): Promise<ReferenceMedia | null> {
    if (!project) return null
    return (await run(() => api.uploadReference(project.id, file))) ?? null
  }

  async function sync(turnId?: string) {
    if (!project) return
    const r = await run(() => api.syncChat(project.id, turnId))
    if (r) setProject(r.project)
  }

  async function reassign(out: TurnOutput, role: 'segment' | 'merged', segmentId?: string) {
    if (!project) return
    const p = await run(() => api.reassignOutput(project.id, out.id, { role, segment_id: segmentId ?? null, set_active: true }))
    if (p) setProject(p)
  }

  async function useAsRef(out: TurnOutput) {
    if (!project) return
    const p = await run(() => api.useOutputAsRef(project.id, out.id))
    if (p) setProject(p)
  }

  async function activeVersion(segmentId: string, versionId: string) {
    if (!project) return
    const p = await run(() => api.setActiveVersion(project.id, segmentId, versionId))
    if (p) setProject(p)
  }

  const blocker = project ? segmentSendBlocker(project, accounts) : 'Chưa có dự án.'
  const view = pageView(list, Boolean(project), opening)
  const notice = accountsNotice(accountsLoad)
  const syncing = project?.active_progress?.job === 'sync'

  return (
    <div className="ms-page">
      <ProjectHeaderBar
        projects={list?.projects ?? []}
        project={project}
        accounts={accounts ?? []}
        loading={view === 'loading'}
        busy={pending}
        onOpenProject={(id) => void openProject(id)}
        onCreateProject={() => void createProject()}
        onRenameProject={() => void renameProject()}
        onDeleteProject={() => void deleteProject()}
        onChangeAccount={(id) => void changeAccount(id)}
        onResetSession={() => void resetSession()}
        onOpenSettings={() => setActivePage('Cài đặt')}
      />

      {error && (
        <div className="ms-error" role="alert">
          <AlertCircle size={14} /> <span style={{ flex: 1 }}>{error}</span>
          <button type="button" className="ms-btn ghost small" aria-label="Đóng" onClick={() => setError('')}><X size={11} /></button>
        </div>
      )}
      {notice.kind === 'error' && (
        <div className="ms-error" role="alert">
          <AlertCircle size={14} /> <span style={{ flex: 1 }}>{notice.text}</span>
          <button type="button" className="ms-btn small" onClick={() => void loadAccounts()}>Thử lại</button>
        </div>
      )}
      {notice.kind === 'empty' && (
        <div className="ms-warn">
          {notice.text}
          <button type="button" className="ms-btn small" onClick={() => setActivePage('Cài đặt')}>Mở Cài đặt</button>
        </div>
      )}

      {!project ? (
        view === 'loading' ? (
          <div className="ms-card ms-empty" style={{ padding: 48 }} role="status">
            <Loader2 size={16} className="animate-spin" /> Đang tải dự án…
          </div>
        ) : (
          <div className="ms-card ms-empty" style={{ padding: 48 }}>
            {view === 'empty' ? 'Chưa có dự án nào.' : 'Chọn một dự án ở ô “Dự án” đầu trang.'}
            <div style={{ marginTop: 12 }}>
              <button type="button" className="ms-btn primary" onClick={() => void createProject()}><Plus size={12} /> Dự án mới</button>
            </div>
          </div>
        )
      ) : (
        <div className="ms-split">
          <ScriptPlannerPanel
            project={project}
            gptPool={list?.gpt_pool ?? null}
            gptBusy={gptBusy}
            sendBlocker={blocker}
            onPatch={patch}
            onPlan={() => void plan()}
            onRewrite={(seg) => void rewrite(seg)}
            onExtend={() => void extend()}
            onSend={(seg) => void sendSegment(seg)}
            onUploadRefs={uploadRefs}
            registerFlush={registerFlush}
          />
          <MuseDirectorPanel
            project={project}
            preview={preview}
            onPreview={setPreview}
            quote={quote}
            onQuote={setQuote}
            chatBlocker={blocker}
            syncing={Boolean(syncing)}
            onSendChat={sendChat}
            onUploadAttachment={uploadAttachment}
            onSync={(turnId) => void sync(turnId)}
            onReassign={(out, role, seg) => void reassign(out, role, seg)}
            onUseAsRef={(out) => void useAsRef(out)}
            onActiveVersion={(seg, v) => void activeVersion(seg, v)}
          />
        </div>
      )}
      {textDialog}
    </div>
  )
}
