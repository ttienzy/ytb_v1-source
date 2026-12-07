// Chiến dịch AI: không mất chữ đang sửa, thanh "Tiếp theo", mục gập, báo lỗi đúng, giờ đúng, hộp xác nhận.
// Dữ liệu tạo thẳng vào backend thử; không gửi gì lên Flow / ChatGPT / Gemini. Cần: npm run e2e:up
import { API, launchApp, report } from './harness.mjs'
import { openCampaign, seedCampaign } from './campaignSeed.mjs'

const t = report()
const NAME = 'UX Áo Thun'
const OTHER = 'UX Chiến dịch khác'
const cid = seedCampaign(NAME)

const { app, page, jsErrors, shot } = await launchApp({ name: 'campaign-ux', viewport: { width: 1440, height: 860 } })
const nativeDialogs = []
page.on('dialog', (d) => {
  nativeDialogs.push(d.message())
  d.dismiss().catch(() => {})
})
const nav = async (label) => {
  await page.locator('.sidebar, aside, nav').getByText(label, { exact: true }).first().click()
  await page.waitForTimeout(900)
}
const next = page.locator('[data-testid="next-bar"]')
const activeStage = () => page.locator('.cp-stage.is-active strong').innerText()
const isState = (url) => new URL(url).pathname === `/api/campaigns/${cid}`

