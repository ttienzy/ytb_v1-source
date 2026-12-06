// Muse Studio (Dự án GPT + Muse) trên Electron thật + backend thử. KHÔNG gửi gì tới Muse / ChatGPT.
// Cần môi trường thử: npm run e2e:up  ->  npm run e2e:muse-studio  ->  npm run e2e:down
//
// Lai: tạo dự án / sửa / tải ảnh tham chiếu đi qua backend thử thật (:8010). Phần tốn tiền được giả bằng page.route:
// tài khoản Muse, GPT lên kịch bản (giả rồi PATCH Bible + đoạn vào backend thật), gửi lượt / đọc lại từ chat
// (lượt, video, bản gộp phủ lên dữ liệu thật). Logic điều phối thật của backend có test HTTP ở
// Backend/tests/test_muse_studio.py.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { WS } from './isolated.mjs'
import { API, CORS, launchApp, mockJson, report } from './harness.mjs'

const t = report()
const clip = join(WS, 'ms-clip-10s.mp4')
const full = join(WS, 'ms-full-30s.mp4')
const ref = join(WS, 'ms-ref.png')
for (const [file, args] of [
  [clip, ['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=10', '-c:v', 'libx264', '-pix_fmt', 'yuv420p']],
  [full, ['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=30', '-c:v', 'libx264', '-pix_fmt', 'yuv420p']],
  [ref, ['-f', 'lavfi', '-i', 'color=c=orange:s=64x64', '-frames:v', '1']],
]) {
  if (!existsSync(file)) spawnSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args, file], { stdio: 'inherit' })
}

const ACCOUNT = { id: 'acc_e2e', label: 'Muse E2E', status: 'active', busy: false }
const ACCOUNT2 = { id: 'acc_e2e2', label: 'Muse Phụ', status: 'active', busy: false }
const LABELS = { [ACCOUNT.id]: ACCOUNT.label, [ACCOUNT2.id]: ACCOUNT2.label }
const PLAN_SEGMENTS = [1, 2, 3].map((i) => ({
  id: `seg_e2e${i}`, index: i, title: `Cảnh ${i}`, duration_sec: 10, active_version_id: null, versions: [],
  prompt: `Thời lượng: 10 giây.\n\n${i === 1 ? 'Thiết lập cảnh mở đầu' : 'Tiếp nối trực tiếp cảnh trước'}.\n\n[00–05s]\nMèo Trắng: “${i === 2 ? 'Dạo này tao áp lực quá trời quá đất luôn mày ơi nghe không hả mày ơi tao muốn nghỉ việc đi chơi xa thật xa' : 'Chào mày'}”\n\n[06–10s]\nMèo Vàng: “Ừ”\n\nÂm thanh: gió.\n\nYêu cầu: Không thay đổi bối cảnh.`,
}))

// ---------------------------------------------------------------- Muse giả (phủ lên dự án thật)
const fake = { binding: {}, sessions: {}, turns: {}, merged: {}, versions: {}, active: {}, progress: {}, sends: [], syncs: [], seq: 10 }
const S = (pid) => {
  if (!fake.turns[pid]) Object.assign(fake, {
    turns: { ...fake.turns, [pid]: [] }, merged: { ...fake.merged, [pid]: [] }, versions: { ...fake.versions, [pid]: {} },
    active: { ...fake.active, [pid]: {} },
  })
  return { turns: fake.turns[pid], merged: fake.merged[pid], versions: fake.versions[pid], active: fake.active[pid] }
}

function overlay(p) {
  if (!p || !p.id) return p
  const s = S(p.id)
  p.muse_binding = fake.binding[p.id] || p.muse_binding
  p.muse_sessions = fake.sessions[p.id] || []
  p.turns = s.turns
  p.merged_videos = s.merged
  for (const seg of p.segments) {
    seg.versions = s.versions[seg.id] || []
    seg.active_version_id = s.active[seg.id] || null
  }
  p.active_progress = fake.progress[p.id] || null
  return p
}

