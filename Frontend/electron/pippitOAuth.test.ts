import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  buildElectronCookieDetails,
  buildMetaSelectDuplicateGuardScript,
  extractAvatarKey,
  getPlatformDisplayName,
  isAllowedOAuthPopupUrl,
  isPippitCookieDomain,
  isPippitOAuthPlatform,
  matchOtherBoundAccounts,
  parseCookieHeader,
  parsePippitOAuthResultUrl,
  parseProxyForElectron,
  sanitizeBrowserUserAgent,
} from './pippitOAuth.ts'

test('nhận diện nền tảng OAuth hợp lệ và tên hiển thị', () => {
  assert.equal(isPippitOAuthPlatform('facebook'), true)
  assert.equal(isPippitOAuthPlatform('tiktok'), true)
  assert.equal(isPippitOAuthPlatform('instagram'), true)
  assert.equal(isPippitOAuthPlatform('youtube'), false)
  assert.equal(isPippitOAuthPlatform(null), false)
  assert.equal(getPlatformDisplayName('facebook'), 'Facebook Page')
  assert.equal(getPlatformDisplayName('tiktok'), 'TikTok')
  assert.equal(getPlatformDisplayName('instagram'), 'Instagram')
})

test('parseCookieHeader giữ nguyên dấu = trong value và lọc rác', () => {
  const cookies = parseCookieHeader('sessionid=abc=123==; sid_tt=xyz; ; badcookie; sessionid=latest==')
  assert.deepEqual(cookies, [
    { name: 'sessionid', value: 'latest==' },
    { name: 'sid_tt', value: 'xyz' },
  ])
})

test('isPippitCookieDomain chỉ xóa cookie Pippit/CapCut, tuyệt đối không động tới FB/TikTok/IG', () => {
  assert.equal(isPippitCookieDomain('.pippit.ai'), true)
  assert.equal(isPippitCookieDomain('www.pippit.ai'), true)
  assert.equal(isPippitCookieDomain('.capcut.com'), true)
  assert.equal(isPippitCookieDomain('mon-sg.capcutapi.com'), true)

  assert.equal(isPippitCookieDomain('.facebook.com'), false)
  assert.equal(isPippitCookieDomain('.tiktok.com'), false)
  assert.equal(isPippitCookieDomain('.instagram.com'), false)
  assert.equal(isPippitCookieDomain('evilpippit.ai'), false)
  assert.equal(isPippitCookieDomain(''), false)
})

test('buildElectronCookieDetails không gắn domain cho __Host- cookie', () => {
  const normal = buildElectronCookieDetails('sessionid', 'v1')
  assert.equal(normal.domain, '.pippit.ai')
  assert.equal(normal.sameSite, 'no_restriction')
  assert.equal(normal.secure, true)

  const hostOnly = buildElectronCookieDetails('__Host-csrf', 'v2')
  assert.equal('domain' in hostOnly, false)
  assert.equal(hostOnly.url, 'https://www.pippit.ai')
})

test('sanitizeBrowserUserAgent loại bỏ Electron và CreatorFlow khỏi UA', () => {
  const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) CreatorFlow-AI/2.4.0 Chrome/138.0.0.0 Electron/38.0.0 Safari/537.36'
  const clean = sanitizeBrowserUserAgent(ua)
  assert.equal(clean.includes('Electron'), false)
  assert.equal(clean.includes('CreatorFlow'), false)
  assert.equal(clean.includes('Chrome/138.0.0.0'), true)
})

test('parseProxyForElectron hỗ trợ đủ các định dạng proxy phổ biến', () => {
  assert.equal(parseProxyForElectron(''), null)
  assert.deepEqual(parseProxyForElectron('1.2.3.4:8080'), {
    proxyRules: 'http=1.2.3.4:8080;https=1.2.3.4:8080',
  })
  assert.deepEqual(parseProxyForElectron('1.2.3.4:8080:myuser:myp@ss'), {
    proxyRules: 'http=1.2.3.4:8080;https=1.2.3.4:8080',
    username: 'myuser',
    password: 'myp@ss',
  })
  assert.deepEqual(parseProxyForElectron('socks5://u1:p1@9.8.7.6:1080'), {
    proxyRules: 'socks5://9.8.7.6:1080',
    username: 'u1',
    password: 'p1',
  })
})

