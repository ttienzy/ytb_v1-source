import assert from 'node:assert/strict'
import { createServer, type AddressInfo } from 'node:net'
import { test } from 'node:test'
import { isProbeTarget, probe, tcpLatency } from './networkProbe.ts'

test('đo được máy đang nghe, trả null khi không tới được', async () => {
  const server = createServer((s) => s.destroy())
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const { port } = server.address() as AddressInfo
  const ms = await tcpLatency('127.0.0.1', port)
  assert.ok(ms !== null && ms >= 1 && ms < 1000, String(ms))
  await new Promise((r) => server.close(r))
  assert.equal(await tcpLatency('127.0.0.1', port), null)
  assert.equal(await tcpLatency('khong-ton-tai.invalid', 443, 1500), null)
})

test('renderer chỉ chọn được đích trong danh sách, không tự đưa host', async () => {
  assert.equal(isProbeTarget('flow'), true)
  for (const bad of ['evil.example.com', 'toString', '', null, 1]) assert.equal(isProbeTarget(bad), false, String(bad))
  assert.deepEqual(await probe(['evil.example.com', 'constructor']), {})
  assert.deepEqual(await probe('flow'), {})
})
