import type { PippitAccount } from '../types'

export type ChannelPlatform = 'facebook' | 'tiktok' | 'instagram'

export interface DuplicateChannelSlotInfo {
  platform: ChannelPlatform
  channelName: string
  otherEmails: string[]
}

export interface DuplicateChannelGroup {
  key: string
  platform: ChannelPlatform
  channelName: string
  emails: string[]
}

export interface DuplicateChannelReport {
  /** Key dạng `${accountId}:${platform}:${channelId}` */
  bySlotKey: Map<string, DuplicateChannelSlotInfo>
  groups: DuplicateChannelGroup[]
}

/** Trích tên file ảnh gốc trên CDN (bỏ token ký ?oh= / ~tplv-...), bỏ qua ảnh mặc định. */
export function extractAvatarKey(avatarUrl?: string | null): string {
  const raw = (avatarUrl || '').trim()
  if (!raw) return ''
  const lower = raw.toLowerCase()
  if (
    lower.includes('rsrc.php') ||
    lower.includes('default_avatar') ||
    lower.includes('silhouette') ||
    lower.includes('placeholder')
  ) {
    return ''
  }
  const pathOnly = raw.split('?')[0].split('#')[0].replace(/\/+$/, '')
  let base = pathOnly.slice(pathOnly.lastIndexOf('/') + 1)
  const tildeIdx = base.indexOf('~')
  if (tildeIdx >= 0) base = base.slice(0, tildeIdx)
  base = base.trim().toLowerCase()
  return base.length >= 12 ? base : ''
}

export function normalizeChannelName(name?: string | null): string {
  return (name || '').trim().toLowerCase().replace(/\s+/g, ' ')
}

export function makeChannelSlotKey(
  accountId: string,
  platform: ChannelPlatform,
  channelId: string
): string {
  return `${accountId}:${platform}:${channelId}`
}

type FlatSlot = {
  slotKey: string
  accountId: string
  accountEmail: string
  platform: ChannelPlatform
  channelId: string
  name: string
  normName: string
  avatarKey: string
}

/**
 * Quét chéo toàn bộ tài khoản Pippit để tìm các kênh bị gắn trùng trên >= 2 tài khoản khác nhau.
 * So khớp theo cùng nền tảng và:
 * - cùng `avatarKey` gốc trên CDN (chính xác kể cả khi đổi tên Page), HOẶC
 * - cùng `normName` (khi thiếu avatar hoặc Page vừa đổi ảnh).
 */
export function findDuplicateChannelsAcrossAccounts(
  accounts: PippitAccount[]
): DuplicateChannelReport {
  const slots: FlatSlot[] = []

  for (const acc of accounts) {
    const email = (acc.email || acc.id || '').trim()
    for (const fb of acc.facebook_pages || []) {
      const pid = (fb.page_id || '').trim()
      const name = (fb.page_name || '').trim()
      if (!pid || !name || name.startsWith('Slot ')) continue
      slots.push({
        slotKey: makeChannelSlotKey(acc.id, 'facebook', pid),
        accountId: acc.id,
        accountEmail: email,
        platform: 'facebook',
        channelId: pid,
        name,
        normName: normalizeChannelName(name),
        avatarKey: extractAvatarKey(fb.avatar_url),
      })
    }
    for (const tt of acc.tiktok_channels || []) {
      const cid = (tt.channel_id || '').trim()
      const name = (tt.nickname || '').trim()
      if (!cid || !name) continue
      slots.push({
        slotKey: makeChannelSlotKey(acc.id, 'tiktok', cid),
        accountId: acc.id,
        accountEmail: email,
        platform: 'tiktok',
        channelId: cid,
        name,
        normName: normalizeChannelName(name),
        avatarKey: extractAvatarKey(tt.avatar_url),
      })
    }
    for (const ig of acc.instagram_channels || []) {
      const cid = (ig.channel_id || '').trim()
      const name = (ig.nickname || '').trim()
      if (!cid || !name) continue
      slots.push({
        slotKey: makeChannelSlotKey(acc.id, 'instagram', cid),
        accountId: acc.id,
        accountEmail: email,
        platform: 'instagram',
        channelId: cid,
        name,
        normName: normalizeChannelName(name),
        avatarKey: extractAvatarKey(ig.avatar_url),
      })
    }
  }

  // Union-Find để gom nhóm các slot cùng nền tảng khớp avatarKey hoặc khớp normName
  const parent = slots.map((_, i) => i)
  const find = (x: number): number => {
    let curr = x
    while (parent[curr] !== curr) {
      parent[curr] = parent[parent[curr]]
      curr = parent[curr]
    }
    return curr
  }
  const unite = (a: number, b: number) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[rb] = ra
  }

  const byAvatar = new Map<string, number>()
  const byName = new Map<string, number>()
  const byId = new Map<string, number>()

  for (let i = 0; i < slots.length; i += 1) {
    const s = slots[i]
    const idKey = `${s.platform}:id:${s.channelId}`
    if (byId.has(idKey)) unite(byId.get(idKey)!, i)
    else byId.set(idKey, i)

    if (s.avatarKey) {
      const avKey = `${s.platform}:av:${s.avatarKey}`
      if (byAvatar.has(avKey)) unite(byAvatar.get(avKey)!, i)
      else byAvatar.set(avKey, i)
    }

    if (s.normName) {
      const nmKey = `${s.platform}:nm:${s.normName}`
      if (byName.has(nmKey)) unite(byName.get(nmKey)!, i)
      else byName.set(nmKey, i)
    }
  }

  const clusters = new Map<number, FlatSlot[]>()
  for (let i = 0; i < slots.length; i += 1) {
    const root = find(i)
    const list = clusters.get(root)
    if (list) list.push(slots[i])
    else clusters.set(root, [slots[i]])
  }

  const bySlotKey = new Map<string, DuplicateChannelSlotInfo>()
  const groups: DuplicateChannelGroup[] = []

  for (const cluster of clusters.values()) {
    const uniqueAccountIds = new Set(cluster.map((s) => s.accountId))
    if (uniqueAccountIds.size < 2) continue

    const uniqueEmails: string[] = []
    for (const s of cluster) {
      if (s.accountEmail && !uniqueEmails.includes(s.accountEmail)) {
        uniqueEmails.push(s.accountEmail)
      }
    }

    const rep = cluster[0]
    groups.push({
      key: `${rep.platform}:${rep.avatarKey || rep.normName || rep.channelId}`,
      platform: rep.platform,
      channelName: rep.name,
      emails: uniqueEmails,
    })

    for (const s of cluster) {
      const otherEmails: string[] = []
      for (const other of cluster) {
        if (other.accountId !== s.accountId && other.accountEmail && !otherEmails.includes(other.accountEmail)) {
          otherEmails.push(other.accountEmail)
        }
      }
      if (otherEmails.length > 0) {
        bySlotKey.set(s.slotKey, {
          platform: s.platform,
          channelName: s.name,
          otherEmails,
        })
      }
    }
  }

  return { bySlotKey, groups }
}