function media(file, seconds, msg) {
  fake.seq += 1
  return { id: `out_${fake.seq}`, turn_id: '', local_path: `C:\\fake\\${file}`, filename: file,
    preview_url: `/api/ai/muse/stream?file=${file}`, sandbox_path: `sandbox://workspace/${file}`, duration_sec: seconds,
    file_size: 1024 * 1024, message_id: msg, seq: fake.seq, created_at: new Date().toISOString() }
}

function finishTurn(pid, turn) {
  const s = S(pid)
  const addClip = (segId, file, msg) => {
    const out = { ...media(file, 10.1, msg), turn_id: turn.id, role: 'segment', assigned_segment_id: segId }
    const list = (s.versions[segId] = s.versions[segId] || [])
    list.push({ ...out, version: list.length + 1 })
    s.active[segId] = out.id
    turn.outputs.push(out)
  }
  const reply = (text) => {
    fake.seq += 1
    turn.replies.push({ seq: fake.seq, message_id: `r-${fake.seq}`, text })
  }
  if (turn.kind === 'segment') {
    const idx = PLAN_SEGMENTS.findIndex((x) => x.id === turn.segment_id) + 1
    if (idx === 3) {
      reply('Đoạn 3 xong rồi — mình ráp luôn cả 3 đoạn thành bản hoàn chỉnh.')
      addClip(turn.segment_id, 'seg3.mp4', 'm-seg3')
      reply('Ánh sáng đoạn này hơi sáng hơn hoàng hôn so với 2 đoạn trước.')
      const out = { ...media('full.mp4', 30.2, 'm-full'), turn_id: turn.id, role: 'merged', assigned_segment_id: null }
      s.merged.push({ ...out, label: 'Bản gộp sau Đoạn 3' })
      turn.outputs.push(out)
    } else {
      reply(`Xong đoạn ${idx}.`)
      addClip(turn.segment_id, `seg${idx}.mp4`, `m-seg${idx}`)
    }
  } else if (turn.kind === 'edit') {
    reply('Mình đã chỉnh ánh sáng ấm hơn.')
    addClip(turn.target_segment_id, 'seg3_v2.mp4', 'm-seg3v2')
  } else {
    reply('Đã nhận.')
  }
  turn.status = 'done'
  turn.finished_at = new Date().toISOString()
  fake.progress[pid] = null
}

async function realFetch(route, overrides = {}) {
  const resp = await route.fetch(overrides)
  return { status: resp.status(), body: await resp.json().catch(() => ({})) }
}

