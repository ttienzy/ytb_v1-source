// Tạo chiến dịch mẫu thẳng vào dữ liệu của backend thử (không tốn credit Flow / ChatGPT / Gemini). Cần: npm run e2e:up
import { spawnSync } from 'node:child_process'
import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { REPO, WS } from './isolated.mjs'

// 1) Tạo clip mẫu 3s thật bằng ffmpeg + PNG nhỏ
const sampleClip = join(WS, 'sample-campaign-3s.mp4')
if (!existsSync(sampleClip)) {
  const ff = spawnSync(
    'ffmpeg',
    [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc2=size=180x320:rate=24:duration=3',
      '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=mono',
      '-t', '3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', sampleClip,
    ],
    { encoding: 'utf8' },
  )
  if (ff.status !== 0) throw new Error(`ffmpeg sample failed: ${ff.stderr}`)
}
const samplePng = join(WS, 'sample-1x1.png')
writeFileSync(
  samplePng,
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'),
)

// 2) Seed chiến dịch E2E trực tiếp vào Data của backend cô lập (không tốn credit Flow / ChatGPT / Gemini)
const seedPy = `
import json, os, sys, time
from pathlib import Path

be = os.path.join(os.environ["E2E_WS"], "Backend")
sys.path.insert(0, be)
os.environ["APP_DATA_DIR"] = be

from app.campaign.service import get_service
from app.campaign.runner import ArtifactSpec, ExecResult
from app.campaign.executors import common, script as script_mod
from app.campaign import formats

svc = get_service()
png_bytes = Path(os.environ["SAMPLE_PNG"]).read_bytes()
mp4_bytes = Path(os.environ["SAMPLE_CLIP"]).read_bytes()

# Fake executors chỉ dùng để seed DB cô lập; bước assemble chạy ffmpeg THẬT qua HTTP :8010
def wait_idle(cid):
    for _ in range(120):
        if svc.runner.active_exec(cid) is None:
            return
        time.sleep(0.05)

def fake_fact(ctx):
    return ExecResult([ArtifactSpec("json", json={
        "category": "oversized t-shirt", "color": "white", "material": "cotton 250gsm", "fit": "oversized",
        "length": "hip-length", "neckline": "crew neck", "sleeves": "short sleeve", "pattern": "solid",
        "logo_present": True, "logo_text": "NY", "details": ["cổ bo dày"], "sizes": "M/L",
        "summary": "White oversized tee", "summary_vi": "Áo thun trắng form rộng đứng dáng",
        "do_not_say": ["100% cotton"],
        "selling_angles": ["Che bắp tay gọn hơn nhờ vai rớt", "Phối 1 áo được 3 dịp đi học/đi làm/cafe"],
        "buyer_objections": ["Vải trắng có bị mỏng lộ không? -> Cotton 250gsm dày dặn"],
        "vibe_tags": ["Clean Girl", "Minimalist"],
        "fit_benefits": ["Tôn chiều cao", "Không kén dáng"],
        "risk": {"level": "medium", "reasons": ["Có logo"], "motion_limit": "gentle", "logo_rule": "reference_only"},
    })])

def fake_sheet(ctx):
    return ExecResult([ArtifactSpec("image", ext="png", data=png_bytes, meta={"aspect": "16:9", "image_provider": "chatgpt"})])

def fake_anchor(ctx):
    return ExecResult([ArtifactSpec("image", ext="png", data=png_bytes, meta={"aspect": "9:16", "image_provider": "chatgpt"})])

def fake_script(ctx):
    fmt = formats.resolve(common.load_input(ctx.inputs, "format"))
    skel = script_mod.skeleton(fmt, script_mod.scenes_of(ctx.inputs), common.garment_of(ctx.inputs))
    items = [{
        "key": sk["key"], "beats": ["giơ tay chỉ form áo", "mỉm cười trước ống kính"],
        "expression": "tươi tắn", "voiceover": f"Lời thoại {sk['key']}", "on_screen_text": f"Điểm nhấn {sk['key']}",
    } for sk in skel]
    doc = script_mod.normalize_script({
        "items": items,
        "hook": {"type": "direct", "on_screen_text": "M55 mặc sao cho gọn?"},
        "angle_vi": "Góc che bắp tay", "caption": "Áo thun form chuẩn #ootd", "hashtags": ["#ootd"], "cta": "Bấm giỏ cam ngay",
    }, ctx.inputs, ctx.params)
    return ExecResult([ArtifactSpec("json", json=doc)])

def fake_clip(ctx):
    return ExecResult([ArtifactSpec("video", ext="mp4", data=mp4_bytes, meta={"resolution": "360p", "duration": 3})], credit_actual=0)

svc.runner.executors.update({
    "fact_sheet": fake_fact, "cast_sheet": fake_sheet, "scene_anchor": fake_anchor, "script": fake_script, "clip": fake_clip,
})

c = svc.create_campaign(os.environ["SEED_NAME"], niche="fashion", platform="tiktok")
cid = c["id"]
g_art = svc.upload_image(cid, "front.png", png_bytes)
svc.set_input_files(cid, "garment_source", [{"artifact_id": g_art["id"], "role": "front"}])
p_art = svc.upload_image(cid, "model.png", png_bytes)
svc.set_input_files(cid, "cast", [{"artifact_id": p_art["id"], "role": "identity"}])
svc.set_params(cid, "cast_profile", {"presentation": "woman"})
svc.set_params(cid, "brief", {"audience": "Nữ 18-26", "occasion": "Đi học & cafe", "funnel_goal": "gmv_max"})
svc.set_params(cid, "format", {"format_id": "fit_check"})
svc.set_params(cid, "scene_set", {"items": [
    {"key": "scene:1", "name": "Phố chiều", "place": "a bright street sidewalk", "time": "late afternoon", "light": "soft daylight", "mood": "fresh", "action": "walking"},
    {"key": "scene:2", "name": "Quán cafe", "place": "a minimalist cafe", "time": "morning", "light": "window light", "mood": "cozy", "action": "standing by window"},
]})

for step in ("fact_sheet", "cast_sheet", "script"):
    svc.run(cid, step, "draft")
    wait_idle(cid)
svc.decide_gate(cid, "cast_sheet", "approved")
svc.run(cid, "scene_anchor", "draft")
wait_idle(cid)
for sc in ("scene:1", "scene:2"):
    svc.decide_gate(cid, "scene_anchor", "approved", element_key=sc)
svc.run(cid, "clip", "draft", confirm_credit=True)
wait_idle(cid)
for sh in ("shot:1", "shot:2", "shot:3", "shot:4"):
    svc.decide_gate(cid, "clip", "approved", element_key=sh)

# Không chạy voice — kiểm tra Chế độ Tắt tiếng & Chỉ nhạc nền trong UI
print(cid)
`


