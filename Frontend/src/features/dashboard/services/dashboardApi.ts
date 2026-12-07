import { API_URL } from '../../../shared/constants'
import type { ExportItem } from '../types'

/** Ném lỗi khi không tải được: người gọi phải hiện lỗi, không được coi là "chưa có video". */
export async function fetchExports(): Promise<ExportItem[]> {
  const res = await fetch(`${API_URL}/api/workflow/exports`, { signal: AbortSignal.timeout(20000) })
  if (!res.ok) throw new Error(`Không tải được danh sách video (HTTP ${res.status})`)
  const data = await res.json()
  const items: any[] = Array.isArray(data?.items) ? data.items : []
  return items.map((it) => ({
    filename: it.filename || '',
    sizeBytes: it.size_bytes || 0,
    createdAt: it.created_at || '',
    url: `${API_URL}${it.download_url || `/api/workflow/exports/${encodeURIComponent(it.filename || '')}`}`,
    isFinal: it.source_type === 'export',
  }))
}

export async function openExportFolder(filename: string): Promise<boolean> {
  try {
    const res = await fetch(`${API_URL}/api/workflow/exports/${encodeURIComponent(filename)}/open-folder`, { method: 'POST' })
    return res.ok && (await res.json())?.ok === true
  } catch {
    return false
  }
}