async function handleStudio(route) {
  const req = route.request()
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS })
  const url = new URL(req.url())
  const path = url.pathname.replace(/^\/api\/muse-studio/, '')
  // file ảnh tham chiếu + tải lên: đi thẳng backend thật (route.fetch làm rơi body multipart -> file rỗng)
  if (path.startsWith('/refs/') || path.endsWith('/refs/upload')) return route.continue()
  const method = req.method()
  const m = path.match(/^\/projects\/([^/]+)(\/.*)?$/)
  const pid = m?.[1]
  const sub = m?.[2] || ''

  if (path === '/projects' && method === 'POST') {
    const body = req.postDataJSON()
    const r = await realFetch(route, { postData: JSON.stringify({ ...body, account_id: '' }) })
    if (r.status < 300) fake.binding[r.body.id] = { account_id: body.account_id, account_label: body.account_id ? ACCOUNT.label : '', session_id: null, session_title: '', last_synced_seq: 0 }
    return mockJson(route, overlay(r.body), r.status)
  }
  if (path === '/projects' && method === 'GET') {
    const r = await realFetch(route)
    for (const s of r.body.projects || []) {
      const b = fake.binding[s.id]
      if (b) Object.assign(s, { account_id: b.account_id, account_label: b.account_label, has_session: Boolean(b.session_id),
        session_count: Number(Boolean(b.session_id)) + (fake.sessions[s.id] || []).length })
      s.busy = Boolean(fake.progress[s.id])
    }
    r.body.gpt_pool = { total: 1, free: 1, busy: 0, cooldown: 0 }
    return mockJson(route, r.body, r.status)
  }
  if (sub === '/plan') {
    await new Promise((res) => setTimeout(res, 400))
    const patch = await fetch(`${API}/api/muse-studio/projects/${pid}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ bible: 'Nhân vật: Mèo Trắng (trái, giọng trầm), Mèo Vàng (phải, giọng lanh lảnh).\nBối cảnh & ánh sáng: sân thượng hoàng hôn.', segments: PLAN_SEGMENTS }),
    })
    return mockJson(route, { project: overlay(await patch.json()), account_label: 'gpt@e2e', warning: null })
  }
  if (sub === '/send-turn') {
    const body = req.postDataJSON()
    fake.sends.push(body)
    const b = fake.binding[pid]
    b.session_id = b.session_id || `sess-${b.account_id}`
    b.session_title = b.session_title || 'CreatorFlow · E2E'
    const seg = PLAN_SEGMENTS.find((x) => x.id === body.segment_id)
    const turn = {
      id: `turn_${fake.sends.length}`, kind: body.kind, segment_id: body.segment_id ?? null, target_segment_id: body.target_segment_id ?? null,
      in_reply_to_message_id: body.in_reply_to_message_id ?? null, in_reply_to_label: body.in_reply_to_label ?? null,
      prompt: body.prompt || seg?.prompt || '', attachments: [], status: 'waiting', sent: true, baseline_seq: fake.seq, last_seq: fake.seq,
      replies: [], outputs: [], error: null, created_at: new Date().toISOString(), finished_at: null,
      account_id: b.account_id, account_label: b.account_label, session_id: b.session_id,
    }
    S(pid).turns.push(turn)
    fake.progress[pid] = { job: turn.id, message: 'Đã gửi — đang chờ Muse tạo video…', elapsed_seconds: 0 }
    setTimeout(() => finishTurn(pid, turn), 2500)
    const r = await fetch(`${API}/api/muse-studio/projects/${pid}`)
    return mockJson(route, { turn_id: turn.id, project: overlay(await r.json()) }, 202)
  }
  if (sub === '/sync-chat') {
    fake.syncs.push(req.postDataJSON())
    const r = await fetch(`${API}/api/muse-studio/projects/${pid}`)
    return mockJson(route, { project: overlay(await r.json()) }, 202)
  }
  if (method === 'PATCH' && sub === '') {
    const body = req.postDataJSON()
    if ('account_id' in body) {
      // như backend _switch_account: cất chat của tài khoản cũ, lấy lại chat cũ của tài khoản mới nếu có
      const cur = fake.binding[pid]
      const keep = (fake.sessions[pid] || []).filter((x) => x.account_id !== cur.account_id && x.account_id !== body.account_id)
      if (cur.session_id) keep.push({ ...cur, updated_at: '' })
      const saved = (fake.sessions[pid] || []).find((x) => x.account_id === body.account_id)
      fake.sessions[pid] = keep
      fake.binding[pid] = saved ? { ...saved } : { account_id: body.account_id, account_label: LABELS[body.account_id] || '',
        session_id: null, session_title: '', last_synced_seq: 0 }
      delete body.account_id
    }
    const r = await realFetch(route, { postData: JSON.stringify(body) })
    return mockJson(route, overlay(r.body), r.status)
  }
  // GET dự án, open, refs/upload, …: backend thật + phủ dữ liệu Muse giả
  const r = await realFetch(route)
  return mockJson(route, sub.startsWith('/refs') ? r.body : overlay(r.body), r.status)
}

// ---------------------------------------------------------------- kịch bản
const { app, page, jsErrors, shot } = await launchApp({ name: 'muse-studio' })
try {
  // Lúc mở trang, danh sách tài khoản lỗi 500 (vd. backend đang khởi động lại): trang KHÔNG được kết luận "chưa có tài khoản".
  let accountCalls = 0
  let accountsDown = false
  let accountsDelayMs = 0
  await page.route('**/api/settings/muse/accounts', async (route) => {
    if (route.request().method() !== 'GET') return mockJson(route, {})
    accountCalls += 1
    if (accountsDelayMs) await new Promise((r) => setTimeout(r, accountsDelayMs))
    if (accountsDown) return mockJson(route, { detail: 'backend đang khởi động' }, 500)
    return mockJson(route, { accounts: [ACCOUNT, ACCOUNT2] })
  })
  await page.route('**/api/settings/muse/status*', (route) =>
    mockJson(route, { is_connected: true, last_checked_at: '', message: 'ok', account_id: ACCOUNT.id, account_label: ACCOUNT.label }))
  await page.route('**/api/ai/muse/stream*', (route) => {
    const file = new URL(route.request().url()).searchParams.get('file') || ''
    return route.fulfill({ status: 200, headers: CORS, contentType: 'video/mp4', path: file.startsWith('full') ? full : clip })
  })
  await page.route('**/api/muse-studio/**', handleStudio)

  await page.waitForLoadState('domcontentloaded')
  accountsDown = true
  await page.getByText('Muse Studio', { exact: true }).first().click()
  await page.locator('.ms-page').waitFor({ timeout: 20000 })
  const banner = page.locator('.ms-warn, .ms-error').first()
  await banner.waitFor({ timeout: 15000 })
  const bannerText = await banner.innerText()
  t.ok('lỗi tải tài khoản không bị báo thành "Chưa có tài khoản Muse"',
    !/Chưa có tài khoản Muse/.test(bannerText) && /Thử lại/.test(bannerText), bannerText.replace(/\s+/g, ' ').slice(0, 120))
  accountsDown = false
  await page.getByRole('button', { name: 'Thử lại' }).click()
  await page.waitForFunction(() => !/Không tải được danh sách tài khoản Muse/.test(document.querySelector('.ms-page')?.textContent || ''), null, { timeout: 15000 }).catch(() => {})
  t.ok('bấm "Thử lại" tải được tài khoản, banner biến mất',
    accountCalls >= 2 && (await page.getByText('Không tải được danh sách tài khoản Muse').count()) === 0 && (await page.getByText('Chưa có tài khoản Muse nào').count()) === 0)
  t.ok('trang Muse Studio mở, không còn giao diện tạo nhanh cũ',
    (await page.getByText('Khởi tạo video với Muse Spark').count()) === 0 && (await page.getByText('Thư viện video đã tạo').count()) === 0)

  // Tạo dự án
  await page.getByRole('button', { name: /Dự án mới/ }).first().click()
  const title = `Chuyện 2 con mèo ${Date.now() % 100000}`
  await page.getByRole('dialog').locator('input').fill(title)
  await page.getByRole('dialog').getByRole('button', { name: /^(OK|Tạo)/ }).click()
  // chờ đúng dự án vừa tạo (môi trường thử có thể còn dự án của lần chạy trước)
  await page.waitForFunction(() => {
    const sel = document.querySelector('select[aria-label="Tài khoản Muse của dự án"]')
    return sel && sel.value === 'acc_e2e'
  }, null, { timeout: 15000 })
  const pid = Object.keys(fake.binding).pop()
  const accSelect = page.getByLabel('Tài khoản Muse của dự án')
  t.ok('dự án mới gắn sẵn tài khoản Muse cụ thể (không có "Tự động")',
    (await accSelect.inputValue()) === ACCOUNT.id && !(await accSelect.innerText()).includes('Tự động'))
  t.ok('ô chọn dự án ghi kèm tên tài khoản', (await page.getByLabel('Dự án', { exact: true }).innerText()).includes(`${title} — Muse E2E`))

  // Ảnh tham chiếu (backend thật)
  await page.locator('.ms-section input[type=file]').first().setInputFiles(ref)
  await page.locator('.ms-ref img').first().waitFor({ timeout: 15000 })
  await page.waitForFunction(() => (document.querySelector('.ms-ref img')?.naturalWidth || 0) > 0, null, { timeout: 10000 }).catch(() => {})
  t.ok('tải ảnh tham chiếu qua backend thử + ảnh xem trước hiện được',
    (await page.locator('.ms-ref:not(.add)').count()) === 1 && (await page.locator('.ms-ref img').evaluate((i) => i.naturalWidth)) > 0)

  // GPT lên kịch bản (giả)
  await page.getByLabel('Ý tưởng').fill('Hai con mèo than áp lực trên sân thượng')
  await page.waitForTimeout(1000) // tự lưu sau 800 ms
  await page.getByRole('button', { name: /Nhờ GPT lên kịch bản/ }).click()
  await page.locator('.ms-seg').nth(2).waitFor({ timeout: 15000 })
  // Giao diện gọn: có kịch bản thì form ý tưởng + Hồ sơ khóa thu thành một dòng, chỉ mở đoạn sắp gửi
  t.ok('có kịch bản: form ý tưởng thu thành một dòng tóm tắt',
    (await page.locator('#ms-idea').count()) === 0 && /than áp lực/.test(await page.locator('.ms-summary').first().innerText()))
  t.ok('chỉ mở Đoạn 1 (đoạn đầu chưa có video), các đoạn khác thu gọn',
    (await page.locator('.ms-seg.open').count()) === 1 && (await page.locator('.ms-seg').first().getAttribute('class')).includes('open'))
  await page.getByRole('button', { name: /Hồ sơ khóa/ }).click()
  t.ok('GPT trả Hồ sơ khóa + 3 thẻ Đoạn',
    (await page.locator('textarea[aria-label="Hồ sơ khóa"]').inputValue()).startsWith('Nhân vật: Mèo Trắng') && (await page.locator('.ms-seg').count()) === 3)
  await page.getByRole('button', { name: 'Mở hết' }).click()
  const innerScroll = await page.locator('.ms-split textarea').evaluateAll((els) =>
    els.filter((e) => e.offsetParent && e.scrollHeight > e.clientHeight + 2).map((e) => e.getAttribute('aria-label') || e.id))
  t.ok('ô chữ tự giãn: không ô nào có thanh cuộn riêng', innerScroll.length === 0, innerScroll.join(', '))
  await page.getByRole('button', { name: 'Thu hết' }).click()
  await page.locator('.ms-seg').first().getByRole('button', { name: /Mở Đoạn 1/ }).click()
  await shot('muse-studio-compact')
  const fit = await page.evaluate(() => {
    const wrap = document.querySelector('.content-wrap')
    const composer = document.querySelector('.ms-composer')?.getBoundingClientRect()
    return { pageScroll: wrap ? wrap.scrollHeight - wrap.clientHeight : -1, composerBottom: composer?.bottom ?? 1e9, vh: innerHeight }
  })
  t.ok('trang vừa khít màn hình: không cuộn cả trang, ô chat nằm trong khung nhìn',
    fit.pageScroll <= 2 && fit.composerBottom <= fit.vh, JSON.stringify(fit))
  t.ok('ý tưởng đã lưu vào backend trước khi nhờ GPT',
    /than áp lực/.test((await (await fetch(`${API}/api/muse-studio/projects/${pid}`)).json()).idea || ''))
  t.ok('Đoạn 2 có cảnh báo thoại quá dày', /Thoại quá dày/.test(await page.locator('.ms-seg').nth(1).innerText()))

  const sendSeg = async (i) => {
    await page.locator('.ms-seg').nth(i).getByRole('button', { name: /Gửi sang Muse/ }).click()
    await page.locator('.ms-progress').waitFor({ timeout: 10000 })
    await page.locator('.ms-progress').waitFor({ state: 'detached', timeout: 20000 })
  }

  await sendSeg(0)
  t.ok('Đoạn 1: gửi đúng 1 lượt kind=segment', fake.sends.length === 1 && fake.sends[0].kind === 'segment' && fake.sends[0].segment_id === 'seg_e2e1')
  const optText = async (id) => accSelect.locator(`option[value="${id}"]`).innerText()
  t.ok('sau lượt đầu: tài khoản "đã có chat", tài khoản khác "chat mới", có nút Chat mới (không còn khóa tài khoản)',
    /đã có chat/.test(await optText(ACCOUNT.id)) && /chat mới/.test(await optText(ACCOUNT2.id)) &&
    !(await accSelect.isDisabled()) && (await page.getByRole('button', { name: 'Chat mới' }).count()) === 1)
  t.ok('Đoạn 1 có clip v1 trên khung xem', (await page.locator('.ms-video').getAttribute('src'))?.includes('seg1.mp4'))

  await sendSeg(1)
  await sendSeg(2)
  const timeline = await page.locator('.ms-timeline').innerText()
  t.ok('Đoạn 3: cả 2 nhận xét của Muse hiện trên dòng thời gian', /ráp luôn cả 3 đoạn/.test(timeline) && /hơi sáng hơn hoàng hôn/.test(timeline))
  t.ok('bản gộp 30 s tự lên "★ Bản hoàn chỉnh" và khung xem',
    /Bản hoàn chỉnh \(30\.2s\)/.test(await page.locator('.ms-pills').innerText()) && (await page.locator('.ms-video').getAttribute('src'))?.includes('full.mp4'))
  t.ok('video gắn đúng loại: Clip Đoạn 3 + Bản gộp Muse',
    (await page.locator('[data-output-role=segment]', { hasText: 'Clip Đoạn 3' }).count()) === 1 &&
    (await page.locator('[data-output-role=merged]', { hasText: 'Bản gộp Muse' }).count()) === 1)
  t.ok('Đoạn 3: chip "Đã có v1 ✓"', /Đã có v1 ✓/.test(await page.locator('.ms-seg').nth(2).innerText()))

  // Trích clip Đoạn 3 để sửa
  await page.locator('[data-output-role=segment]', { hasText: 'Clip Đoạn 3' }).getByRole('button', { name: /Yêu cầu sửa clip này/ }).click()
  t.ok('thanh trích dẫn: Đang sửa Đoạn 3 · v1', /Đang sửa Đoạn 3 · v1 \(10\.1s\)/.test(await page.locator('.ms-quote').innerText()))
  await page.getByLabel('Tin nhắn gửi Muse').fill('Ánh sáng hoàng hôn ấm hơn')
  await page.getByRole('button', { name: /^Gửi ▶/ }).click()
  await page.locator('.ms-progress').waitFor({ timeout: 10000 })
  await page.locator('.ms-progress').waitFor({ state: 'detached', timeout: 20000 })
  const edit = fake.sends[3]
  t.ok('lượt sửa gửi kèm in_reply_to đúng clip + đúng đoạn',
    edit?.kind === 'edit' && edit.in_reply_to_message_id === 'm-seg3' && edit.target_segment_id === 'seg_e2e3', JSON.stringify(edit || {}).slice(0, 160))
  t.ok('Đoạn 3 có v2', /Đã có v1, v2 ✓/.test(await page.locator('.ms-seg').nth(2).innerText()))

  // Đọc lại từ chat: chỉ gọi /sync-chat
  const before = fake.sends.length
  await page.getByRole('button', { name: /Đọc lại từ chat \(0 lượt\)/ }).click()
  await page.waitForTimeout(800)
  t.ok('"Đọc lại từ chat" gọi /sync-chat, không gọi /send-turn', fake.syncs.length === 1 && fake.sends.length === before)

  // Xoay tài khoản trong dự án: sang tài khoản mới -> hỏi xác nhận, lượt sau mở chat mới; quay lại -> chat cũ
  let dialogMsg = ''
  page.once('dialog', (d) => { dialogMsg = d.message(); void d.accept() })
  await accSelect.selectOption(ACCOUNT2.id)
  await page.waitForFunction(() => document.querySelector('[aria-label="Tài khoản Muse của dự án"]')?.value === 'acc_e2e2')
  t.ok('đổi sang tài khoản chưa có chat: hỏi xác nhận, nói rõ mở Side Chat mới', /chưa có chat.*Side Chat MỚI/s.test(dialogMsg), dialogMsg.slice(0, 120))
  const clip3Quote = page.locator('[data-output-role=segment]', { hasText: 'Clip Đoạn 3' }).first().getByRole('button', { name: /Yêu cầu sửa clip này/ })
  t.ok('đang ở tài khoản khác: không trích được clip của chat cũ (nút tắt, có lý do)',
    (await clip3Quote.isDisabled()) && /chat của tài khoản “Muse E2E”/.test((await clip3Quote.getAttribute('title')) || ''))
  t.ok('nút gửi báo tài khoản mới sẽ mở chat mới',
    /“Muse Phụ” chưa có chat/.test((await page.locator('.ms-seg').first().getByRole('button', { name: /Gửi sang Muse/ }).getAttribute('title')) || ''))
  await sendSeg(0)
  const rotated = fake.sends[fake.sends.length - 1]
  t.ok('lượt gửi sau khi đổi đi vào chat của tài khoản mới', fake.binding[pid].session_id === 'sess-acc_e2e2' && rotated.kind === 'segment')
  t.ok('dòng thời gian ghi tên tài khoản của từng lượt khi dự án dùng nhiều tài khoản',
    (await page.locator('.ms-timeline .ms-chip.merged', { hasText: 'Muse Phụ' }).count()) === 1 &&
    (await page.locator('.ms-timeline .ms-chip.merged', { hasText: 'Muse E2E' }).count()) >= 1)
  page.once('dialog', (d) => { dialogMsg = d.message(); void d.accept() })
  await accSelect.selectOption(ACCOUNT.id)
  await page.waitForFunction(() => document.querySelector('[aria-label="Tài khoản Muse của dự án"]')?.value === 'acc_e2e')
  t.ok('quay lại tài khoản cũ: dùng tiếp chat cũ, trích clip được lại',
    /Dùng tiếp chat cũ/.test(dialogMsg) && fake.binding[pid].session_id === 'sess-acc_e2e' && !(await clip3Quote.isDisabled()))
  t.ok('danh sách dự án ghi "· 2 chat"', /· 2 chat/.test(await page.getByLabel('Dự án', { exact: true }).innerText()))

  // Song song: dự án B đang chạy thì A vẫn làm việc được, chip "Đang chạy" nhảy sang B
  const titleB = `Song song ${Date.now() % 100000}`
  await page.getByRole('button', { name: /Dự án mới/ }).first().click()
  await page.getByRole('dialog').locator('input').fill(titleB)
  await page.getByRole('dialog').getByRole('button', { name: /^(OK|Tạo)/ }).click()
  await page.waitForFunction((tt) => document.querySelector('[aria-label="Dự án"]')?.selectedOptions[0]?.textContent?.includes(tt), titleB)
  const pidB = Object.keys(fake.binding).pop()
  await page.getByLabel('Tin nhắn gửi Muse').fill('Chào Muse')
  await page.getByRole('button', { name: /^Gửi ▶/ }).click()
  await page.locator('.ms-progress').waitFor({ timeout: 10000 })
  await page.getByLabel('Dự án', { exact: true }).selectOption(pid)
  await page.locator('.ms-running').waitFor({ timeout: 8000 })
  t.ok('dự án A hiện chip "Đang chạy" của dự án B và vẫn gửi được', (await page.locator('.ms-running').innerText()).includes(titleB) &&
    !(await page.locator('.ms-seg').first().getByRole('button', { name: /Gửi sang Muse/ }).isDisabled()))
  await page.locator('.ms-running').getByRole('button', { name: new RegExp(titleB) }).click()
  await page.waitForFunction((tt) => document.querySelector('[aria-label="Dự án"]')?.selectedOptions[0]?.textContent?.includes(tt), titleB)
  await page.locator('.ms-progress').waitFor({ state: 'detached', timeout: 20000 })
  t.ok('bấm chip mở dự án B, lượt của B chạy xong', S(pidB).turns.length === 1 && S(pidB).turns[0].status === 'done')
  await page.getByLabel('Dự án', { exact: true }).selectOption(pid)
  await page.locator('.ms-seg').nth(2).waitFor({ timeout: 10000 })

  // F5: dự án + kịch bản còn nguyên từ backend thật. Danh sách tài khoản chậm 3 s (backend dò Chrome từng tài khoản):
  // dự án vẫn phải hiện ngay, và trong lúc tải không được báo nhầm "Chưa có dự án nào" / "Chưa chọn tài khoản".
  accountsDelayMs = 3000
  await page.reload()
  await page.getByText('Muse Studio', { exact: true }).first().click()
  const t0 = Date.now()
  let falseEmpty = ''
  while (Date.now() - t0 < 10000) {
    const txt = await page.locator('.ms-page').innerText().catch(() => '')
    falseEmpty ||= (/Chưa có dự án nào|Chưa chọn tài khoản/.exec(txt) || [''])[0]
    if ((await page.locator('.ms-seg').count()) >= 3) break
    await page.waitForTimeout(40)
  }
  const openMs = Date.now() - t0
  accountsDelayMs = 0
  t.ok('mở trang khi tài khoản về chậm 3 s: dự án hiện ngay (< 1,5 s), không báo nhầm trạng thái rỗng',
    openMs < 1500 && !falseEmpty, `${openMs} ms${falseEmpty ? ` · thấy "${falseEmpty}"` : ''}`)
  await page.locator('.ms-seg').nth(2).waitFor({ timeout: 20000 })
  t.ok('mở lại trang: kịch bản 3 đoạn vẫn còn (backend thật)', (await page.locator('.ms-seg').count()) === 3)
  await page.locator('.ms-out video').first().waitFor({ timeout: 10000 })
  const fit2 = await page.evaluate(() => {
    const wrap = document.querySelector('.content-wrap')
    const tl = document.querySelector('.ms-timeline')
    return { pageScroll: wrap ? wrap.scrollHeight - wrap.clientHeight : -1, timelineH: tl?.clientHeight ?? 0,
      timelineScrolls: tl ? tl.scrollHeight > tl.clientHeight : false }
  })
  t.ok('nhiều video: trang vẫn không cuộn, hội thoại tự cuộn và còn ≥ 220px',
    fit2.pageScroll <= 2 && fit2.timelineScrolls && fit2.timelineH >= 220, JSON.stringify(fit2))
  // Không chồng hình ở mọi chiều cao cửa sổ: video nằm gọn trong khung xem, các khung cột phải không đè nhau
  for (const height of [1000, 860, 760, 700]) {
    await page.setViewportSize({ width: 1500, height })
    await page.waitForTimeout(300)
    const lay = await page.evaluate(() => {
      const r = (sel) => document.querySelector(sel)?.getBoundingClientRect()
      const video = r('.ms-player .ms-video'), player = r('.ms-player'), card = r('.ms-timeline-card'), composer = r('.ms-composer')
      if (!video || !player || !card || !composer) return { missing: true }
      return { videoInPlayer: video.bottom <= player.bottom + 1, playerAboveTimeline: player.bottom <= card.top + 1,
        timelineAboveComposer: card.bottom <= composer.top + 1, timelineH: Math.round(card.height), videoH: Math.round(video.height) }
    })
    t.ok(`cửa sổ cao ${height}px: video không tràn, các khung không đè nhau`,
      !lay.missing && lay.videoInPlayer && lay.playerAboveTimeline && lay.timelineAboveComposer, JSON.stringify(lay))
    if (height === 860) await shot('muse-studio-860')
  }
  await page.setViewportSize({ width: 1500, height: 1000 })
  await shot('muse-studio')
} catch (e) {
  t.ok('kịch bản chạy hết', false, String(e).split('\n')[0])
  await shot('muse-studio-error').catch(() => {})
}
t.ok('không có lỗi JS trên trang', jsErrors().length === 0, jsErrors().slice(0, 3).join(' | '))
await app.close()
t.done()
