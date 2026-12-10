import assert from 'node:assert/strict'
import test from 'node:test'

import {
  accountChatTag,
  accountHasChat,
  accountsNotice,
  analyzeSegmentDialogue,
  buildQuoteSummary,
  countSyllables,
  formatFileSize,
  loadedAccounts,
  otherRunningProjects,
  pageView,
  pickDefaultPreview,
  quoteBlocker,
  sendHint,
  switchAccountConfirm,
  usesSeveralAccounts,
  segmentSendBlocker,
  segmentStatusLabel,
} from '../services/studioLogic.ts'
import type { MuseStudioProject, ProjectSummary, SegmentVersion, StudioSegment, StudioTurn, TurnOutput } from '../studioTypes.ts'

function version(id: string, n: number, seq: number, dur = 10): SegmentVersion {
  return { id, version: n, seq, duration_sec: dur, turn_id: 't', local_path: '', filename: `${id}.mp4`, preview_url: '',
    sandbox_path: '', file_size: 0, message_id: `m-${id}`, created_at: '' }
}

function seg(id: string, index: number, versions: SegmentVersion[] = []): StudioSegment {
  return { id, index, title: `Đoạn ${index}`, duration_sec: 10, prompt: 'x', versions,
    active_version_id: versions.length ? versions[versions.length - 1].id : null }
}

function project(over: Partial<MuseStudioProject> = {}): MuseStudioProject {
  return {
    id: 'ms_1', title: 'A', created_at: '', updated_at: '', idea: '', style_note: '', segment_seconds: 10, target_segments: 3,
    reference_media: [], bible: '', plan_warning: null, segments: [], merged_videos: [], turns: [], active_progress: null,
    muse_binding: { account_id: 'acc_1', account_label: 'Muse chính', session_id: null, session_title: '', last_synced_seq: 0 },
    ...over,
  }
}

const ACCOUNTS = [{ id: 'acc_1', label: 'Muse chính', status: 'active', busy: false }]

test('countSyllables đếm tiếng Việt, bỏ dấu câu', () => {
  assert.equal(countSyllables('Dạo này áp lực quá!'), 5)
  assert.equal(countSyllables('  …  '), 0)
})

test('analyzeSegmentDialogue: theo từng mốc, cảnh báo khi vượt 3.5 âm tiết/giây', () => {
  const prompt = [
    '[00–05s]', 'Mèo Trắng (mệt): “Dạo này áp lực quá.”',
    '[05–06s]', 'Mèo Vàng quay sang.',
    '[06–10s]', 'Mèo Vàng: “Thì nghỉ một bữa đi, đi chơi với tao một hôm cho khuây khỏa nào mày ơi.”',
  ].join('\n')
  const r = analyzeSegmentDialogue(prompt, 10)
  assert.equal(r.beats.length, 2)
  assert.deepEqual(r.beats.map((b) => [b.start, b.end, b.syllables]), [[0, 5, 5], [6, 10, 17]])
  assert.equal(r.beats[0].level, 'ok')
  assert.equal(r.beats[1].level, 'over') // 17/4 = 4.25
  assert.equal(r.level, 'over')
})

test('analyzeSegmentDialogue: không có mốc thì tính cả đoạn; thoại vừa ngưỡng là "tight"', () => {
  const words = (n: number) => Array(n).fill('ba').join(' ')
  const r = analyzeSegmentDialogue(`A nói: "${words(32)}"`, 10) // 3.2/giây: sát ngưỡng 3.5
  assert.equal(r.totalSyllables, 32)
  assert.equal(r.level, 'tight')
  assert.equal(analyzeSegmentDialogue(`A nói: "${words(28)}"`, 10).level, 'ok')
  assert.equal(analyzeSegmentDialogue(`A nói: "${words(36)}"`, 10).level, 'over')
  assert.equal(analyzeSegmentDialogue('Không có thoại.', 10).level, 'ok')
})

test('pickDefaultPreview: ưu tiên bản gộp mới nhất, rồi clip của đoạn mới nhất', () => {
  assert.equal(pickDefaultPreview(project()), null)
  const p = project({ segments: [seg('s1', 1, [version('a', 1, 12)]), seg('s2', 2, [version('b', 1, 20)])] })
  assert.deepEqual(pickDefaultPreview(p), { kind: 'segment', segmentId: 's2', versionId: 'b' })
  const merged = { ...version('g1', 1, 30, 30), label: 'Bản gộp' }
  const merged2 = { ...version('g2', 1, 40, 30), label: 'Bản gộp' }
  assert.deepEqual(pickDefaultPreview({ ...p, merged_videos: [merged, merged2] }), { kind: 'merged', id: 'g2' })
})

