import assert from 'node:assert/strict'
import { test } from 'node:test'
import { asList, channelNotice, flowState, flowText, knownCredits, median, networkView, pushSample, runningTasks } from './topbarLogic.ts'

test('trung vị 3 lần đo: một lần giật không làm số nhảy', () => {
  let h: (number | null)[] = []
  for (const s of [70, 75, 900]) h = pushSample(h, s)
  assert.equal(networkView(h, true, true).ms, 75)
  assert.deepEqual(pushSample([1, 2, 3], 4), [2, 3, 4])
  assert.equal(median([]), null)
  assert.equal(median([10, 20]), 15)
})

test('mức mạng và số vạch', () => {
  const at = (ms: number) => networkView([ms, ms, ms], true, true)
  assert.deepEqual([at(149).level, at(150).level, at(399).level, at(400).level], ['good', 'fair', 'fair', 'poor'])
  assert.deepEqual([at(10).bars, at(200).bars, at(900).bars], [3, 2, 1])
  assert.equal(at(12).text, '12 ms')
})

test('rớt một lần chưa báo mất mạng; mất mạng khác với chỉ không tới được Flow', () => {
  assert.equal(networkView([80, 80, null], true, true).level, 'good')
  assert.equal(networkView([80, null, null], true, false).text, 'Mất mạng')
  assert.equal(networkView([80, null, null], true, true).text, 'Không tới được Flow')
  assert.equal(networkView([80, 80, 80], false, true).level, 'offline')
  assert.equal(networkView([], true, true).level, 'checking')
})

test('không hỏi được máy chủ khác với Flow chưa kết nối', () => {
  const st = (bridge_running: boolean, connected: boolean) => ({ bridge_running, extension: { connected } }) as never
  assert.equal(flowState(null, false), 'checking')
  assert.equal(flowState(st(true, true), true), 'unknown')
  assert.equal(flowState(st(true, true), false), 'ready')
  assert.equal(flowState(st(true, false), false), 'off')
})

test('credit: 0 nghĩa là chưa đọc được, không hiện "0 credit"; nhiều tài khoản thì không đoán', () => {
  const acc = (credits: number | null) => ({ email: 'a', tier: '', credits, has_token: true, session_valid: true, last_updated: null })
  assert.equal(knownCredits([acc(0)] as never), null)
  assert.equal(knownCredits([acc(null)] as never), null)
  assert.equal(knownCredits([acc(1240)] as never), 1240)
  assert.equal(knownCredits([acc(10), acc(20)] as never), null)
  assert.equal(flowText('ready', 1240), 'Flow 1.240 credit')
  assert.equal(flowText('ready', null), 'Flow sẵn sàng')
  assert.equal(flowText('off', 1240), 'Flow chưa kết nối')
})

test('việc đang chạy: gộp 3 nguồn, rút gọn prompt, không cắt đôi emoji', () => {
  const now = Date.parse('2026-12-07T10:05:00Z')
  const tasks = runningTasks(
    [{ job_id: 'j1', status: 'generating', prompt: `${'👗'.repeat(80)}\n xuống dòng`, created_at: '2026-12-07T10:02:00Z' } as never],
    [{ project_id: 'p', elapsed_seconds: 20 }],
    2,
    now,
  )
  assert.deepEqual(tasks.map((x) => x.page), ['Veo Studio', 'Muse Studio', 'Canvas AI'])
  assert.equal([...tasks[0].title].length, 60)
  assert.equal(tasks[0].detail, 'Flow đang tạo, 3 phút')
  assert.deepEqual(runningTasks([], [], 0, now), [])
})

test('dữ liệu thiếu / sai dạng không làm sập thanh đầu', () => {
  assert.deepEqual(asList({ detail: 'lỗi' }), [])
  assert.deepEqual(asList([null, 'x', { a: 1 }]), [{ a: 1 }])
  assert.equal(runningTasks([{ job_id: 'j', status: 'la' } as never], [], 0, 0)[0].title, 'Video Flow')
  assert.equal(flowState({ bridge_running: true } as never, false), 'off')
})

test('nhãn kênh khớp chữ của Dashboard', () => {
  const s = (unposted_count: number, warning_count: number, total_channels = 5) => ({ date: '', total_channels, unposted_count, warning_count, healthy_count: 0, channels: [] })
  assert.equal(channelNotice(s(2, 1))?.text, '2 kênh chưa có bài')
  assert.equal(channelNotice(s(0, 1))?.tone, 'warn')
  assert.equal(channelNotice(s(0, 0))?.tone, 'ok')
  assert.equal(channelNotice(s(0, 0, 0)), null)
  assert.equal(channelNotice(null), null)
})
