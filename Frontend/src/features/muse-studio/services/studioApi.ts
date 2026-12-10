/** API Muse Studio: /api/muse-studio/* (dự án, GPT Planner, gửi lượt Muse, đọc lại từ chat). */
import { API_URL } from '../../../shared/constants'
import type {
  GptResult,
  MuseAccountLite,
  MuseStudioProject,
  ProjectList,
  ProjectPatch,
  ReferenceMedia,
  SendTurnBody,
} from '../studioTypes'

const BASE = `${API_URL}/api/muse-studio`

/** Lỗi có mã HTTP để giao diện phân biệt (409 bận, 401 hết phiên, 429 ChatGPT kẹt…). */
export class StudioApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function call<T>(path: string, init?: RequestInit, fallback = 'Lỗi khi gọi Muse Studio'): Promise<T> {
  const res = await fetch(`${BASE}${path}`, init)
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    const detail = data?.detail
    const msg = typeof detail === 'string' ? detail : detail?.message || fallback
    throw new StudioApiError(res.status, msg)
  }
  return res.json()
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
})

export const listProjects = () => call<ProjectList>('/projects', undefined, 'Không tải được danh sách dự án')
export const getProject = (id: string) => call<MuseStudioProject>(`/projects/${encodeURIComponent(id)}`)
export const openProject = (id: string) => call<MuseStudioProject>(`/projects/${encodeURIComponent(id)}/open`, json('POST'))
export const createProject = (body: { title: string; account_id: string; segment_seconds?: number }) =>
  call<MuseStudioProject>('/projects', json('POST', body), 'Không tạo được dự án')
export const patchProject = (id: string, patch: ProjectPatch) =>
  call<MuseStudioProject>(`/projects/${encodeURIComponent(id)}`, json('PATCH', patch), 'Không lưu được dự án')
export const deleteProject = (id: string) => call<ProjectList>(`/projects/${encodeURIComponent(id)}`, json('DELETE'))

export async function uploadReference(id: string, file: File): Promise<ReferenceMedia> {
  const form = new FormData()
  form.append('file', file)
  return call<ReferenceMedia>(`/projects/${encodeURIComponent(id)}/refs/upload`, { method: 'POST', body: form },
    'Không tải được file tham chiếu')
}

export const planProject = (id: string, body: { idea?: string; style_note?: string; target_segments?: number;
  segment_seconds?: number; replace?: boolean }) =>
  call<GptResult>(`/projects/${encodeURIComponent(id)}/plan`, json('POST', body), 'ChatGPT chưa lên được kịch bản')
export const rewriteSegment = (id: string, segId: string, instruction: string) =>
  call<GptResult>(`/projects/${encodeURIComponent(id)}/segments/${encodeURIComponent(segId)}/rewrite`,
    json('POST', { instruction }), 'ChatGPT chưa sửa được đoạn này')
export const extendSegments = (id: string, count: number, instruction: string) =>
  call<GptResult>(`/projects/${encodeURIComponent(id)}/segments/extend`, json('POST', { count, instruction }),
    'ChatGPT chưa viết tiếp được')
export const setActiveVersion = (id: string, segId: string, versionId: string) =>
  call<MuseStudioProject>(`/projects/${encodeURIComponent(id)}/segments/${encodeURIComponent(segId)}/active-version`,
    json('POST', { version_id: versionId }))

export const sendTurn = (id: string, body: SendTurnBody) =>
  call<{ turn_id: string; project: MuseStudioProject }>(`/projects/${encodeURIComponent(id)}/send-turn`,
    json('POST', body), 'Không gửi được tới Muse')
export const syncChat = (id: string, turnId?: string) =>
  call<{ project: MuseStudioProject }>(`/projects/${encodeURIComponent(id)}/sync-chat`,
    json('POST', turnId ? { turn_id: turnId } : {}), 'Không đọc lại được chat Muse')
export const reassignOutput = (id: string, outId: string, body: { role: 'segment' | 'merged'; segment_id?: string | null; set_active?: boolean }) =>
  call<MuseStudioProject>(`/projects/${encodeURIComponent(id)}/outputs/${encodeURIComponent(outId)}`, json('PATCH', body))
export const useOutputAsRef = (id: string, outId: string) =>
  call<MuseStudioProject>(`/projects/${encodeURIComponent(id)}/outputs/${encodeURIComponent(outId)}/use-as-ref`, json('POST'),
    'Không thêm được vào ảnh tham chiếu')
export const resetSession = (id: string, accountId?: string) =>
  call<MuseStudioProject>(`/projects/${encodeURIComponent(id)}/reset-session`,
    json('POST', { confirm: true, account_id: accountId ?? null }))

/** Lỗi thì ném (KHÔNG trả [] — rỗng nghĩa là "chưa có tài khoản", xem AccountsLoad trong studioLogic). */
export async function listMuseAccounts(): Promise<MuseAccountLite[]> {
  const res = await fetch(`${API_URL}/api/settings/muse/accounts`)
  if (!res.ok) {
    const data = await res.json().catch(() => ({}))
    const detail = data?.detail
    throw new StudioApiError(res.status, typeof detail === 'string' ? detail : `HTTP ${res.status}`)
  }
  const data = await res.json()
  return (data.accounts || []).map((a: Record<string, unknown>) => ({
    id: String(a.id),
    label: String(a.label || a.id),
    status: String(a.status || ''),
    busy: Boolean(a.busy),
  }))
}

/** URL đầy đủ cho preview_url backend trả (đường dẫn bắt đầu bằng /api/…). */
export const mediaUrl = (previewUrl: string) => (previewUrl.startsWith('/') ? `${API_URL}${previewUrl}` : previewUrl)
