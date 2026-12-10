/**
 * Muse Studio — logic thuần (không React/DOM) để node:test chạy được.
 */
import type {
  MuseAccountLite,
  MuseStudioProject,
  ProjectSummary,
  StudioSegment,
  StudioTurn,
  TurnOutput,
} from '../studioTypes.ts'

/** Ngưỡng nhịp thoại tiếng Việt (âm tiết / giây) để Muse không nói vội hoặc cắt chữ. */
export const SYLLABLES_PER_SECOND = 3.5
const TIGHT_RATIO = 0.85

export type DialogueLevel = 'ok' | 'tight' | 'over'

export interface BeatDialogue {
  start: number
  end: number
  syllables: number
  rate: number
  level: DialogueLevel
}

export interface DialogueReport {
  level: DialogueLevel
  totalSyllables: number
  maxRate: number
  beats: BeatDialogue[]
}

const BEAT_RE = /\[\s*(\d{1,3})\s*[–—-]\s*(\d{1,3})\s*s?\s*\]/g
const QUOTE_RE = /“([^”]*)”|"([^"]*)"/g

/** Đếm âm tiết tiếng Việt: mỗi tiếng cách nhau bằng khoảng trắng (bỏ dấu câu). */
export function countSyllables(text: string): number {
  return text
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(Boolean).length
}

function quotedSyllables(text: string): number {
  let n = 0
  for (const m of text.matchAll(QUOTE_RE)) n += countSyllables(m[1] ?? m[2] ?? '')
  return n
}

function levelFor(rate: number): DialogueLevel {
  if (rate > SYLLABLES_PER_SECOND) return 'over'
  if (rate > SYLLABLES_PER_SECOND * TIGHT_RATIO) return 'tight'
  return 'ok'
}

/** Mật độ thoại theo từng mốc [aa–bbs]; không có mốc thì tính trên cả đoạn. */
export function analyzeSegmentDialogue(prompt: string, durationSec: number): DialogueReport {
  const marks = [...prompt.matchAll(BEAT_RE)]
  const beats: BeatDialogue[] = []
  if (marks.length === 0) {
    const syl = quotedSyllables(prompt)
    const rate = durationSec > 0 ? syl / durationSec : 0
    if (syl > 0) beats.push({ start: 0, end: durationSec, syllables: syl, rate, level: levelFor(rate) })
  } else {
    marks.forEach((m, i) => {
      const startIdx = (m.index ?? 0) + m[0].length
      const stopIdx = i + 1 < marks.length ? marks[i + 1].index ?? prompt.length : prompt.length
      const start = Number(m[1])
      const end = Number(m[2])
      const syl = quotedSyllables(prompt.slice(startIdx, stopIdx))
      if (syl === 0) return
      const span = Math.max(1, end - start)
      const rate = syl / span
      beats.push({ start, end, syllables: syl, rate, level: levelFor(rate) })
    })
  }
  const maxRate = beats.reduce((acc, b) => Math.max(acc, b.rate), 0)
  const worst: DialogueLevel = beats.some((b) => b.level === 'over') ? 'over' : beats.some((b) => b.level === 'tight') ? 'tight' : 'ok'
  return { level: worst, totalSyllables: beats.reduce((a, b) => a + b.syllables, 0), maxRate, beats }
}

export type PreviewChoice =
  | { kind: 'merged'; id: string }
  | { kind: 'segment'; segmentId: string; versionId: string }

/** Video mặc định của khung xem: bản gộp mới nhất, không thì clip (phiên bản chính) của đoạn mới hoàn thành nhất. */
export function pickDefaultPreview(project: MuseStudioProject): PreviewChoice | null {
  const merged = project.merged_videos[project.merged_videos.length - 1]
  if (merged) return { kind: 'merged', id: merged.id }
  let best: PreviewChoice | null = null
  let bestSeq = -1
  for (const seg of project.segments) {
    const v = seg.versions.find((x) => x.id === seg.active_version_id) ?? seg.versions[seg.versions.length - 1]
    if (v && v.seq >= bestSeq) {
      bestSeq = v.seq
      best = { kind: 'segment', segmentId: seg.id, versionId: v.id }
    }
  }
  return best
}

