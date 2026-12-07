/**
 * Guardrail tất định cho các lỗi đã xảy ra thật (mỗi lỗi một test, thông báo lỗi nói rõ cách sửa đúng).
 * Thêm guardrail mới ở đây thay vì thêm một dòng nhắc vào CLAUDE.md / memory.
 */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { MUSE_NODE } from '../../features/workflow/services/museCanvasNodes.ts'

const SRC = fileURLToPath(new URL('../../', import.meta.url))

function sourceFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) {
      if (name !== '__tests__' && name !== 'node_modules') out.push(...sourceFiles(p))
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.ts$/.test(name)) {
      out.push(p)
    }
  }
  return out
}

/** Bỏ comment (khối và dòng) để chỉ xét code thật. */
const stripComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1')

test('không gọi window.prompt() / prompt() trong renderer (Electron không hỗ trợ)', () => {
  const offenders: string[] = []
  for (const file of sourceFiles(SRC)) {
    const code = stripComments(readFileSync(file, 'utf8'))
    code.split('\n').forEach((line, i) => {
      if (/\bwindow\.prompt\s*\(|(^|[^\w.$])prompt\(/.test(line)) offenders.push(`${relative(SRC, file)}:${i + 1}: ${line.trim()}`)
    })
  }
  assert.deepEqual(
    offenders,
    [],
    'Electron KHÔNG hỗ trợ window.prompt(): gọi là lỗi "prompt() is and will not be supported" và nút bấm như không làm gì.\n'
      + 'Dùng hộp nhập trong app: const [askText, promptDialog] = useTextPrompt() (features/workflow/components/TextPromptDialog.tsx), '
      + 'render {promptDialog} trong JSX, rồi const v = await askText({ title, label, defaultValue }).\n'
      + offenders.join('\n'),
  )
})

test('mọi loại node Muse Canvas đều được đăng ký trong MUSE_NODE_TYPES', () => {
  const ws = readFileSync(join(SRC, 'features/workflow/components/MuseCanvasWorkspace.tsx'), 'utf8')
  const block = ws.slice(ws.indexOf('const MUSE_NODE_TYPES'), ws.indexOf('}', ws.indexOf('const MUSE_NODE_TYPES')))
  assert.ok(block.length > 0, 'Không tìm thấy MUSE_NODE_TYPES trong MuseCanvasWorkspace.tsx')
  const missing = Object.keys(MUSE_NODE).filter((k) => !new RegExp(`\\[MUSE_NODE\\.${k}\\]\\s*:`).test(block))
  assert.deepEqual(
    missing,
    [],
    'Loại node chưa đăng ký sẽ bị React Flow vẽ thành node mặc định (hộp trống, mất cổng nối) — đã xảy ra 2 lần.\n'
      + 'Thêm `[MUSE_NODE.<tên>]: <Component>` vào MUSE_NODE_TYPES trong components/MuseCanvasWorkspace.tsx. Thiếu: '
      + missing.join(', '),
  )
})

test('lỗi tải danh sách tài khoản không được biến thành danh sách rỗng', () => {
  // Đã xảy ra 2026-12-06: Muse Studio gọi listMuseAccounts().catch(() => []) — backend đang khởi động lại nên
  // trang báo "Chưa có tài khoản Muse nào" dù người dùng đã thêm 2 tài khoản, và không tự hết.
  // Được phép khi rỗng KHÔNG dẫn tới thông báo / quyết định nào (ghi lý do ở đây).
  const ALLOWED = new Set(['fetchFlowAccounts']) // chỉ để hiện gợi ý "Tài khoản Flow vừa thấy"; rỗng thì ẩn gợi ý
  const offenders: string[] = []
  for (const file of sourceFiles(SRC)) {
    const code = stripComments(readFileSync(file, 'utf8'))
    for (const m of code.matchAll(/(\w*Accounts)\([^)]*\)\s*\.catch\(\s*\(\)\s*=>\s*\[\]\s*\)/g)) {
      if (!ALLOWED.has(m[1])) offenders.push(`${relative(SRC, file)}: ${m[0]}`)
    }
    for (const m of code.matchAll(/function\s+(\w*Accounts)\s*\([^)]*\)[^{]*\{([\s\S]*?)\n\}/g)) {
      if (/if\s*\(\s*!\s*\w+\.ok\s*\)\s*return\s*\[\]/.test(m[2])) offenders.push(`${relative(SRC, file)}: ${m[1]}() trả [] khi HTTP lỗi`)
    }
  }
  assert.deepEqual(
    offenders,
    [],
    'Lỗi tải tài khoản phải được báo là LỖI (kèm nút Thử lại), không phải "chưa có tài khoản": để hàm ném lỗi khi !res.ok ' +
      'và giữ trạng thái loading | error | ok (xem AccountsLoad trong features/muse-studio/services/studioLogic.ts).',
  )
})

test('mỗi phần tải chậm (Suspense) và thanh đầu trong App.tsx phải nằm trong PageBoundary', () => {
  // Đã xảy ra 2026-12-07: một module của Chiến dịch AI tải hỏng -> trắng cả app, mất luôn thanh bên.
  const app = stripComments(readFileSync(join(SRC, 'App.tsx'), 'utf8'))
  for (const m of app.matchAll(/<(Suspense|Topbar)\b/g)) {
    const before = app.slice(0, m.index)
    const depth = (before.match(/<PageBoundary\b/g) ?? []).length - (before.match(/<\/PageBoundary>/g) ?? []).length
    assert.ok(depth > 0, `App.tsx: <${m[1]}> ở vị trí ${m.index} chưa bọc <PageBoundary name="…"> (shared/PageBoundary.tsx): lỗi ở đó sẽ làm trắng cả app.`)
  }
  assert.ok((app.match(/<Suspense\b/g) ?? []).length > 0)
})
