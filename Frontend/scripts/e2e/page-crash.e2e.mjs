// Một trang hỏng (module tải lỗi, hoặc lỗi khi vẽ) không được làm trắng cả app. Cần: npm run e2e:up
import { launchApp, mockJson, report } from './harness.mjs'

const t = report()
const { app, page, shot } = await launchApp({ name: 'page-crash', viewport: { width: 1440, height: 860 } })
const nav = async (label) => {
  await page.locator('.sidebar, aside, nav').getByText(label, { exact: true }).first().click({ timeout: 5000 })
  await page.waitForTimeout(1500)
}
const crash = page.locator('[data-testid="page-crash"]:visible')
const alive = async () => (await page.locator('.topbar').isVisible()) && (await page.getByText('Canvas AI', { exact: true }).first().isVisible())
const broken = (r) => r.fulfill({ contentType: 'text/javascript', body: 'export {}' })

try {
  await page.waitForLoadState('domcontentloaded')

  // ---- đúng lỗi đã xảy ra: một module con trả về rỗng nên thiếu export
  await page.route(/\/src\/features\/campaign\/hooks\/useCampaign\.ts/, broken)
  await page.reload()
  await page.waitForTimeout(1500)
  await nav('Chiến dịch AI')
  await page.waitForTimeout(1500)
  t.ok('module con hỏng: thanh bên và thanh đầu vẫn còn', await alive())
  t.ok('báo rõ trang nào lỗi, có nút tải lại', /Chiến dịch AI gặp lỗi/.test(await crash.innerText()) && (await crash.getByRole('button', { name: 'Tải lại app' }).isVisible()), (await crash.innerText()).replace(/\n+/g, ' | '))
  await shot('page-crash')
  await nav('Dashboard')
  t.ok('sang trang khác dùng bình thường', (await page.locator('.dsh').isVisible()) && (await crash.count()) === 0)
  await nav('Chiến dịch AI')
  t.ok('quay lại vẫn báo lỗi, không trắng', (await crash.count()) === 1 && (await alive()))

  // ---- hết lỗi: tải lại là dùng được
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await crash.getByRole('button', { name: 'Tải lại app' }).click()
  await page.waitForTimeout(2500)
  await nav('Chiến dịch AI')
  t.ok('tải lại app: trang hoạt động lại', (await page.locator('.cp-page').isVisible()) && (await crash.count()) === 0)

  // ---- mọi trang tải chậm khác cũng vậy
  for (const [label, file] of [['Canvas AI', 'workflow/WorkflowPage'], ['Voices', 'voices/VoicesPage'], ['Muse Studio', 'muse-studio/MuseStudioPage']]) {
    await page.route(new RegExp(`/src/features/${file}\\.tsx`), broken)
    await page.reload()
    await page.waitForTimeout(1500)
    await nav(label)
    t.ok(`${label} tải hỏng: app vẫn sống`, (await alive()) && (await crash.count()) === 1)
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  }

  // ---- lỗi khi vẽ thanh đầu: trang vẫn dùng được
  await page.route(/\/src\/features\/topbar\/WifiIcon\.tsx/, (r) => r.fulfill({ contentType: 'text/javascript', body: 'export function WifiIcon() { throw new Error("thử hỏng") }' }))
  await page.route(/publisher-monitor/, (r) => mockJson(r, { events: [], channels: [], total_channels: 0 }))
  await page.reload()
  await page.waitForTimeout(3500)
  t.ok('thanh đầu hỏng: trang và thanh bên vẫn còn', (await page.locator('.topbar').isVisible()) && (await page.locator('.dsh').isVisible()))
} catch (e) {
  t.ok('kịch bản chạy hết', false, String(e).split('\n').slice(0, 2).join(' '))
  await shot('page-crash-error').catch(() => {})
}
await app.close()
t.done()