try {
  await page.waitForLoadState('domcontentloaded')
  await page.waitForTimeout(800)
  const { stage, section } = await openCampaign(page, NAME)

  // ---- vào lần đầu: đúng chặng, đúng một mục mở, nói rõ việc tiếp theo
  t.ok('lần đầu mở đúng chặng đang cần làm', (await activeStage()) === 'Clip và video', await activeStage())
  t.ok('thanh Tiếp theo nói rõ việc', /Tiếp theo: Chọn giọng đọc/.test(await next.innerText()), (await next.innerText()).replace(/\n/g, ' '))
  t.ok('chỉ mở sẵn một mục', (await page.locator('.cp-panels:visible .cp-sec.is-open').count()) === 1)
  await page.locator('[data-testid="next-go"]').click()
  await page.waitForTimeout(900)
  const finalTop = (await page.locator('[data-testid="sec-final"]').boundingBox()).y
  t.ok('bấm Tới đó: mở và cuộn tới đúng mục', finalTop >= 0 && finalTop < 500 && (await page.locator('[data-testid="audio-mode-seg"]').isVisible()), `y=${Math.round(finalTop)}`)
  await shot('cpux-stage3')

  // ---- trang ngắn lại, đủ chỗ hai cột
  await stage(2)
  const h = await page.locator('.content-wrap:visible').evaluate((e) => e.scrollHeight)
  t.ok('chặng 2 ngắn lại (trước đây 4.760px)', h < 2000, `${h}px`)
  t.ok('các mục đã xong ghi tóm tắt trên một dòng', /Phố chiều, Quán cafe/.test(await page.locator('[data-testid="sec-head-scenes"]').innerText()))
  await shot('cpux-stage2')
  await stage(1)
  await section('product')
  const imgs = await page.locator('[data-testid="images-garment_source"]').boundingBox()
  const sheet = await page.locator('[data-testid="fact-sheet"]').boundingBox()
  t.ok('1440px: ảnh sản phẩm và hồ sơ áo nằm cạnh nhau', sheet.x > imgs.x + imgs.width - 5 && Math.abs(sheet.y - imgs.y) < 20)
  await shot('cpux-stage1')

  // ---- không mất chữ đang sửa
  await stage(2)
  await section('script')
  const idea = page.locator('[data-testid="step-script"] input.cp-input').first()
  await idea.fill('Ý TƯỞNG SỬA DỞ')
  await stage(3)
  await stage(2)
  t.ok('chuyển chặng rồi quay lại: chữ đang sửa còn nguyên', (await idea.inputValue()) === 'Ý TƯỞNG SỬA DỞ', await idea.inputValue())
  await page.locator('[data-testid="sec-head-script"]').click()
  t.ok('gập mục lại: gắn nhãn Chưa lưu', /Chưa lưu/.test(await page.locator('[data-testid="sec-head-script"]').innerText()))
  await nav('Voices')
  await nav('Chiến dịch AI')
  t.ok('sang trang khác quay lại: đúng chặng cũ', (await activeStage()) === 'Nhân vật và kịch bản', await activeStage())
  await section('script')
  t.ok('sang trang khác quay lại: chữ đang sửa còn nguyên', (await idea.inputValue()) === 'Ý TƯỞNG SỬA DỞ', await idea.inputValue())

  // ---- đổi chiến dịch khi chưa lưu: hỏi trước
  const picker = page.locator('[data-testid="campaign-picker"]')
  const ask = page.getByRole('alertdialog')
  const createOther = async () => {
    await picker.click()
    await page.getByRole('textbox', { name: 'Tên chiến dịch mới' }).fill(OTHER)
    await page.keyboard.press('Enter')
  }
  await createOther()
  await ask.waitFor({ timeout: 5000 })
  t.ok('đổi chiến dịch khi chưa lưu: hỏi, nêu đúng tên chỗ chưa lưu', /Kịch bản/.test(await ask.innerText()), (await ask.innerText()).replace(/\n/g, ' '))
  await page.keyboard.press('Enter') // nút chọn sẵn là Hủy
  await page.waitForTimeout(500)
  await page.keyboard.press('Escape')
  t.ok('Hủy: ở lại, chữ còn nguyên', (await picker.innerText()).includes(NAME) && (await idea.inputValue()) === 'Ý TƯỞNG SỬA DỞ')
  await page.locator('[data-testid="step-script"]').getByRole('button', { name: 'Hoàn tác' }).click()
  await page.waitForTimeout(300)

  // ---- chiến dịch mới tinh
  await createOther()
  await page.waitForFunction((n) => document.querySelector('[data-testid="campaign-picker"]')?.textContent?.includes(n), OTHER, { timeout: 8000 })
  await next.waitFor()
  await page.waitForTimeout(800)
  t.ok('hết chỗ chưa lưu: đổi luôn, không hỏi', (await ask.count()) === 0)
  t.ok('chiến dịch mới: việc đầu tiên là tải ảnh sản phẩm', /Tải ảnh sản phẩm/.test(await next.innerText()) && (await activeStage()) === 'Sản phẩm')
  await shot('cpux-new')
  await stage(2)
  for (const id of ['cast', 'anchors', 'script']) await section(id)
  await stage(3)
  for (const id of ['clips', 'final']) await section(id)
  const text = await page.locator('.cp-page').evaluate((e) => e.textContent)
  t.ok('không lộ mã bước, không còn "khối N"', !/\b(fact_sheet|cast_sheet|scene_anchor|garment_source|voice|assemble|script|clip): chưa/.test(text) && !/khối \d/i.test(text), (text.match(/(\w+: chưa[^;.]{0,20}|khối \d)/i) ?? [''])[0])
  t.ok('không còn nút "cho 0 …"', !/(cho 0 shot|Tạo 0 )/.test(text))

  // ---- quay lại chiến dịch cũ: nhớ chặng riêng của nó
  await openCampaign(page, NAME)
  t.ok('mỗi chiến dịch nhớ chặng riêng', (await activeStage()) === 'Nhân vật và kịch bản', await activeStage())

  // ---- sổ chạy đúng giờ
  await stage(1)
  await page.locator('[data-testid="tech-details-1"] summary').first().click()
  const cell = await page.locator('[data-testid="tech-details-1"] .cp-table').last().locator('tbody tr').first().locator('td').first().innerText()
  const [hh, mm] = cell.split(':').map(Number)
  const nowMin = await page.evaluate(() => new Date().getHours() * 60 + new Date().getMinutes())
  t.ok('sổ chạy hiện đúng giờ máy', Math.abs(nowMin - (hh * 60 + mm)) < 20, `${cell} so với máy ${Math.floor(nowMin / 60)}:${nowMin % 60}`)

  // ---- đang ghép video: chỉ mục Ghép báo đang chạy
  const patchRun = async (r) => {
    if (r.request().method() !== 'GET') return r.continue()
    const res = await r.fetch()
    const j = await res.json()
    j.active_exec = 'e2e'
    for (const b of j.blocks) for (const s of b.steps) if (s.key === 'assemble') for (const e of s.elements) e.active_run = 'r'
    return r.fulfill({ response: res, json: j })
  }
  await page.route((u) => isState(u.href), patchRun)
  await nav('Voices')
  await nav('Chiến dịch AI')
  await page.waitForTimeout(1500)
  t.ok('thanh đầu nói đúng việc đang chạy', /Đang chạy: Ghép và xuất/.test(await next.innerText()), (await next.innerText()).replace(/\n/g, ' '))
  await section('product')
  t.ok('đang ghép video: Hồ sơ áo không báo nhầm "Gemini đang phân tích"', !/đang phân tích/.test(await page.locator('[data-testid="fact-sheet"]').innerText()))
  t.ok('nút chạy của thẻ khác bị khóa trong lúc chờ', await page.locator('[data-testid="fact-sheet"]').getByRole('button', { name: /Phân tích lại/ }).isDisabled())
  await stage(2)
  t.ok('đang ghép video: Kịch bản không báo nhầm "Gemini đang viết"', !/đang viết/.test(await page.locator('[data-testid="step-script"]').innerText()))
  await shot('cpux-running')
  await page.unroute((u) => isState(u.href)).catch(() => {})
  await page.unrouteAll({ behavior: 'ignoreErrors' })

  // ---- máy chủ chết rồi sống lại
  await page.route(/\/api\/campaigns/, (r) => r.abort())
  await page.reload()
  await page.waitForTimeout(1000)
  await nav('Chiến dịch AI')
  await page.waitForTimeout(1500)
  const down = await page.locator('.cp-page').innerText()
  t.ok('máy chủ lỗi: báo đúng, không báo "chưa có chiến dịch", không mở ô tạo mới', /Không tải được dữ liệu/.test(down) && !/Chưa có chiến dịch|Tạo chiến dịch đầu tiên|bản cũ|npm start/.test(down) && (await page.getByRole('textbox', { name: 'Tên chiến dịch mới' }).count()) === 0, down.replace(/\n+/g, ' | ').slice(0, 120))
  await shot('cpux-down')
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await picker.waitFor({ timeout: 12000 }).catch(() => {})
  t.ok('máy chủ sống lại: trang tự tải, không cần bấm', await picker.isVisible())

  // ---- sắp tốn credit: hỏi trong app, nêu số credit và cảnh báo Flow chưa kết nối; Hủy thì không gửi gì
  await openCampaign(page, NAME)
  await stage(3)
  await section('clips')
  t.ok('mục Clip báo Flow chưa kết nối', await page.locator('[data-testid="flow-off"]').isVisible())
  const clipRuns = async () => (await (await fetch(`${API}/api/campaigns/${cid}/runs`)).json()).runs.filter((r) => r.step_key === 'clip').length
  const before = await clipRuns()
  await page.locator('[data-testid="clip-detail"]').getByRole('button', { name: /Tạo lại \(tốn credit\)/ }).click()
  await ask.waitFor({ timeout: 8000 })
  const paid = await ask.innerText()
  t.ok('sắp tốn credit: hỏi trước, nêu số credit và tình trạng Flow', /khoảng \d+ credit/.test(paid) && /chưa kết nối/.test(paid), paid.replace(/\n+/g, ' | '))
  await shot('cpux-credit')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(1200)
  t.ok('Hủy: không gửi lệnh nào', (await clipRuns()) === before && (await ask.count()) === 0)

  // ---- hộp xác nhận xóa chiến dịch
  await openCampaign(page, OTHER)
  await page.getByRole('button', { name: 'Thêm thao tác' }).click()
  await page.getByRole('menuitem', { name: 'Xóa chiến dịch' }).click()
  await ask.waitFor()
  await page.keyboard.press('Enter')
  await page.waitForTimeout(400)
  t.ok('xóa chiến dịch: lỡ bấm Enter không xóa', (await picker.innerText()).includes(OTHER))
  await page.getByRole('button', { name: 'Thêm thao tác' }).click()
  await page.getByRole('menuitem', { name: 'Xóa chiến dịch' }).click()
  await ask.getByRole('button', { name: 'Xóa chiến dịch' }).click()
  await page.waitForTimeout(1500)
  t.ok('xác nhận thì xóa, chuyển sang chiến dịch khác', !(await picker.innerText()).includes(OTHER))

  // ---- cửa sổ hẹp
  await openCampaign(page, NAME)
  for (const width of [1280, 1100, 960]) {
    await page.setViewportSize({ width, height: 800 })
    for (const n of [1, 2, 3]) {
      await stage(n)
      const over = await page.locator('.content-wrap:visible').evaluate((e) => e.scrollWidth - e.clientWidth)
      t.ok(`${width}px chặng ${n}: không tràn ngang`, over <= 1, `${over}px`)
    }
  }
  await shot('cpux-960')
} catch (e) {
  t.ok('kịch bản chạy hết', false, String(e).split('\n').slice(0, 3).join(' '))
  await shot('cpux-error').catch(() => {})
}
t.ok('không dùng hộp thoại mặc định của trình duyệt', nativeDialogs.length === 0, nativeDialogs.join(' | '))
t.ok('không có lỗi JS trên trang', jsErrors().length === 0, jsErrors().slice(0, 3).join(' | '))
await app.close()
t.done()
