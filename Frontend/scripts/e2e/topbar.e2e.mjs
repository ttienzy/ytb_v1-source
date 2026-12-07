// Thanh đầu app: việc đang chạy, Flow + credit, độ trễ mạng, nhãn kênh. API và phép đo mạng được giả lập.
// Dùng tiến trình chính của Electron đã build: npm run build && npm run e2e:up
import { launchApp, mockJson, report } from './harness.mjs'

const t = report()
const state = { connected: true, down: false, accounts: [], jobs: [], muse: [], refreshes: 0 }
const account = (email, credits) => ({ email, tier: 'pro', credits, has_token: true, session_valid: true, last_updated: null })
const job = (id, prompt) => ({ job_id: id, status: 'generating', prompt, created_at: new Date(Date.now() - 4 * 60000).toISOString(), updated_at: '', output_files: [] })

const { app, page, jsErrors, shot } = await launchApp({ name: 'topbar', viewport: { width: 1440, height: 860 } })
const net = (v) => app.evaluate((_e, value) => { globalThis.__net = value }, v)

try {
  await page.waitForLoadState('domcontentloaded')

  // ---- phép đo thật: handler có trong tiến trình chính, trả số hoặc null
  const real = await page.evaluate(() => window.desktop.probeNetwork(['flow', 'evil.example.com']))
  t.ok('tiến trình chính đo được độ trễ thật, bỏ qua đích lạ', 'flow' in real && !('evil.example.com' in real), JSON.stringify(real))

  await app.evaluate(({ ipcMain }) => {
    globalThis.__net = { flow: 12, muse: 40, internet: 9 }
    ipcMain.removeHandler('network:probe')
    ipcMain.handle('network:probe', (_e, targets) => Object.fromEntries(targets.map((x) => [x, globalThis.__net[x]])))
  })
  await page.route(/\/api\/(veo\/(status|jobs\/active|refresh-credits)|muse-studio\/active|publisher-monitor|ping)/, (r) => {
    const url = r.request().url()
    if (state.down) return r.abort()
    if (/status$/.test(url) && /veo/.test(url)) return mockJson(r, { bridge_running: true, extension: { connected: state.connected }, accounts: state.accounts })
    if (/jobs\/active/.test(url)) return mockJson(r, state.jobs)
    if (/refresh-credits/.test(url)) {
      if (r.request().method() === 'POST') state.refreshes += 1
      return mockJson(r, { ok: true })
    }
    if (/muse-studio/.test(url)) return mockJson(r, { jobs: state.muse })
    if (/calendar/.test(url)) return mockJson(r, { events: [] })
    if (/publisher-monitor/.test(url)) return mockJson(r, { date: '', total_channels: 3, unposted_count: 2, warning_count: 1, healthy_count: 0, channels: [] })
    return mockJson(r, { status: 'ok' })
  })
  const open = async () => {
    await page.reload()
    await page.waitForSelector('.topbar')
    await page.waitForTimeout(1800)
  }
  const bar = page.locator('.topbar')
  const nav = async (label) => {
    await page.locator('.sidebar, aside, nav').getByText(label, { exact: true }).first().click()
    await page.waitForTimeout(900)
  }
  const netChip = bar.getByRole('button', { name: /^Mạng:/ })
  const flowChip = bar.locator('.tb-chip').filter({ has: page.locator('.tb-dot') })

  // ---- bình thường
  state.accounts = [account('a@example.com', 1240)]
  await open()
  t.ok('hiện độ trễ mạng', (await netChip.innerText()) === '12 ms', await netChip.innerText())
  t.ok('mạng tốt: 3 vạch sóng', (await netChip.locator('path[opacity="1"]').count()) === 3)
  t.ok('hiện Flow và credit', (await flowChip.innerText()) === 'Flow 1.240 credit', await flowChip.innerText())
  t.ok('không có việc thì không hiện mục việc đang chạy', (await bar.locator('.is-tasks').count()) === 0)
  t.ok('nhãn kênh một biểu tượng, đúng chữ', (await bar.locator('.is-bad').innerText()) === '2 kênh chưa có bài' && (await bar.locator('.is-bad svg').count()) === 1)
  t.ok('bỏ chữ Workspace', !(await bar.innerText()).includes('Workspace'))
  await netChip.click()
  await page.waitForTimeout(500)
  const panel = bar.getByRole('dialog')
  t.ok('bảng mạng có Flow, Muse, máy chủ nội bộ', /Google Flow\s*12 ms[\s\S]*Meta Muse\s*40 ms[\s\S]*Máy chủ nội bộ\s*\d+ ms/.test(await panel.innerText()), (await panel.innerText()).replace(/\n/g, ' | '))
  await shot('topbar-net')
  await page.keyboard.press('Escape')
  t.ok('Esc đóng bảng', (await panel.count()) === 0)

  // ---- credit 0 = chưa đọc được
  state.accounts = [account('a@example.com', 0)]
  await open()
  t.ok('credit 0 (chưa đọc được) không hiện thành "0 credit"', (await flowChip.innerText()) === 'Flow sẵn sàng', await flowChip.innerText())
  await flowChip.click()
  await bar.getByRole('button', { name: 'Đọc lại số dư' }).click()
  await page.waitForTimeout(500)
  t.ok('đọc lại số dư: gửi đúng 1 yêu cầu', state.refreshes === 1)

  // ---- có việc đang chạy
  state.accounts = [account('a@example.com', 1240)]
  state.jobs = [job('j1', 'Cô gái mặc váy đỏ đi dạo trên phố cổ Hội An lúc hoàng hôn, máy quay lia chậm theo bước chân'), job('j2', 'Cận cảnh túi xách')]
  state.muse = [{ project_id: 'p1', elapsed_seconds: 90 }]
  await open()
  const tasks = bar.locator('.is-tasks')
  t.ok('đếm đủ việc từ Flow và Muse', (await tasks.innerText()).startsWith('3 việc'), await tasks.innerText())
  await tasks.click()
  await shot('topbar-tasks')
  t.ok('liệt kê từng việc', (await panel.locator('li').count()) === 3 && /Flow đang tạo, 4 phút/.test(await panel.innerText()))
  await panel.getByRole('button', { name: 'Mở Muse Studio' }).click()
  await page.waitForTimeout(900)
  t.ok('bấm thì nhảy tới trang, bảng tự đóng', (await page.locator('.tb-title').innerText()) === 'Muse Studio' && (await panel.count()) === 0)
  await flowChip.click()
  t.ok('đang có job Flow: khóa nút đọc lại số dư', await panel.getByRole('button', { name: /Đang có job Flow/ }).isDisabled())
  await page.keyboard.press('Escape')

  // ---- Flow mất kết nối: chỉ tô đỏ ở trang cần Flow
  state.jobs = []
  state.muse = []
  state.connected = false
  await open()
  t.ok('Dashboard: Flow mất kết nối chỉ ghi chữ xám', /is-idle/.test(await flowChip.getAttribute('class')) && (await flowChip.innerText()) === 'Flow chưa kết nối')
  const dashHeight = (await bar.boundingBox()).height
  await nav('Canvas AI')
  t.ok('Canvas AI: tô đỏ', /is-off/.test(await flowChip.getAttribute('class')))
  t.ok('Canvas AI không còn nhãn Flow riêng', (await page.locator('.wfh-flow').count()) === 0)
  await flowChip.click()
  await bar.getByRole('button', { name: 'Xem cách kết nối' }).click()
  await page.waitForTimeout(800)
  t.ok('mở hướng dẫn cách kết nối', await page.getByText(/Extension Flow chưa kết nối/).first().isVisible())
  await page.keyboard.press('F1')
  await nav('Dashboard')
  t.ok('thanh đầu cao như nhau trước và sau khi mở Canvas AI', (await bar.boundingBox()).height === dashHeight, `${dashHeight} -> ${(await bar.boundingBox()).height}`)

  // ---- mạng chậm / không tới Flow / mất mạng
  await net({ flow: 620, muse: 50, internet: 50 })
  await open()
  t.ok('mạng chậm: 1 vạch, tô đỏ', (await netChip.innerText()) === '620 ms' && /is-poor/.test(await netChip.getAttribute('class')) && (await netChip.locator('path[opacity="1"]').count()) === 1)
  await net({ flow: null, muse: 50, internet: 50 })
  await open()
  t.ok('chỉ Flow không tới được: không báo nhầm là mất mạng', (await netChip.innerText()) === 'Không tới được Flow', await netChip.innerText())
  await net({ flow: null, muse: null, internet: null })
  await open()
  t.ok('mất mạng', (await netChip.innerText()) === 'Mất mạng', await netChip.innerText())
  await shot('topbar-bad')
  await net({ flow: 12, muse: 40, internet: 9 })

  // ---- máy chủ nội bộ chết
  state.down = true
  await open()
  t.ok('máy chủ nội bộ chết: không báo nhầm là Flow hỏng', (await flowChip.innerText()) === 'Đang nối lại máy chủ', await flowChip.innerText())
  state.down = false

  // ---- cửa sổ hẹp, lúc có nhiều cảnh báo nhất
  state.connected = true
  state.jobs = [job('j1', 'a'), job('j2', 'b')]
  for (const width of [1440, 1280, 1100, 960]) {
    await page.setViewportSize({ width, height: 800 })
    await open()
    const over = await bar.evaluate((e) => e.scrollWidth - e.clientWidth)
    const help = await bar.locator('.help-button').boundingBox()
    t.ok(`${width}px: đủ chỗ, không tràn`, over <= 0 && help.x + help.width <= width, `tràn ${over}px`)
    await shot(`topbar-${width}`)
  }
} catch (e) {
  t.ok('kịch bản chạy hết', false, String(e).split('\n').slice(0, 2).join(' '))
  await shot('topbar-error').catch(() => {})
}
t.ok('không có lỗi JS trên trang', jsErrors().length === 0, jsErrors().slice(0, 3).join(' | '))
await app.close()
t.done()