test('segmentSendBlocker: tài khoản ghim, hết phiên, lượt đang chờ, prompt trống', () => {
  assert.equal(segmentSendBlocker(project(), ACCOUNTS, 'x'), null)
  assert.match(segmentSendBlocker(project({ muse_binding: { ...project().muse_binding, account_id: '' } }), ACCOUNTS)!, /Chọn tài khoản/)
  assert.match(segmentSendBlocker(project(), [], 'x')!, /không còn/)
  assert.match(segmentSendBlocker(project(), [{ ...ACCOUNTS[0], status: 'error' }], 'x')!, /hết phiên/)
  const waiting = { id: 't', status: 'waiting' } as StudioTurn
  assert.match(segmentSendBlocker(project({ turns: [waiting] }), ACCOUNTS, 'x')!, /Đang chờ/)
  assert.match(segmentSendBlocker(project({ active_progress: { job: 'sync', message: '', elapsed_seconds: 1 } }), ACCOUNTS)!, /Đang chờ/)
  assert.match(segmentSendBlocker(project(), ACCOUNTS, '  ')!, /trống/)
  // lượt bị ngắt không chặn gửi (giao diện chỉ cảnh báo)
  assert.equal(segmentSendBlocker(project({ turns: [{ id: 't', status: 'interrupted' } as StudioTurn] }), ACCOUNTS, 'x'), null)
})

test('buildQuoteSummary + segmentStatusLabel', () => {
  const v1 = version('o1', 1, 10, 10.14)
  const p = project({ segments: [seg('s1', 1), seg('s3', 3, [v1])] })
  const out = { ...v1, role: 'segment', assigned_segment_id: 's3' } as TurnOutput
  assert.equal(buildQuoteSummary(p, out), '↪ Đang sửa Đoạn 3 · v1 (10.1s)')
  const merged = { ...version('g', 1, 11, 30.2), label: '' }
  assert.equal(buildQuoteSummary({ ...p, merged_videos: [merged] }, { ...merged, role: 'merged', assigned_segment_id: null }),
    '↪ Đang sửa Bản gộp (30.2s)')
  assert.equal(segmentStatusLabel(p, p.segments[0]), 'Chưa gửi')
  assert.equal(segmentStatusLabel(p, p.segments[1]), 'Đã có v1 ✓')
  const running = { ...p, turns: [{ id: 't', status: 'waiting', segment_id: 's1', target_segment_id: null } as StudioTurn] }
  assert.equal(segmentStatusLabel(running, p.segments[0]), 'Đang tạo…')
})

test('tài khoản Muse: lỗi tải KHÁC danh sách rỗng (không báo nhầm "chưa có tài khoản")', () => {
  const err = { state: 'error', message: 'HTTP 500' } as const
  assert.equal(loadedAccounts(err), null)
  assert.deepEqual(accountsNotice(err), { kind: 'error', text: 'Không tải được danh sách tài khoản Muse: HTTP 500' })
  assert.doesNotMatch(JSON.stringify(accountsNotice(err)), /Chưa có tài khoản/)
  assert.deepEqual(accountsNotice({ state: 'loading' }), { kind: 'none' })
  assert.equal(accountsNotice({ state: 'ok', accounts: [] }).kind, 'empty')
  assert.deepEqual(accountsNotice({ state: 'ok', accounts: ACCOUNTS }), { kind: 'none' })
  // chưa biết danh sách -> chặn gửi với lời nhắc Thử lại, không nói tài khoản "không còn"
  assert.match(segmentSendBlocker(project(), loadedAccounts(err), 'x')!, /Thử lại/)
})