/**
 * Danh sách tài khoản Muse đã tải hay chưa. Lỗi tải (backend đang khởi động lại, 500…) KHÁC danh sách rỗng:
 * đổi lỗi thành `[]` từng làm trang báo nhầm "Chưa có tài khoản Muse nào" dù đã thêm tài khoản.
 */
export type AccountsLoad =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'ok'; accounts: MuseAccountLite[] }

/** Tài khoản đã tải được; null = chưa biết (đang tải / lỗi). */
export function loadedAccounts(load: AccountsLoad): MuseAccountLite[] | null {
  return load.state === 'ok' ? load.accounts : null
}

export type AccountsNotice =
  | { kind: 'none' }
  | { kind: 'empty'; text: string }
  | { kind: 'error'; text: string }

export function accountsNotice(load: AccountsLoad): AccountsNotice {
  if (load.state === 'error') return { kind: 'error', text: `Không tải được danh sách tài khoản Muse: ${load.message}` }
  if (load.state === 'ok' && load.accounts.length === 0)
    return { kind: 'empty', text: 'Chưa có tài khoản Muse nào. Vào Cài đặt → “Muse AI (Meta)” → “(+) Thêm tài khoản Muse”.' }
  return { kind: 'none' }
}

/**
 * Trang đang ở trạng thái nào. Chưa tải xong (danh sách dự án chưa về / đang mở dự án) KHÁC "chưa có dự án":
 * hiện "Chưa có dự án nào" trong lúc chờ từng làm trang trông như mất dữ liệu.
 */
export type PageView = 'loading' | 'empty' | 'pick' | 'project'

export function pageView(list: { projects: unknown[] } | null, hasProject: boolean, opening: boolean): PageView {
  if (hasProject) return 'project'
  if (!list || opening) return 'loading'
  return list.projects.length === 0 ? 'empty' : 'pick'
}

export function hasPendingTurn(project: MuseStudioProject): boolean {
  return Boolean(project.active_progress) || project.turns.some((t) => t.status === 'sending' || t.status === 'waiting')
}

/** Lý do chưa gửi được sang Muse (null = gửi được). */
export function segmentSendBlocker(
  project: MuseStudioProject,
  accounts: MuseAccountLite[] | null,
  prompt?: string,
): string | null {
  const b = project.muse_binding
  if (accounts === null) return 'Chưa tải được danh sách tài khoản Muse — bấm “Thử lại”.'
  if (!b.account_id) return 'Chọn tài khoản Muse cho dự án ở đầu trang.'
  const acc = accounts.find((a) => a.id === b.account_id)
  if (!acc) return `Tài khoản “${b.account_label || b.account_id}” không còn — chọn tài khoản khác ở ô “Tài khoản Muse” đầu trang.`
  if (acc.status === 'error') return `Tài khoản “${acc.label}” đã hết phiên — vào Cài đặt đăng nhập lại.`
  if (hasPendingTurn(project)) return 'Đang chờ Muse trả lượt trước.'
  if (prompt !== undefined && !prompt.trim()) return 'Nội dung đang trống.'
  return null
}

export function formatSeconds(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return '?s'
  return `${Math.round(sec * 10) / 10}s`
}

export function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

/** Nhãn thanh trích dẫn: "↪ Đang sửa Đoạn 3 · v1 (10.1s)" hoặc ảnh/tệp. */
export function buildQuoteSummary(project: MuseStudioProject, output: TurnOutput): string {
  const kind = output.media_kind ?? 'video'
  if (kind === 'image') return `↪ Đang sửa ảnh “${(output.label || output.filename || 'ảnh').slice(0, 48)}”`
  if (kind === 'audio') return `↪ Trả lời âm thanh “${(output.label || output.filename || 'audio').slice(0, 48)}”`
  if (kind === 'file') return `↪ Trả lời tệp “${(output.label || output.filename || 'tệp').slice(0, 48)}”`
  const dur = formatSeconds(output.duration_sec)
  for (const seg of project.segments) {
    const v = seg.versions.find((x) => x.id === output.id)
    if (v) return `↪ Đang sửa Đoạn ${seg.index} · v${v.version} (${dur})`
  }
  if (project.merged_videos.some((m) => m.id === output.id)) return `↪ Đang sửa Bản gộp (${dur})`
  return `↪ Đang sửa video (${dur})`
}