test('parsePippitOAuthResultUrl phân biệt chọn Page Meta, thành công và các mã lỗi', () => {
  assert.equal(parsePippitOAuthResultUrl('https://www.facebook.com/v19.0/dialog/oauth?client_id=1'), null)
  assert.equal(parsePippitOAuthResultUrl('https://www.pippit.ai/api/account/v1/third_party_platform_authorization?code=123'), null)

  // Meta chọn Page: giữ popup mở
  const select = parsePippitOAuthResultUrl('https://www.pippit.ai/meta-select-page-bind?status=success&platform=FacebookPage&platform_user_id=999')
  assert.deepEqual(select, {
    kind: 'meta_select',
    ok: true,
    status: 'success',
    platform: 'FacebookPage',
    platformUserId: '999',
  })

  // Meta thất bại (hủy hoặc cookie lỗi): kết thúc ngay
  const metaFail = parsePippitOAuthResultUrl('https://www.pippit.ai/meta-select-page-bind?status=fail&platform=FacebookPage')
  assert.equal(metaFail?.kind, 'complete')
  assert.equal(metaFail?.ok, false)

  // TikTok / Meta kết thúc thành công
  const ok = parsePippitOAuthResultUrl('https://www.pippit.ai/en/thirdparty-oauth-result?status=success&platform=TikTok&platform_user_id=4056')
  assert.equal(ok?.kind, 'complete')
  assert.equal(ok?.ok, true)
  assert.equal(ok?.platformUserId, '4056')

  // Lỗi vượt giới hạn 3 kênh
  const limitErr = parsePippitOAuthResultUrl('https://www.pippit.ai/thirdparty-oauth-result?status=bind_account_limit&platform=TikTok')
  assert.equal(limitErr?.kind, 'complete')
  assert.equal(limitErr?.ok, false)
  assert.ok(limitErr && 'message' in limitErr && limitErr.message.includes('3 kênh'))

  // Lỗi kênh đã gắn ở acc Pippit khác
  const existErr = parsePippitOAuthResultUrl('https://www.pippit.ai/thirdparty-oauth-result?status=bind_account_exist&platform=FacebookPage')
  assert.equal(existErr?.kind, 'complete')
  assert.equal(existErr?.ok, false)
  assert.ok(existErr && 'message' in existErr && existErr.message.includes('tài khoản Pippit khác'))
})

test('isAllowedOAuthPopupUrl chỉ cho phép domain OAuth hợp lệ qua HTTPS', () => {
  assert.equal(isAllowedOAuthPopupUrl('https://www.facebook.com/login.php'), true)
  assert.equal(isAllowedOAuthPopupUrl('https://www.tiktok.com/v2/auth/authorize'), true)
  assert.equal(isAllowedOAuthPopupUrl('https://accounts.google.com/o/oauth2/auth'), true)
  assert.equal(isAllowedOAuthPopupUrl('http://www.facebook.com/login.php'), false)
  assert.equal(isAllowedOAuthPopupUrl('https://evil.example.com/phish'), false)
})

test('extractAvatarKey trích tên ảnh gốc FB/TikTok và bỏ qua ảnh mặc định', () => {
  assert.equal(
    extractAvatarKey(
      'https://scontent-sin6-2.xx.fbcdn.net/v/t39.30808-1/785946295_1765623001122795_2276086770353276951_n.jpg?stp=cp0&oh=00_AQU'
    ),
    '785946295_1765623001122795_2276086770353276951_n.jpg'
  )
  assert.equal(
    extractAvatarKey(
      'https://p16-common-sign.tiktokcdn.com/tos-alisg-avt-0068/84ee16cf0de3e7de577077347a944db9~tplv-tiktokx-cropcenter:168:168.jpeg?x-expires=1'
    ),
    '84ee16cf0de3e7de577077347a944db9'
  )
  assert.equal(extractAvatarKey('https://static.xx.fbcdn.net/rsrc.php/v3/default.png'), '')
  assert.equal(extractAvatarKey(''), '')
})

test('matchOtherBoundAccounts khớp chính xác theo avatar và dự phòng theo tên', () => {
  const others = [
    {
      platform: 'facebook' as const,
      account_id: 'pip_jztl',
      account_email: 'pippit_jztl@emalupe.com',
      name: 'Căn Bếp Nhỏ',
      avatar_key: '785946295_1765623001122795_2276086770353276951_n.jpg',
    },
    {
      platform: 'facebook' as const,
      account_id: 'pip_other',
      account_email: 'pippit_other@emalupe.com',
      name: 'Ẩm Thực Review',
      avatar_key: '',
    },
  ]

  // Khớp kể cả khi Page đổi tên nhưng ảnh đại diện giống nhau
  assert.deepEqual(
    matchOtherBoundAccounts(
      {
        name: 'Căn Bếp Nhỏ Official',
        avatarUrl:
          'https://scontent.xx.fbcdn.net/v/785946295_1765623001122795_2276086770353276951_n.jpg?oh=newtoken',
      },
      others
    ),
    ['pippit_jztl@emalupe.com']
  )

  // Khớp theo tên chuẩn hóa khi không có avatar
  assert.deepEqual(
    matchOtherBoundAccounts({ name: '  ẩm   thực review ', avatarUrl: '' }, others),
    ['pippit_other@emalupe.com']
  )

  // Không trùng
  assert.deepEqual(matchOtherBoundAccounts({ name: 'Spend Smarter', avatarUrl: '' }, others), [])
})

test('buildMetaSelectDuplicateGuardScript sinh JS hợp lệ cú pháp', () => {
  const script = buildMetaSelectDuplicateGuardScript([
    {
      platform: 'facebook',
      account_id: 'pip_jztl',
      account_email: 'pippit_jztl@emalupe.com',
      name: 'Căn Bếp Nhỏ',
      avatar_key: '785946295_1765623001122795_2276086770353276951_n.jpg',
    },
  ])
  // Kiểm tra parse JS không có lỗi cú pháp
  assert.doesNotThrow(() => new Function(script))
  assert.ok(script.includes('pippit_jztl@emalupe.com'))
  assert.ok(script.includes('Cho phép chọn trùng'))
})