/** Chiến dịch đã xong tới bước duyệt 4 clip; trả id. */
export function seedCampaign(name) {
  const r = spawnSync(join(REPO, 'Backend', '.venv', 'Scripts', 'python.exe'), ['-c', seedPy], {
    env: { ...process.env, E2E_WS: WS, SAMPLE_PNG: samplePng, SAMPLE_CLIP: sampleClip, SEED_NAME: name, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    encoding: 'utf8',
  })
  if (r.status !== 0) throw new Error(`Seed DB failed: ${r.stderr}\n${r.stdout}`)
  const cid = r.stdout.trim().split(/\r?\n/).pop()
  if (!cid) throw new Error('Seed DB returned empty cid')
  return cid
}

/** Mở trang Chiến dịch AI đúng chiến dịch; trả các thao tác dùng chung. */
export async function openCampaign(page, name) {
  await page.locator('.sidebar, aside, nav').getByText('Chiến dịch AI', { exact: true }).first().click()
  const picker = page.locator('[data-testid="campaign-picker"]')
  await picker.waitFor({ timeout: 15000 })
  if (!(await picker.innerText()).includes(name)) {
    await picker.click()
    await page.locator('.cp-pick-pop').getByText(name, { exact: true }).first().click()
  }
  await page.waitForFunction((n) => document.querySelector('[data-testid="campaign-picker"]')?.textContent?.includes(n), name, { timeout: 10000 })
  await page.locator('[data-testid="next-bar"]').waitFor({ timeout: 15000 })
  const stage = async (n) => {
    await page.locator(`[data-testid="stage-tab-${n}"]`).click()
    await page.waitForTimeout(400)
  }
  const section = async (id) => {
    const head = page.locator(`[data-testid="sec-head-${id}"]`)
    if ((await head.getAttribute('aria-expanded')) === 'false') await head.click()
    await page.waitForTimeout(500)
    return page.locator(`[data-testid="sec-${id}"]`)
  }
  return { stage, section }
}
