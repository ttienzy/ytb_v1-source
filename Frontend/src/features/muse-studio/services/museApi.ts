import { API_URL } from '../../../shared/constants'
import type { MuseStatus } from '../types'

function accountQuery(accountId?: string): string {
  return accountId ? `?account_id=${encodeURIComponent(accountId)}` : ''
}

export async function getMuseStatus(accountId?: string): Promise<MuseStatus> {
  const res = await fetch(`${API_URL}/api/settings/muse/status${accountQuery(accountId)}`)
  if (!res.ok) throw new Error('Không thể kiểm tra trạng thái Muse')
  return res.json()
}

export async function openMuseBrowser(accountId?: string): Promise<{ ok: boolean }> {
  const res = await fetch(`${API_URL}/api/settings/muse/open-browser${accountQuery(accountId)}`, { method: 'POST' })
  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}))
    throw new Error(errorData.detail || 'Không thể mở cửa sổ trình duyệt')
  }
  return res.json()
}

export async function openMuseFolder(): Promise<{ ok: boolean; path: string }> {
  const res = await fetch(`${API_URL}/api/ai/muse/open-folder`, { method: 'POST' })
  if (!res.ok) throw new Error('Không thể mở thư mục video')
  return res.json()
}
