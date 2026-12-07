// E2E: Chiến dịch AI 2.0 (3 Chặng Marketer UX, Commerce Angle Card + Technical Specs fold, Brief funnel_goal & Formats mới,
// Dual Image Engine ChatGPT | Muse + Direct Look Mode, Clip Ingredients | Motion Trend Clone 3-15s,
// Assemble audio_mode silent không cần voice + ending_mode cta_overlay, Safe-Zone TikTok Shop Preview, Hook Multiplier 0 credit ffmpeg thật).
// Chạy: npm run e2e:up  ->  node scripts/e2e/campaign-v2.e2e.mjs  ->  npm run e2e:down
import { PORTS } from './isolated.mjs'
import { openCampaign, seedCampaign } from './campaignSeed.mjs'
import { launchApp, mockJson, report } from './harness.mjs'

const API = `http://127.0.0.1:${PORTS.backend}`
const t = report()

const NAME = 'Áo Thun V2 E2E'
const cid = seedCampaign(NAME)

const { app, page, jsErrors, shot } = await launchApp({ name: 'campaign-v2' })

try {
  await page.waitForLoadState('domcontentloaded')
  const { stage, section } = await openCampaign(page, NAME)

  // 1) 3-Stage Stepper
  for (const id of [1, 2, 3]) {
    await page.locator(`[data-testid="stage-tab-${id}"]`).waitFor({ timeout: 15000 })
  }
  const s1Text = await page.locator('[data-testid="stage-tab-1"]').innerText()
  const s2Text = await page.locator('[data-testid="stage-tab-2"]').innerText()
  const s3Text = await page.locator('[data-testid="stage-tab-3"]').innerText()
  t.ok(
    '3-Stage Marketer Stepper hiển thị đủ 3 chặng chuẩn',
    s1Text.includes('Sản phẩm') && s2Text.includes('Nhân vật và kịch bản') && s3Text.includes('Clip và video'),
    `${s1Text} | ${s2Text} | ${s3Text}`,
  )

  // 2) Chặng 1: Commerce Angle Card + Tech Specs gấp gọn + Brief funnel_goal + Format mới
  await stage(1)
  await section('product')
  await section('strategy')
  const commerce = page.locator('[data-testid="commerce-angle-card"]')
  await commerce.waitFor({ timeout: 10000 })
  const commerceText = await commerce.innerText()
  const techFoldOpen = await page.locator('[data-testid="fold-tech-specs"]').evaluate((el) => el.hasAttribute('open'))
  const formatText = await page.locator('[data-testid="format-panel"]').innerText()
  const briefText = await page.locator('[data-testid="step-brief"]').innerText()
  t.ok(
    'Chặng 1: Commerce Angle Card hiện selling_angles/objections/vibe, thông số ERP gấp gọn, Format có GMV Max & Motion Trend Clone',
    commerceText.includes('Che bắp tay gọn hơn') &&
      commerceText.includes('Clean Girl') &&
      !techFoldOpen &&
      briefText.includes('Mục tiêu') &&
      formatText.includes('Ma trận GMV Max') &&
      formatText.includes('Motion Trend Clone'),
  )
  await shot('campaign-v2-stage1')

  // 3) Chặng 2: Dual Engine ChatGPT | Muse + Direct Look Mode
  await stage(2)
  await section('anchors')
  await page.locator('[data-testid="scene-anchor-panel"]').waitFor({ timeout: 10000 })
  const directBadge = await page.locator('[data-testid="direct-look-badge"]').innerText()
  const museBtn = page.locator('[data-testid="anchor-provider-toggle"] button', { hasText: 'Muse' })
  await museBtn.click()
  await page.waitForFunction(
    () => document.querySelector('[data-testid="anchor-provider-toggle"] button:nth-child(2)')?.classList.contains('is-active'),
    null,
    { timeout: 10000 },
  )
  t.ok(
    'Chặng 2: Direct Look badge hiện khi chưa có ảnh nền & công tắc ChatGPT | Muse chuyển được sang Muse',
    directBadge.includes('không cần ảnh nền riêng') && (await museBtn.evaluate((el) => el.classList.contains('is-active'))),
  )

  // 4) Chặng 3: Clip Motion Trend Clone toggle (3-15s) + Assemble Audio Mode silent + CTA Overlay + ffmpeg thật + Safe-Zone + Hook Multiplier
  await stage(3)
  await section('clips')
  await section('final')
  await page.locator('[data-testid="clip-panel"]').waitFor({ timeout: 10000 })
  const motionModeBtn = page.locator('[data-testid="clip-mode-shot:1"] button', { hasText: 'Theo video mẫu' })
  await motionModeBtn.click()
  await page.locator('[data-testid="motion-box-shot:1"]').waitFor({ timeout: 10000 })
  const motionBoxText = await page.locator('[data-testid="motion-box-shot:1"]').innerText()
  t.ok(
    'Chặng 3: ClipPanel bật chế độ Motion Trend Clone 3–15s với khung tải video mẫu',
    motionBoxText.includes('3–15s') && motionBoxText.includes('Tải video mẫu'),
  )

  // Chuyển Assemble sang audio_mode=silent (gỡ bắt buộc voice) và ending_mode=cta_overlay
  await page.locator('[data-testid="audio-mode-seg"] button', { hasText: 'Tắt tiếng' }).click()
  await page.locator('[data-testid="ending-mode-seg"] button', { hasText: 'CTA nổi góc giỏ hàng' }).click()
  await page.waitForFunction(
    () => {
      const btn = document.querySelector('[data-testid="run-assemble"]')
      return !!btn && !btn.hasAttribute('disabled')
    },
    null,
    { timeout: 10000 },
  )
  t.ok('AssemblePanel: mở khóa nút Ghép video khi chưa có voice ở chế độ Tắt tiếng', true)

  // Chạy ffmpeg thật ghép video hoàn chỉnh
  await page.locator('[data-testid="run-assemble"]').click()
  await page.locator('[data-testid="final-video"]').waitFor({ timeout: 45000 })
  t.ok('AssemblePanel: ghép video thật (ffmpeg 0 credit) hiện trình phát Safe-Zone', await page.locator('[data-testid="final-video"]').isVisible())

  // Kiểm tra Safe-Zone TikTok Shop overlay bật / tắt
  await page.locator('[data-testid="safe-zone-overlay"]').waitFor({ timeout: 5000 })
  const initialOverlay = await page.locator('[data-testid="safe-zone-overlay"]').isVisible()
  await page.locator('[data-testid="toggle-safe-zone"]').click()
  const hiddenAfterToggle = (await page.locator('[data-testid="safe-zone-overlay"]').count()) === 0
  await page.locator('[data-testid="toggle-safe-zone"]').click()
  const shownAgain = await page.locator('[data-testid="safe-zone-overlay"]').isVisible()
  t.ok('SafeZoneVideoPlayer: hiển thị và bật/tắt khung phủ TikTok Shop trơn tru', initialOverlay && hiddenAfterToggle && shownAgain)

  // Mock Gemini gợi ý Hook A/B, sau đó bấm Đẻ biến thể chạy ffmpeg thật trên backend :8010
  await page.route(`**/api/campaigns/${cid}/hook-variants/suggest`, (route) =>
    mockJson(route, {
      provider: 'gemini',
      variants: [
        { id: 'hook_fit', angle: 'Nỗi đau dáng người', opening_text: 'Vai rộng mặc sao gọn?', cta_text: 'Chốt ngay giỏ cam', ending_mode: 'cta_overlay' },
        { id: 'hook_fabric', angle: 'Cận chất cotton', opening_text: 'Cotton dày không nhăn cổ', cta_text: 'Xem bảng size dưới góc', ending_mode: 'cta_overlay' },
      ],
    }),
  )
  await page.locator('[data-testid="suggest-hook-variants"]').click()
  await page.locator('[data-testid="hook-card-hook_fit"]').waitFor({ timeout: 10000 })
  await page.locator('[data-testid="render-hook-variants"]').click()
  await page.locator('[data-testid="dl-hook-hook_fit"]').waitFor({ timeout: 60000 })
  await page.locator('[data-testid="dl-hook-hook_fabric"]').waitFor({ timeout: 60000 })
  const dlResp = await page.request.get(`${API}/api/campaigns/${cid}/hook-variants/hook_fit/file`)
  t.ok(
    'Hook Multiplier: gợi ý Gemini (mock) -> đẻ 2 biến thể MP4 thật qua ffmpeg (0 credit) và tải được HTTP 200',
    dlResp.status() === 200 && (await dlResp.body()).length > 1024,
    `status=${dlResp.status()}`,
  )
  await shot('campaign-v2-stage3')
} catch (e) {
  t.ok('kịch bản chạy hết', false, String(e).split('\n')[0])
  await shot('campaign-v2-error').catch(() => {})
}

t.ok('không có lỗi JS trên trang', jsErrors().length === 0, jsErrors().slice(0, 3).join(' | '))
await app.close()
t.done()
