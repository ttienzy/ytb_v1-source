/** Client cho /api/campaigns (Backend/app/campaign/router.py v4). */
import { API_URL } from '../../../shared/constants.ts'
import { toApiError } from '../../../shared/apiError.ts'
import { httpErrorMessage, type BackendMeta } from './campaignView.ts'
import {
  BatchNeedsConfirmation,
  RunNeedsConfirmation,
  type ArtifactView,
  type BatchRunResponse,
  type CampaignPresets,
  type CampaignState,
  type CampaignSummary,
  type CastItem,
  type ClipPreview,
  type ExportStatus,
  type ExportVariant,
  type FactoryBoard,
  type HookVariantItem,
  type HookVariantsStatus,
  type Plan,
  type ProductAnalyzeResult,
  type RunResponse,
  type RunView,
  type SubjectMode,
  type Tier,
} from '../types.ts'

const BASE = `${API_URL}/api/campaigns`

async function request<T>(path: string, init: RequestInit | undefined, action: string): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${BASE}${path}`, init)
  } catch (error) {
    throw toApiError(error, action)
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}))
    if (res.status === 409 && (body?.error === 'confirm_required' || body?.error === 'over_budget')) {
      throw new RunNeedsConfirmation(body.error, body.plan as Plan, body.detail || 'Cần xác nhận')
    }
    if (res.status === 409 && body?.error === 'batch_confirm_required') {
      throw new BatchNeedsConfirmation(body as BatchRunResponse)
    }
    const detail = typeof body?.detail === 'string' ? body.detail : ''
    throw new Error(httpErrorMessage(res.status, detail, action))
  }
  return res.json() as Promise<T>
}

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
})

export const artifactUrl = (id: string) => `${BASE}/artifacts/${id}/file`

// ── chiến dịch ────────────────────────────────────────────────────────────────
export const listCampaigns = () =>
  request<{ campaigns: CampaignSummary[] }>('', undefined, 'tải danh sách chiến dịch').then(r => r.campaigns)

export const createCampaign = (name: string, creditCap: number | null = null) =>
  request<CampaignSummary>('', json('POST', { name, niche: 'general', credit_cap: creditCap }), 'tạo chiến dịch')

export const updateCampaign = (id: string, fields: Partial<Pick<CampaignSummary, 'name' | 'credit_cap' | 'niche' | 'platform'>>) =>
  request<CampaignSummary>(`/${id}`, json('PATCH', fields), 'cập nhật chiến dịch')

export const deleteCampaign = (id: string) => request<{ ok: boolean }>(`/${id}`, { method: 'DELETE' }, 'xóa chiến dịch')

export const getState = (id: string, tier: Tier = 'draft') =>
  request<CampaignState>(`/${id}?tier=${tier}`, undefined, 'tải trạng thái chiến dịch')

export const listPresets = () =>
  request<CampaignPresets>('/presets', undefined, 'tải bộ preset quảng cáo')

// ── Factory Mode: Bảng dây chuyền, Nạp nhanh SP, Chạy hàng loạt ──────────────
export const getBoard = (tier: Tier = 'final') =>
  request<FactoryBoard>(`/board?tier=${tier}`, undefined, 'tải bảng dây chuyền sản xuất')

export interface QuickIntakePayload {
  files: File[]
  name?: string
  duration_preset?: string
  subject_mode?: SubjectMode
  angle_id?: string
  aspect?: '9:16' | '16:9'
  audio_mode?: string
  auto_analyze?: boolean
  auto_script?: boolean
  tier?: Tier
}

export async function quickIntake(payload: QuickIntakePayload): Promise<CampaignSummary & { intake_started: boolean; auto_script: boolean }> {
  const form = new FormData()
  for (const file of payload.files.slice(0, 5)) form.append('files', file)
  form.append('name', payload.name ?? '')
  form.append('duration_preset', payload.duration_preset ?? '15s')
  form.append('subject_mode', payload.subject_mode ?? 'product_only')
  form.append('angle_id', payload.angle_id ?? 'product_showcase')
  form.append('aspect', payload.aspect ?? '9:16')
  form.append('audio_mode', payload.audio_mode ?? 'flow_native')
  form.append('auto_analyze', String(payload.auto_analyze ?? true))
  form.append('auto_script', String(payload.auto_script ?? false))
  form.append('tier', payload.tier ?? 'final')
  return request<CampaignSummary & { intake_started: boolean; auto_script: boolean }>('/quick-intake', { method: 'POST', body: form }, 'nạp sản phẩm vào dây chuyền')
}

export const batchRun = (campaignIds: string[], target: 'script' | 'clip', tier: Tier = 'final', confirmCredit = false) =>
  request<BatchRunResponse>('/batch-run', json('POST', { campaign_ids: campaignIds, target, tier, confirm_credit: confirmCredit }), 'chạy hàng loạt')

// ── đầu vào / artifact ───────────────────────────────────────────────────────
export async function uploadImage(id: string, file: File): Promise<ArtifactView> {
  const form = new FormData()
  form.append('file', file)
  return request<ArtifactView>(`/${id}/artifacts/upload`, { method: 'POST', body: form }, 'tải ảnh lên')
}

export async function uploadSegmentClip(id: string, elementKey: string, file: File): Promise<ArtifactView> {
  const form = new FormData()
  form.append('file', file)
  return request<ArtifactView>(`/${id}/clips/${encodeURIComponent(elementKey)}/upload`, { method: 'POST', body: form }, 'tải clip thật lên')
}

export const setInputFiles = (id: string, step: string, files: { artifact_id: string; role: string }[]) =>
  request<ArtifactView>(`/${id}/steps/${step}/input`, json('POST', { files }), 'lưu ảnh đầu vào')

export const clearInputFiles = (id: string, step: string) =>
  request<{ ok: boolean }>(`/${id}/steps/${step}/input`, { method: 'DELETE' }, 'gỡ ảnh đầu vào')

export const listArtifacts = (id: string) =>
  request<{ artifacts: ArtifactView[] }>(`/${id}/artifacts`, undefined, 'tải danh sách tài nguyên').then(r => r.artifacts)

export const setParams = (id: string, step: string, params: Record<string, unknown>, elementKey = '') =>
  request<{ params: Record<string, any> }>(`/${id}/steps/${step}/params`, json('PUT', { params, element_key: elementKey }), 'lưu thiết lập')

export const selectArtifact = (id: string, step: string, artifactId: string, elementKey = '') =>
  request<{ ok: boolean }>(`/${id}/steps/${step}/select`, json('POST', { artifact_id: artifactId, element_key: elementKey }), 'chọn phiên bản')

export const reroll = (id: string, step: string, elementKey = '') =>
  request<{ nonce: number }>(`/${id}/steps/${step}/reroll`, json('POST', { element_key: elementKey }), 'đặt tạo lại')

export const setPin = (id: string, step: string, pinned: boolean, elementKey = '') =>
  request<{ ok: boolean }>(`/${id}/steps/${step}/${pinned ? 'pin' : 'unpin'}`, json('POST', { element_key: elementKey }), 'ghim')

export const analyzeProduct = (id: string) =>
  request<ProductAnalyzeResult>(`/${id}/analyze-product`, json('POST'), 'AI phân tích ảnh sản phẩm')

// ── kế hoạch / chạy ──────────────────────────────────────────────────────────
export const planRun = (id: string, target: string | null, tier: Tier = 'draft', elements?: string[]) =>
  request<Plan>(`/${id}/plan`, json('POST', { target, tier, elements: elements ?? null }), 'tính kế hoạch chạy')

export const runTarget = (id: string, target: string | null, tier: Tier = 'draft', confirmCredit = false, elements?: string[]) =>
  request<RunResponse>(`/${id}/run`, json('POST', { target, tier, confirm_credit: confirmCredit, elements: elements ?? null }), 'chạy')

export const cancelRun = (id: string) => request<{ cancelled: boolean }>(`/${id}/cancel`, json('POST'), 'hủy')

export const listRuns = (id: string) =>
  request<{ runs: RunView[]; active_exec: string | null; last_exec?: { id: string; state: string; error?: string } | null }>(
    `/${id}/runs`,
    undefined,
    'tải lịch sử chạy',
  )

export const resolveRun = (runId: string) =>
  request<{ ok: boolean }>(`/runs/${runId}/resolve`, json('POST', { outcome: 'not_sent' }), 'xác nhận chưa gửi')

export const previewStepPrompt = <T = ClipPreview>(id: string, step: string, elementKey = '', tier: Tier = 'draft') =>
  request<T>(`/${id}/steps/${step}/prompt-preview`, json('POST', { element_key: elementKey, tier }), 'xem trước prompt')

// ── sửa kịch bản / đọc JSON ──────────────────────────────────────────────────
export const editArtifact = (id: string, step: string, content: unknown, elementKey = '') =>
  request<ArtifactView>(`/${id}/steps/${step}/artifact`, json('PUT', { content, element_key: elementKey }), 'lưu chỉnh sửa')

export async function fetchArtifactJson<T>(artifactId: string): Promise<T> {
  let res: Response
  try {
    res = await fetch(artifactUrl(artifactId))
  } catch (error) {
    throw toApiError(error, 'đọc kết quả')
  }
  if (!res.ok) throw new Error(`Không đọc được kết quả (HTTP ${res.status})`)
  return res.json() as Promise<T>
}

// ── thư viện nhân vật ────────────────────────────────────────────────────────
export const castFileUrl = (libraryId: string) => `${BASE}/cast-library/${libraryId}/file`

export const listCast = () =>
  request<{ items: CastItem[] }>('/cast-library', undefined, 'tải thư viện nhân vật').then(r => r.items)

export const addCast = (campaignId: string, artifactId: string, name: string) =>
  request<CastItem>('/cast-library', json('POST', { campaign_id: campaignId, artifact_id: artifactId, name }), 'lưu vào thư viện')

export const deleteCast = (libraryId: string) =>
  request<{ ok: boolean }>(`/cast-library/${libraryId}`, { method: 'DELETE' }, 'xóa khỏi thư viện')

export const useCast = (campaignId: string, libraryId: string) =>
  request<ArtifactView>(`/${campaignId}/cast/use-library`, json('POST', { library_id: libraryId }), 'dùng nhân vật')

// ── kiểm tra backend ──────────────────────────────────────────────────────────
export async function getBackendMeta(): Promise<BackendMeta | null> {
  const res = await fetch(`${BASE}/meta`)
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

// ── bản tải phụ & biến thể mở đầu (0 credit Flow) ────────────────────────────
export const getExports = (id: string) => request<ExportStatus>(`/${id}/exports`, undefined, 'xem các bản tải')
export const startExport = (id: string, variant: ExportVariant) =>
  request<ExportStatus>(`/${id}/exports/${variant}`, json('POST'), 'tạo bản tải')
export const exportFileUrl = (id: string, variant: ExportVariant) => `${BASE}/${id}/exports/${variant}/file`

export const getHookVariants = (id: string) =>
  request<HookVariantsStatus>(`/${id}/hook-variants`, undefined, 'tải trạng thái biến thể hook')
export const suggestHookVariants = (id: string) =>
  request<{ variants: HookVariantItem[]; provider: string }>(`/${id}/hook-variants/suggest`, json('POST'), 'gợi ý 3 hook bán hàng')
export const renderHookVariants = (id: string, variants: HookVariantItem[], clean = false) =>
  request<HookVariantsStatus>(`/${id}/hook-variants/render`, json('POST', { variants, clean }), 'tạo các biến thể video')
export const hookVariantFileUrl = (id: string, variantId: string) => `${BASE}/${id}/hook-variants/${encodeURIComponent(variantId)}/file`