/** Chip trạng thái của thẻ Đoạn. */
export function segmentStatusLabel(project: MuseStudioProject, seg: StudioSegment): string {
  const running = project.turns.some(
    (t) => (t.status === 'sending' || t.status === 'waiting') && (t.segment_id === seg.id || t.target_segment_id === seg.id),
  )
  if (running) return 'Đang tạo…'
  if (seg.versions.length === 0) return 'Chưa gửi'
  return `Đã có ${seg.versions.map((v) => `v${v.version}`).join(', ')} ✓`
}

/** Đoạn của một output (để gửi target_segment_id khi trích sửa). */
export function segmentOfOutput(project: MuseStudioProject, outputId: string): StudioSegment | null {
  return project.segments.find((s) => s.versions.some((v) => v.id === outputId)) ?? null
}

/* ── Nhiều tài khoản trong một dự án: mỗi tài khoản một Side Chat riêng ── */

/** Tài khoản này đã có Side Chat của dự án chưa (đang dùng hoặc đã cất). */
export function accountHasChat(project: MuseStudioProject, accountId: string): boolean {
  const b = project.muse_binding
  if (b.account_id === accountId) return Boolean(b.session_id)
  return (project.muse_sessions ?? []).some((x) => x.account_id === accountId && Boolean(x.session_id))
}

/** Nhãn trong ô chọn tài khoản: "· đã có chat" / "· chat mới". */
export function accountChatTag(project: MuseStudioProject, accountId: string): string {
  return accountHasChat(project, accountId) ? ' · đã có chat' : ' · chat mới'
}

/** Câu hỏi xác nhận khi chuyển tài khoản (null = chuyển luôn, không cần hỏi). */
export function switchAccountConfirm(project: MuseStudioProject, accountId: string, label: string): string | null {
  const b = project.muse_binding
  if (accountId === b.account_id || !b.session_id) return null
  const from = b.account_label || b.account_id
  if (accountHasChat(project, accountId))
    return `Chuyển dự án sang “${label}”? Dùng tiếp chat cũ của dự án trên tài khoản đó; chat trên “${from}” vẫn được giữ để quay lại.`
  return `Chuyển dự án sang “${label}”? Tài khoản này chưa có chat của dự án: lượt gửi tiếp theo mở Side Chat MỚI ` +
    `(tự gửi kèm ảnh tham chiếu và Hồ sơ khóa; Muse ở chat mới không nhớ các đoạn trước). ` +
    `Chat trên “${from}” vẫn được giữ để quay lại.`
}

function turnOfOutput(project: MuseStudioProject, outputId: string): StudioTurn | undefined {
  return project.turns.find((t) => t.outputs.some((o) => o.id === outputId))
}

/** Lý do không trích được clip để sửa (clip nằm ở chat của tài khoản khác) — null = trích được. */
export function quoteBlocker(project: MuseStudioProject, output: TurnOutput): string | null {
  const turn = turnOfOutput(project, output.id)
  const b = project.muse_binding
  if (!turn?.session_id || turn.session_id === b.session_id) return null
  const where = turn.account_label || turn.account_id || 'tài khoản khác'
  return `Clip này nằm trong chat của tài khoản “${where}” — chuyển dự án về tài khoản đó để trích sửa.`
}

/** Dự án có lượt từ hơn một tài khoản (để hiện tên tài khoản trên từng lượt). */
export function usesSeveralAccounts(project: MuseStudioProject): boolean {
  return new Set(project.turns.filter((t) => t.sent && t.account_id).map((t) => t.account_id)).size > 1
}

/** Gợi ý của nút gửi theo trạng thái chat của tài khoản đang dùng. */
export function sendHint(project: MuseStudioProject): string {
  const b = project.muse_binding
  const who = b.account_label || b.account_id
  if (b.session_id) return `Gửi vào Side Chat của dự án trên “${who}”`
  const elsewhere = project.turns.some((t) => t.sent)
  return elsewhere
    ? `“${who}” chưa có chat của dự án: mở Side Chat mới, gửi kèm ảnh tham chiếu và Hồ sơ khóa`
    : 'Gửi lượt đầu: tạo Side Chat mới, kèm ảnh tham chiếu'
}

/** Các dự án KHÁC đang chạy (để hiện chip và nhảy sang). */
export function otherRunningProjects(projects: ProjectSummary[], currentId: string | null | undefined): ProjectSummary[] {
  return projects.filter((p) => p.busy && p.id !== currentId)
}
