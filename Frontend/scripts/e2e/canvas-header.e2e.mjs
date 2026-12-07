// Canvas AI: thanh đầu + giữ dữ liệu khi đổi tab / đổi trang. Flow được giả lập hoàn toàn (page.route), không gửi gì thật.
// Cần: npm run e2e:up
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { launchApp, mockJson, report } from './harness.mjs'
import { FRONT, WS } from './isolated.mjs'

const t = report()

// ---- nguyên liệu thử: 1 ảnh, 1 video 5 giây
const VIDEO = join(WS, 'canvas-header-mau.mp4')
const IMAGE = join(WS, 'canvas-header-anh.png')
const ffmpeg = join(FRONT, 'node_modules', 'ffmpeg-static', 'ffmpeg.exe')
if (!existsSync(VIDEO)) spawnSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=24:duration=5', '-pix_fmt', 'yuv420p', VIDEO])
if (!existsSync(IMAGE)) spawnSync(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'color=c=teal:s=256x256', '-frames:v', '1', IMAGE])

// ---- Flow giả
const flow = { connected: true, backendDown: false, submits: 0, jobStatus: 'generating' }
const project = (name = 'P') => ({ id: 'p1', name, flow_project_id: '11111111-1111-4111-8111-111111111111', is_active: true, created_at: '' })
const job = () => ({
  job_id: 'job-e2e-1', status: flow.jobStatus, progress: 50, current_step: 'Flow đang xử lý (giả lập)', output_files: flow.jobStatus === 'done' ? ['e2e.mp4'] : [], error: null, deduplicated: false,
})
async function mockFlow(page) {
  await page.route(/\/api\/veo\/(status|projects|jobs|upload-video|upload-image|history)/, (r) => {
    const url = r.request().url()
    const method = r.request().method()
    if (method === 'OPTIONS') return mockJson(r, {})
    if (/\/status/.test(url)) return flow.backendDown ? r.abort() : mockJson(r, { bridge_running: true, bridge_port: 1, bridge_uptime_seconds: 1, secret_generated: true, extension: { connected: flow.connected }, accounts: [], captcha_queue_size: 0, total_captcha_solved: 0, last_captcha_at: null })
    if (/\/upload-video/.test(url)) return mockJson(r, { ok: true, media_id: 'media-e2e', project_id: 'p1', filename: 'a.mp4' })
    if (/\/upload-image/.test(url)) return mockJson(r, { file_id: 'f1', file_path: 'C:/e2e/a.png' })
    if (/\/jobs$/.test(url) && method === 'POST') {
      flow.submits += 1
      return mockJson(r, job())
    }
    if (/\/jobs\//.test(url)) return mockJson(r, job())
    if (/\/jobs/.test(url)) return mockJson(r, [])
    if (/\/projects\/active/.test(url)) return mockJson(r, project())
    if (/\/projects/.test(url)) return mockJson(r, method === 'POST' ? project('mới') : [project()])
    return /\/file/.test(url) ? r.abort() : mockJson(r, [])
  })
}

const { app, page, jsErrors, shot } = await launchApp({ name: 'canvas-header', viewport: { width: 1440, height: 860 } })
const nativeDialogs = []
page.on('dialog', (d) => {
  nativeDialogs.push(d.message())
  d.dismiss().catch(() => {})
})
const nav = async (label) => {
  await page.locator('.sidebar, aside, nav').getByText(label, { exact: true }).first().click()
  await page.waitForTimeout(700)
}
const tab = async (name) => {
  await page.getByRole('tab', { name: new RegExp(name) }).click()
  await page.waitForTimeout(900)
}
const selectedTab = () => page.locator('[role=tab][aria-selected=true]').innerText()
const productImages = () => page.locator('.react-flow__node-productAssets img').count()
const motionNode = (cls) => page.locator(`#rf-motion-flow .react-flow__node-${cls}`)
const primary = page.locator('.wfh .wfh-btn.is-primary')

try {
  await page.waitForLoadState('domcontentloaded')
  await mockFlow(page)
  await page.reload()
  await page.waitForTimeout(1000)
  await nav('Canvas AI')
  await page.waitForSelector('.wfh')

  // ---- thanh đầu: nút chính luôn trong màn hình, ở mọi tab và mọi bề rộng app cho phép
  for (const width of [1920, 1440, 1280, 1100, 960]) {
    await page.setViewportSize({ width, height: 800 })
    for (const name of ['Kịch Bản', 'Motion', 'Muse']) {
      await tab(name)
      const main = name === 'Muse' ? page.getByRole('button', { name: /Thêm node/ }) : primary
      const box = await main.boundingBox()
      const header = await page.locator('.wfh').boundingBox()
      t.ok(`${width}px, tab ${name}: nút chính nằm trọn trong màn hình`, !!box && box.x >= header.x && box.x + box.width <= width, box ? `mép phải ${Math.round(box.x + box.width)}` : 'không thấy nút')
    }
    await tab('Motion')
    await shot(`canvas-${width}`)
  }
  await page.setViewportSize({ width: 1440, height: 860 })
  t.ok('Motion chỉ còn 1 thanh đầu, không còn cột trái', (await page.locator('.mf-subbar, .mf-palette').count()) === 0)

  // ---- trạng thái Flow
  const flowPill = page.locator('.wfh-flow')
  t.ok('Flow sẵn sàng', /is-ready/.test(await flowPill.getAttribute('class')))

  // ---- tab: bàn phím
  await page.getByRole('tab', { name: /Motion/ }).focus()
  await page.keyboard.press('ArrowLeft')
  t.ok('mũi tên chuyển tab', /Kịch Bản/.test(await selectedTab()), await selectedTab())
  await page.waitForTimeout(700)

  // ---- Kịch Bản Liên Hoàn giữ dữ liệu khi sang trang khác
  t.ok('node Gemini báo đúng: đã nối dây, thiếu ảnh', /Chưa có ảnh sản phẩm/.test(await page.locator('.react-flow__node-geminiAnalysis').innerText()))
  t.ok('nút chính nói đúng việc', (await primary.innerText()).includes('Phân tích và viết kịch bản'), await primary.innerText())
  await page.locator('.react-flow__node-productAssets input[type=file]').first().setInputFiles(IMAGE)
  await page.waitForFunction(() => document.querySelectorAll('.react-flow__node-productAssets img').length > 0, null, { timeout: 8000 })
  await shot('canvas-chain')
  await nav('Voices')
  await nav('Canvas AI')
  t.ok('sang trang khác rồi quay lại: ảnh sản phẩm còn nguyên', (await productImages()) === 1, `${await productImages()} ảnh`)

  // ---- làm lại từ đầu: hỏi trước, Hủy thì không mất gì
  const more = page.locator('.wfh').getByRole('button', { name: 'Thêm thao tác' })
  await more.click()
  await page.keyboard.press('Escape')
  t.ok('Esc đóng menu ⋯', (await page.locator('.wfh-menu-list').count()) === 0)
  await more.click()
  await page.getByRole('menuitem', { name: 'Làm lại từ đầu' }).click()
  const ask = page.getByRole('alertdialog')
  await ask.waitFor()
  await shot('canvas-confirm')
  await page.keyboard.press('Enter') // nút đang chọn sẵn là Hủy
  await page.waitForTimeout(300)
  t.ok('lỡ bấm Enter: không xóa gì', (await productImages()) === 1 && (await ask.count()) === 0)
  await more.click()
  await page.getByRole('menuitem', { name: 'Làm lại từ đầu' }).click()
  await ask.getByRole('button', { name: 'Xóa và làm lại' }).click()
  await page.waitForTimeout(900)
  t.ok('xác nhận thì mới xóa', (await productImages()) === 0)
  await page.waitForTimeout(1500)
  t.ok('làm lại từ đầu: chỉ thị mặc định của ChatGPT vẫn còn', (await page.locator('.react-flow__node-gptScript textarea').first().inputValue()).length > 20)

  // ---- Motion: thiếu nguyên liệu thì bấm vào nút vẫn biết thiếu gì, không gửi job
  await tab('Motion')
  await primary.click()
  await page.waitForTimeout(400)
  t.ok('Motion thiếu nguyên liệu: bấm thì báo lý do, không gửi job', /Thiếu Video/.test(await page.locator('.mf-toast').innerText()) && flow.submits === 0, await page.locator('.mf-toast').innerText())

  // ---- Motion: nạp nguyên liệu, đổi tab, vẫn còn
  await motionNode('motionRefGroup').locator('input[type=file]').first().waitFor({ state: 'attached' })
  const inputs = motionNode('motionRefGroup').locator('input[type=file]')
  const accepts = await inputs.evaluateAll((els) => els.map((e) => e.accept))
  await inputs.nth(accepts.findIndex((a) => a.includes('video'))).setInputFiles(VIDEO)
  await page.waitForTimeout(1500)
  // Ô Nhân Vật: nút “Tải lên” mở hộp chọn file
  const [chooser] = await Promise.all([page.waitForEvent('filechooser', { timeout: 5000 }), motionNode('motionRefGroup').getByText('Tải lên', { exact: true }).first().click()])
  await chooser.setFiles(IMAGE)
  await page.waitForTimeout(800)
  const hasMotionVideo = () => motionNode('motionRefGroup').innerText().then((x) => x.includes('canvas-header-mau'))
  t.ok('Motion: đã nạp video mẫu', await hasMotionVideo())
  await tab('Muse')
  await tab('Motion')
  t.ok('đổi tab rồi quay lại: video mẫu còn nguyên', await hasMotionVideo())

  // ---- phím Delete ở trang khác không xóa node đang ẩn
  const nodesBefore = await page.locator('#rf-motion-flow .react-flow__node').count()
  await motionNode('motionRefGroup').click({ position: { x: 120, y: 14 } })
  await page.waitForTimeout(300)
  const selected = await page.locator('#rf-motion-flow .react-flow__node.selected').count()
  await nav('Voices')
  await page.locator('body').press('Delete')
  await page.locator('body').press('Backspace')
  await nav('Canvas AI')
  const nodesAfter = await page.locator('#rf-motion-flow .react-flow__node').count()
  t.ok('bấm Delete ở trang khác: node Motion đang ẩn không bị xóa', selected > 0 && nodesAfter === nodesBefore, `chọn ${selected}, ${nodesBefore} -> ${nodesAfter} node`)

  // ---- Motion: chạy, rời đi, quay lại: vẫn đang chạy, chỉ 1 job
  const ready = (await primary.getAttribute('data-blocked')) === 'false'
  t.ok('Motion đủ điều kiện chạy', ready, (await primary.getAttribute('title')) ?? '')
  if (ready) {
    t.ok('nút chạy ghi số credit ước tính', /credit/.test(await primary.innerText()), await primary.innerText())
    await primary.click()
    for (let i = 0; i < 40 && flow.submits === 0; i++) await page.waitForTimeout(250)
    t.ok('đã gửi 1 job (giả lập)', flow.submits === 1, `${flow.submits} job`)
    await tab('Kịch Bản')
    t.ok('tab khác: tab Motion có chấm đang chạy', (await page.getByRole('tab', { name: /Motion/ }).locator('.is-running').count()) === 1)
    await shot('canvas-running')
    await nav('Voices')
    await page.waitForTimeout(3500)
    await nav('Canvas AI')
    await tab('Motion')
    t.ok('quay lại: vẫn đang chạy, nút bị khóa, không gửi thêm job', (await primary.isDisabled()) && flow.submits === 1, `${flow.submits} job`)
    flow.jobStatus = 'done'
    await nav('Voices')
    await page.waitForTimeout(6000)
    await nav('Canvas AI')
    t.ok('job xong lúc ở trang khác: kết quả vẫn về đúng chỗ', !(await primary.isDisabled()) && flow.submits === 1 && (await motionNode('motionOutput').locator('video').count()) > 0)
    await shot('canvas-done')
    await page.keyboard.press('Escape') // app tự mở cửa sổ so sánh khi tạo xong
    await page.waitForTimeout(600)
  }

  // ---- Thư viện, menu Thêm node
  await page.locator('.wfh').getByRole('button', { name: 'Thư viện' }).click()
  await page.getByRole('menuitem', { name: /Thư Viện Ảnh/ }).click()
  await page.waitForTimeout(800)
  t.ok('mở Thư Viện Ảnh từ menu Thư viện', await page.getByText('Thư Viện Ảnh').first().isVisible())
  await page.keyboard.press('Escape')
  await tab('Muse')
  await page.getByRole('button', { name: /Thêm node/ }).click()
  await shot('canvas-muse-menu')
  t.ok('menu Thêm node mở từ thanh đầu', await page.locator('.mc-addmenu').isVisible())
  await page.keyboard.press('Escape')
  t.ok('Esc đóng menu Thêm node', (await page.locator('.mc-addmenu').count()) === 0)

  // ---- nhớ tab sau khi mở lại app; Flow mất kết nối / không hỏi được là hai trạng thái
  flow.connected = false
  await page.reload()
  await page.waitForTimeout(1200)
  await nav('Canvas AI')
  await page.waitForSelector('.wfh')
  await page.waitForTimeout(1000)
  t.ok('mở lại app: về đúng tab cuối', /Muse/.test(await selectedTab()), await selectedTab())
  t.ok('Flow mất kết nối: báo đỏ', (await flowPill.innerText()) === 'Flow chưa kết nối', await flowPill.innerText())
  await flowPill.click()
  await page.waitForTimeout(900)
  t.ok('bấm vào thì mở hướng dẫn cách sửa', await page.getByText(/Extension Flow chưa kết nối/).first().isVisible())
  flow.backendDown = true
  await page.reload()
  await page.waitForTimeout(1200)
  await nav('Canvas AI')
  await page.waitForTimeout(1500)
  t.ok('không hỏi được trạng thái: không báo nhầm là Flow hỏng', (await flowPill.innerText()) === 'Chưa rõ trạng thái Flow', await flowPill.innerText())
} catch (e) {
  t.ok('kịch bản chạy hết', false, String(e).split('\n').slice(0, 2).join(' '))
  await shot('canvas-error').catch(() => {})
}
t.ok('không bật hộp thoại mặc định của trình duyệt', nativeDialogs.length === 0, nativeDialogs.join(' | '))
t.ok('không có lỗi JS trên trang', jsErrors().length === 0, jsErrors().slice(0, 3).join(' | '))
await app.close()
t.done()