test('nhiều tài khoản: mỗi tài khoản một chat, xác nhận khi chuyển, chặn trích clip của chat khác', () => {
  const out = { ...version('o1', 1, 10), role: 'segment', assigned_segment_id: 's1' } as TurnOutput
  const t1 = { id: 't1', status: 'done', sent: true, outputs: [out], account_id: 'acc_1', account_label: 'Muse chính',
    session_id: 'sess-1' } as unknown as StudioTurn
  const onAcc1 = project({ turns: [t1], muse_binding: { ...project().muse_binding, session_id: 'sess-1' } })
  assert.equal(accountHasChat(onAcc1, 'acc_1'), true)
  assert.equal(accountChatTag(onAcc1, 'acc_2'), ' · chat mới')
  assert.equal(quoteBlocker(onAcc1, out), null)
  assert.match(switchAccountConfirm(onAcc1, 'acc_2', 'Muse phụ')!, /chưa có chat.*Side Chat MỚI.*Hồ sơ khóa/s)
  assert.equal(switchAccountConfirm(project(), 'acc_2', 'Muse phụ'), null) // chưa có chat nào thì chuyển luôn
  assert.equal(sendHint(project()), 'Gửi lượt đầu: tạo Side Chat mới, kèm ảnh tham chiếu')

  // đã chuyển sang acc_2 (chat acc_1 được cất)
  const onAcc2 = project({
    turns: [t1],
    muse_binding: { account_id: 'acc_2', account_label: 'Muse phụ', session_id: null, session_title: '', last_synced_seq: 0 },
    muse_sessions: [{ account_id: 'acc_1', account_label: 'Muse chính', session_id: 'sess-1', session_title: '', last_synced_seq: 3, updated_at: '' }],
  })
  assert.equal(accountHasChat(onAcc2, 'acc_1'), true)
  assert.equal(accountChatTag(onAcc2, 'acc_1'), ' · đã có chat')
  assert.match(quoteBlocker(onAcc2, out)!, /chat của tài khoản “Muse chính”/)
  assert.match(sendHint(onAcc2), /“Muse phụ” chưa có chat.*Hồ sơ khóa/)
  assert.match(switchAccountConfirm({ ...onAcc2, muse_binding: { ...onAcc2.muse_binding, session_id: 'sess-2' } }, 'acc_1', 'Muse chính')!,
    /Dùng tiếp chat cũ/)
  const t2 = { ...t1, id: 't2', outputs: [], account_id: 'acc_2', session_id: 'sess-2' } as StudioTurn
  assert.equal(usesSeveralAccounts(onAcc2), false)
  assert.equal(usesSeveralAccounts({ ...onAcc2, turns: [t1, t2] }), true)
})

test('otherRunningProjects: chỉ dự án khác đang chạy', () => {
  const s = (id: string, busy: boolean) => ({ id, title: id, busy } as ProjectSummary)
  assert.deepEqual(otherRunningProjects([s('a', true), s('b', true), s('c', false)], 'a').map((p) => p.id), ['b'])
})

test('pageView: đang tải KHÁC chưa có dự án (không báo nhầm "Chưa có dự án nào" lúc mở trang)', () => {
  assert.equal(pageView(null, false, false), 'loading')
  assert.equal(pageView({ projects: [1] }, false, true), 'loading') // đã có danh sách, đang mở dự án
  assert.equal(pageView({ projects: [] }, false, false), 'empty')
  assert.equal(pageView({ projects: [1] }, false, false), 'pick') // mở dự án lỗi: chọn lại, không nói "chưa có"
  assert.equal(pageView({ projects: [1] }, true, false), 'project')
})

test('đa đầu ra: buildQuoteSummary cho ảnh/âm thanh/tệp và formatFileSize', () => {
  const p = project()
  const imgOut = { ...version('i1', 1, 5, 0), role: 'asset', assigned_segment_id: null, media_kind: 'image', label: 'Ảnh dog', filename: 'dog.webp' } as TurnOutput
  const audOut = { ...version('a1', 1, 6, 0), role: 'asset', assigned_segment_id: null, media_kind: 'audio', label: 'bark.mp3', filename: 'bark.mp3' } as TurnOutput
  const fileOut = { ...version('f1', 1, 7, 0), role: 'asset', assigned_segment_id: null, media_kind: 'file', label: 'subs.srt', filename: 'subs.srt' } as TurnOutput
  assert.equal(buildQuoteSummary(p, imgOut), '↪ Đang sửa ảnh “Ảnh dog”')
  assert.equal(buildQuoteSummary(p, audOut), '↪ Trả lời âm thanh “bark.mp3”')
  assert.equal(buildQuoteSummary(p, fileOut), '↪ Trả lời tệp “subs.srt”')
  assert.equal(formatFileSize(512), '512 B')
  assert.equal(formatFileSize(349350), '341 KB')
  assert.equal(formatFileSize(6584216), '6.3 MB')
})
