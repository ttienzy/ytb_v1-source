// Dashboard: không bao giờ báo "ổn" khi thiếu dữ liệu; bài lỗi / kênh sắp hết bài hiện đúng; nút nhảy đúng trang.
// API kênh + video được giả lập bằng page.route. Cần: npm run e2e:up
import { launchApp, mockJson, report } from './harness.mjs'

const t = report()
const day = (n) => {
  const d = new Date()
  d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const channel = (name, platform, status, today, buffer) => ({
  channel_id: name, channel_name: name, platform, status, today_count: today, tomorrow_count: 0, upcoming_total: buffer, buffer_days: buffer, avatar_url: null,
})
const summary = (channels) => ({
  date: day(0), total_channels: channels.length, channels,
  unposted_count: channels.filter((c) => c.status === 'unposted').length,
  warning_count: channels.filter((c) => c.status === 'warning').length,
  healthy_count: channels.filter((c) => c.status === 'healthy').length,
})
const CHANNELS = [
  channel('Mẹo Vặt Gia Đình', 'tiktok', 'healthy', 3, 5),
  channel('Recap Phim Hay Mỗi Ngày', 'youtube', 'warning', 1, 1),
  channel('Shop Váy Đầm Công Sở Hà Nội', 'facebook', 'unposted', 0, 2),
  channel('Thời Trang Nhà Mây', 'youtube', 'unposted', 0, 0),
  channel('Góc Đọc Truyện Đêm Khuya', 'youtube', 'healthy', 2, 4),
]
const ev = (id, n, time, platform, status = 'scheduled', failed_reason = null) => ({ id, title: `Video ${id}`, platform, channel_name: 'Mẹo Vặt Gia Đình', date: day(n), time, status, failed_reason })
const EVENTS = [
  ev('a', 0, '08:00', 'youtube', 'published'), ev('b', 0, '11:30', 'tiktok'), ev('c', 0, '20:00', 'youtube'), ev('d', 0, '21:00', 'youtube'),
  ev('loi', 0, '19:00', 'facebook', 'failed', 'Phiên đăng nhập hết hạn'), ev('e', 1, '09:00', 'youtube'), ev('f', 3, '19:30', 'facebook'),
]
const VIDEOS = Array.from({ length: 12 }, (_, i) => ({
  filename: `final_vay_dam_cong_so_mua_thu_2026_ban_so_${i + 1}_1080p.mp4`, size_bytes: 18e6 + i * 1e6, created_at: `${day(-(i % 5))}T10:00:00`,
  source_type: i % 3 === 2 ? 'veo_scene' : 'export', download_url: `/api/workflow/exports/x${i}.mp4`,
}))

let mode = 'full'
let exportsDown = false
async function mock(page) {
  await page.route(/\/api\/(publisher-monitor|workflow\/exports|veo\/(history|images))/, (r) => {
    const url = r.request().url()
    if (/\/open-folder/.test(url)) return mockJson(r, { ok: false })
    if (mode === 'down' || /\/exports\/x/.test(url)) return r.abort()
    if (/calendar-events/.test(url)) return mockJson(r, { events: mode === 'full' ? EVENTS : [] })
    if (/publisher-monitor/.test(url)) return mockJson(r, summary(mode === 'full' ? CHANNELS : mode === 'clear' ? [CHANNELS[0]] : []))
    if (/workflow\/exports/.test(url)) return exportsDown ? r.abort() : mockJson(r, { items: mode === 'full' ? VIDEOS : [] })
    veoCalls += 1
    return mockJson(r, [])
  })
}
let veoCalls = 0

const { app, page, jsErrors, shot } = await launchApp({ name: 'dashboard', viewport: { width: 1440, height: 860 } })
const todo = page.locator('[data-state]').first()
const open = async (m) => {
  mode = m
  await page.reload()
  await page.waitForFunction(() => !!document.querySelector('.dsh [data-state]') && !document.querySelector('.dsh [data-state="loading"]'), null, { timeout: 20000 })
  await page.waitForTimeout(700)
}
const go = async (label) => {
  await page.locator('.sidebar, aside, nav').getByText(label, { exact: true }).first().click()
  await page.waitForSelector('.dsh')
}
const crumb = () => page.locator('.breadcrumbs strong').innerText()

try {
  await page.waitForLoadState('domcontentloaded')
  await mock(page)

  // ---- API lỗi toàn bộ
  await open('down')
  t.ok('API lỗi: trạng thái là error', (await todo.getAttribute('data-state')) === 'error')
  const downText = await page.locator('.dsh').innerText()
  t.ok('API lỗi: không chỗ nào báo đủ bài / số 0', !/đủ bài|0 kênh|0 video|Trống/i.test(downText), downText.replace(/\n+/g, ' | ').slice(0, 160))
  t.ok('API lỗi: có thông báo và nút thử lại', (await page.getByRole('alert').first().innerText()).includes('Không tải được') && (await page.getByRole('button', { name: 'Thử lại ngay' }).isVisible()))
  await shot('dashboard-down')

  // ---- Backend sống lại: tự tải lại, không cần bấm
  mode = 'full'
  await page.waitForFunction(() => document.querySelector('.dsh [data-state]')?.getAttribute('data-state') === 'todo', null, { timeout: 12000 }).catch(() => {})
  await page.waitForFunction(() => !document.querySelector('.dsh-banner'), null, { timeout: 12000 }).catch(() => {})
  t.ok('backend sống lại: trang tự hồi phục', (await todo.getAttribute('data-state')) === 'todo' && (await page.locator('.dsh-banner').count()) === 0)

  // ---- Chưa kết nối kênh
  await open('empty')
  t.ok('không có kênh: báo chưa kết nối, không báo đủ bài', (await todo.getAttribute('data-state')) === 'no-channels')
  await shot('dashboard-empty')

  // ---- Một nguồn lỗi không kéo sập phần còn lại
  exportsDown = true
  await open('full')
  t.ok('chỉ danh sách video lỗi: kênh và lịch vẫn hiện', (await page.locator('.dsh-channels li').count()) === 5 && (await page.locator('.dsh-day').count()) === 7 && /danh sách video/.test(await page.locator('.dsh-banner').innerText()))
  exportsDown = false

  // ---- Mọi thứ ổn
  await open('clear')
  t.ok('đủ dữ liệu và không có việc: mới báo xanh', (await todo.getAttribute('data-state')) === 'clear')

  // ---- Đầy đủ dữ liệu
  await open('full')
  await page.waitForSelector('.dsh-videos li')
  await shot('dashboard-full')
  const todos = await page.locator('.dsh-todo').evaluateAll((els) => els.map((e) => e.className.replace('dsh-todo is-', '')))
  t.ok('việc cần xử lý xếp theo mức gấp', JSON.stringify(todos) === JSON.stringify(['failed', 'unposted', 'unposted', 'warning']), todos.join(','))
  t.ok('bài lỗi hiện lý do', (await page.locator('.dsh-todo.is-failed').innerText()).includes('Phiên đăng nhập hết hạn'))
  t.ok('bài lỗi không tính là chờ đăng', /^5 bài chờ đăng, 1 bài lỗi$/.test(await page.locator('#dsh-week-title + p').innerText()), await page.locator('#dsh-week-title + p').innerText())
  t.ok('kênh sắp hết bài có nhãn riêng', (await page.locator('.dsh-status.is-warning').innerText()) === 'Sắp hết bài')
  const last = await page.locator('.dsh-todo').last().boundingBox()
  t.ok('toàn bộ việc cần xử lý nằm trong màn hình đầu (1440x860)', last.y + last.height < 860, `đáy ${Math.round(last.y + last.height)}px`)
  const tiny = await page.locator('.dsh *').evaluateAll((els) => els.filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 11).length)
  t.ok('không có chữ nhỏ hơn 11px', tiny === 0, `${tiny} phần tử`)
  t.ok('không gọi API Veo thừa', veoCalls === 0, `${veoCalls} lần`)

  // ---- Biểu đồ, mở thư mục
  await page.getByRole('button', { name: 'Tất cả clip' }).click()
  t.ok('đổi sang "Tất cả clip" đếm đủ 12 video', (await page.locator('#dsh-output-title + p').innerText()) === '12 video')
  await page.locator('.dsh-bars li').last().focus()
  t.ok('cột biểu đồ xem được bằng bàn phím', await page.locator('.dsh-bar-tip').isVisible())
  await page.getByRole('button', { name: /^Mở thư mục chứa/ }).first().click()
  await page.getByText(/Không mở được thư mục/).waitFor({ timeout: 4000 }).catch(() => {})
  t.ok('mở thư mục thất bại thì báo lỗi', await page.getByText(/Không mở được thư mục/).isVisible())
  await page.locator('.content-wrap').evaluate((e) => e.scrollTo(0, e.scrollHeight))
  await page.waitForTimeout(300)
  await shot('dashboard-full-bottom')

  // ---- Điều hướng
  await page.getByRole('button', { name: /^Lên lịch: Shop Váy/ }).click()
  t.ok('kênh Facebook -> trang Pippit', (await crumb()) === 'Lên lịch Pippit', await crumb())
  await go('Dashboard')
  await page.locator('.dsh-day-add').first().click()
  await page.locator('.dsh-day-choose').waitFor()
  await shot('dashboard-choose')
  await page.locator('.dsh-day-choose').getByRole('button', { name: 'YouTube' }).click()
  t.ok('ngày trống: chọn được nơi lên lịch', (await crumb()) === 'Lên lịch Youtube', await crumb())
  await go('Dashboard')
  await page.getByRole('button', { name: /^Xem lịch đăng:/ }).click()
  t.ok('bài lỗi -> trang Lịch sử', (await crumb()) === 'Lịch sử', await crumb())

  // ---- Cửa sổ hẹp
  await go('Dashboard')
  await page.waitForSelector('.dsh-slot')
  for (const width of [1280, 1366, 1440]) {
    await page.setViewportSize({ width, height: 768 })
    await page.waitForTimeout(400)
    const over = await page.locator('.dsh-slot').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth).length)
    t.ok(`màn ${width}px: giờ đăng không tràn khỏi ô lịch`, over === 0, `${over} ô tràn`)
    const wide = await page.locator('.content-wrap').evaluate((c) => ({
      sw: c.scrollWidth, cw: c.clientWidth,
      by: [...c.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > c.getBoundingClientRect().left + c.clientWidth + 1).slice(0, 4).map((e) => `${e.tagName}.${e.className}`),
    }))
    t.ok(`màn ${width}px: không có thanh cuộn ngang`, wide.sw <= wide.cw + 1, JSON.stringify(wide))
    await shot(`dashboard-${width}`)
  }
  await page.setViewportSize({ width: 1100, height: 720 })
  await page.waitForTimeout(600)
  t.ok('cửa sổ 1100px: không tràn ngang', await page.locator('.content-wrap').evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
  await shot('dashboard-narrow')
} catch (e) {
  t.ok('kịch bản chạy hết', false, String(e).split('\n')[0])
  await shot('dashboard-error').catch(() => {})
}
t.ok('không có lỗi JS trên trang', jsErrors().length === 0, jsErrors().slice(0, 3).join(' | '))
await app.close()
t.done()
