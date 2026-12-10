export type PippitOAuthPlatform = 'facebook' | 'tiktok' | 'instagram'

export interface PippitOtherBoundChannel {
  platform: PippitOAuthPlatform
  account_id: string
  account_email: string
  name: string
  avatar_key?: string
}

export interface PippitOAuthPopupResult {
  ok: boolean
  status: string
  message: string
  platform?: string
  platformUserId?: string
  closedByUser?: boolean
  reachedMetaSelect?: boolean
}

export interface ParsedCookiePair {
  name: string
  value: string
}

export interface ElectronProxyConfig {
  proxyRules: string
  username?: string
  password?: string
}

export type PippitOAuthUrlSignal =
  | {
      kind: 'complete'
      ok: boolean
      status: string
      platform: string
      platformUserId: string
      message: string
    }
  | {
      kind: 'meta_select'
      ok: true
      status: string
      platform: string
      platformUserId: string
    }

/** Partition riêng của popup OAuth: giữ cookie Facebook/TikTok/IG, chỉ thay cookie Pippit trước mỗi lượt mở. */
export const PIPPIT_OAUTH_PARTITION = 'persist:pippit-social-oauth'

const VALID_PLATFORMS = new Set<PippitOAuthPlatform>(['facebook', 'tiktok', 'instagram'])

const PIPPIT_COOKIE_DOMAINS = ['pippit.ai', 'capcut.com', 'capcutapi.com']

const ALLOWED_POPUP_DOMAINS = [
  'facebook.com',
  'fb.com',
  'messenger.com',
  'instagram.com',
  'tiktok.com',
  'pippit.ai',
  'capcut.com',
  'accounts.google.com',
  'appleid.apple.com',
]

export function isPippitOAuthPlatform(value: unknown): value is PippitOAuthPlatform {
  return typeof value === 'string' && VALID_PLATFORMS.has(value as PippitOAuthPlatform)
}

export function getPlatformDisplayName(platform: PippitOAuthPlatform): string {
  switch (platform) {
    case 'facebook':
      return 'Facebook Page'
    case 'tiktok':
      return 'TikTok'
    case 'instagram':
      return 'Instagram'
  }
}

export function parseCookieHeader(cookieHeader: string): ParsedCookiePair[] {
  if (!cookieHeader || typeof cookieHeader !== 'string') return []
  const seen = new Map<string, string>()
  for (const part of cookieHeader.split(';')) {
    const trimmed = part.trim()
    if (!trimmed) continue
    const eqIdx = trimmed.indexOf('=')
    if (eqIdx <= 0) continue
    const name = trimmed.slice(0, eqIdx).trim()
    const value = trimmed.slice(eqIdx + 1).trim()
    if (!name) continue
    seen.set(name, value)
  }
  return Array.from(seen, ([name, value]) => ({ name, value }))
}

function hostMatchesDomain(host: string, rootDomain: string): boolean {
  const clean = host.trim().toLowerCase().replace(/^\.+/, '')
  return clean === rootDomain || clean.endsWith(`.${rootDomain}`)
}

/** Chỉ nhận diện cookie thuộc Pippit/CapCut để xóa sạch trước mỗi tài khoản, tuyệt đối không động tới FB/TikTok/IG. */
export function isPippitCookieDomain(domain?: string | null): boolean {
  if (!domain) return false
  return PIPPIT_COOKIE_DOMAINS.some((root) => hostMatchesDomain(domain, root))
}

/** Dựng cấu hình `session.cookies.set` an toàn (hỗ trợ cả cookie `__Host-`). */
export function buildElectronCookieDetails(name: string, value: string): {
  url: string
  name: string
  value: string
  domain?: string
  path: string
  secure: boolean
  sameSite: 'no_restriction'
} {
  const base = {
    url: 'https://www.pippit.ai',
    name,
    value,
    path: '/',
    secure: true,
    sameSite: 'no_restriction' as const,
  }
  if (name.startsWith('__Host-')) {
    return base
  }
  return { ...base, domain: '.pippit.ai' }
}

/** Xóa chữ ký Electron/CreatorFlow khỏi User-Agent để Facebook/TikTok không coi là trình duyệt nhúng. */
export function sanitizeBrowserUserAgent(ua: string): string {
  const cleaned = (ua || '')
    .replace(/\s*Electron\/[^\s]+/gi, '')
    .replace(/\s*CreatorFlow[^\s]*/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
  if (cleaned) return cleaned
  return (
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36'
  )
}

/** Chuyển chuỗi proxy (host:port, host:port:user:pass, hoặc URL đầy đủ) sang định dạng Electron `setProxy`. */
export function parseProxyForElectron(rawProxy?: string | null): ElectronProxyConfig | null {
  const raw = (rawProxy || '').trim()
  if (!raw) return null

  let normalized = raw
  if (!raw.includes('://')) {
    const parts = raw.split(':')
    if (parts.length === 4) {
      const [host, port, user, pass] = parts
      normalized = `http://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${host}:${port}`
    } else {
      normalized = `http://${raw}`
    }
  }

  try {
    const parsed = new URL(normalized)
    if (!parsed.hostname) return null
    const scheme = parsed.protocol.replace(/:$/, '').toLowerCase()
    const portPart = parsed.port ? `:${parsed.port}` : ''
    const hostPort = `${parsed.hostname}${portPart}`
    const proxyRules =
      scheme === 'socks5' || scheme === 'socks4' || scheme === 'socks'
        ? `${scheme}://${hostPort}`
        : `http=${hostPort};https=${hostPort}`
    const username = parsed.username ? decodeURIComponent(parsed.username) : undefined
    const password = parsed.password ? decodeURIComponent(parsed.password) : undefined
    return {
      proxyRules,
      ...(username !== undefined ? { username } : {}),
      ...(password !== undefined ? { password } : {}),
    }
  } catch {
    return null
  }
}

export function mapPippitOAuthStatusMessage(status: string, platform?: string): string {
  const label = platform || 'kênh mạng xã hội'
  switch (status) {
    case 'success':
      return `Đã kết nối ${label} thành công!`
    case 'bind_account_limit':
      return 'Tài khoản Pippit này đã đạt giới hạn tối đa 3 kênh liên kết. Hãy gỡ bớt 1 kênh trước khi thêm mới.'
    case 'bind_account_exist':
      return 'Kênh mạng xã hội này đang được liên kết với một tài khoản Pippit khác. Hãy gỡ liên kết bên tài khoản cũ trước.'
    case 'insufficient_permissions':
      return 'Bạn chưa cấp đủ quyền cho Pippit trong hộp thoại xác nhận.'
    case 'region_not_support':
      return 'Khu vực hiện tại chưa được Pippit hỗ trợ liên kết kênh này.'
    case 'parameter_error':
      return 'Tham số xác thực OAuth không hợp lệ. Vui lòng thử lại.'
    case 'fail':
    default:
      return `Không thể hoàn tất kết nối ${label} (mã trạng thái: ${status || 'fail'}). Vui lòng thử lại.`
  }
}

/** Phân tích URL chuyển hướng từ Pippit để biết khi nào đang chọn Page Meta hay đã kết thúc OAuth. */
export function parsePippitOAuthResultUrl(rawUrl: string): PippitOAuthUrlSignal | null {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  } catch {
    return null
  }
  if (!hostMatchesDomain(parsed.hostname, 'pippit.ai')) {
    return null
  }

  const pathname = parsed.pathname.replace(/\/+$/, '').toLowerCase()
  const status = (parsed.searchParams.get('status') || '').trim()
  const platform = (parsed.searchParams.get('platform') || '').trim()
  const platformUserId = (parsed.searchParams.get('platform_user_id') || '').trim()

  if (pathname.endsWith('/thirdparty-oauth-result')) {
    const ok = status === 'success'
    return {
      kind: 'complete',
      ok,
      status: status || 'fail',
      platform,
      platformUserId,
      message: mapPippitOAuthStatusMessage(status || 'fail', platform),
    }
  }

  if (pathname.endsWith('/meta-select-page-bind')) {
    if (status === 'success') {
      return {
        kind: 'meta_select',
        ok: true,
        status: 'success',
        platform,
        platformUserId,
      }
    }
    return {
      kind: 'complete',
      ok: false,
      status: status || 'fail',
      platform,
      platformUserId,
      message: mapPippitOAuthStatusMessage(status || 'fail', platform),
    }
  }

  return null
}

/** Chỉ cho mở popup con trong cùng session OAuth đối với các domain xác thực hợp lệ. */
export function isAllowedOAuthPopupUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:') return false
    return ALLOWED_POPUP_DOMAINS.some((root) => hostMatchesDomain(parsed.hostname, root))
  } catch {
    return false
  }
}

/** Trích khóa tên tệp ảnh ổn định từ URL CDN (bỏ query ký ?oh= / ~tplv-...), bỏ qua ảnh mặc định. */
export function extractAvatarKey(avatarUrl?: string | null): string {
  const raw = (avatarUrl || '').trim()
  if (!raw) return ''
  const lower = raw.toLowerCase()
  if (
    lower.includes('rsrc.php') ||
    lower.includes('default_avatar') ||
    lower.includes('silhouette') ||
    lower.includes('placeholder')
  ) {
    return ''
  }
  const pathOnly = raw.split('?')[0].split('#')[0].replace(/\/+$/, '')
  let base = pathOnly.slice(pathOnly.lastIndexOf('/') + 1)
  const tildeIdx = base.indexOf('~')
  if (tildeIdx >= 0) base = base.slice(0, tildeIdx)
  base = base.trim().toLowerCase()
  return base.length >= 12 ? base : ''
}

export function normalizeChannelName(name?: string | null): string {
  return (name || '').trim().toLowerCase().replace(/\s+/g, ' ')
}

/** Tìm danh sách email tài khoản Pippit khác đã gắn kênh trùng với dòng đang xét (ưu tiên khớp avatar_key, dự phòng tên). */
export function matchOtherBoundAccounts(
  row: { name?: string | null; avatarUrl?: string | null },
  otherChannels: PippitOtherBoundChannel[]
): string[] {
  if (!otherChannels.length) return []
  const rowAvatar = extractAvatarKey(row.avatarUrl)
  const rowName = normalizeChannelName(row.name)
  const byAvatar: string[] = []
  const byName: string[] = []

  for (const ch of otherChannels) {
    const email = (ch.account_email || ch.account_id || '').trim()
    if (!email) continue
    const chAvatar = (ch.avatar_key || '').trim().toLowerCase()
    const chName = normalizeChannelName(ch.name)
    if (rowAvatar && chAvatar && rowAvatar === chAvatar) {
      if (!byAvatar.includes(email)) byAvatar.push(email)
    } else if (rowName && chName && rowName === chName) {
      if (!byName.includes(email)) byName.push(email)
    }
  }
  return byAvatar.length > 0 ? byAvatar : byName
}

/**
 * Tạo script tiêm vào trang `/meta-select-page-bind` của Pippit trong Electron Popup:
 * - Gắn nhãn "Đã nạp · <email>" cho mọi Page/IG đã tồn tại ở tài khoản Pippit khác.
 * - Mặc định khóa radio các dòng trùng để tránh chọn nhầm, kèm công tắc "Cho phép chọn trùng".
 */
export function buildMetaSelectDuplicateGuardScript(otherChannels: PippitOtherBoundChannel[]): string {
  const safeData = JSON.stringify(
    otherChannels.map((ch) => ({
      email: (ch.account_email || ch.account_id || '').trim(),
      name: normalizeChannelName(ch.name),
      avatarKey: (ch.avatar_key || '').trim().toLowerCase(),
    }))
  )
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')

  return `(() => {
  const OTHER_CHANNELS = ${safeData};
  if (!Array.isArray(OTHER_CHANNELS) || OTHER_CHANNELS.length === 0) return;

  if (typeof window.__cfPippitDupGuardCleanup === 'function') {
    try { window.__cfPippitDupGuardCleanup(); } catch {}
  }

  let allowDuplicate = false;

  const extractAvatarKey = (url) => {
    const raw = String(url || '').trim();
    if (!raw) return '';
    const lower = raw.toLowerCase();
    if (lower.includes('rsrc.php') || lower.includes('default_avatar') || lower.includes('silhouette') || lower.includes('placeholder')) return '';
    const pathOnly = raw.split('?')[0].split('#')[0].replace(/\\/+$/, '');
    let base = pathOnly.slice(pathOnly.lastIndexOf('/') + 1);
    const tildeIdx = base.indexOf('~');
    if (tildeIdx >= 0) base = base.slice(0, tildeIdx);
    base = base.trim().toLowerCase();
    return base.length >= 12 ? base : '';
  };

  const normName = (s) => String(s || '').trim().toLowerCase().replace(/\\s+/g, ' ');

  const findMatches = (nameText, avatarUrl) => {
    const aKey = extractAvatarKey(avatarUrl);
    const nKey = normName(nameText);
    const byAvatar = [];
    const byName = [];
    for (const ch of OTHER_CHANNELS) {
      if (!ch.email) continue;
      if (aKey && ch.avatarKey && aKey === ch.avatarKey) {
        if (!byAvatar.includes(ch.email)) byAvatar.push(ch.email);
      } else if (nKey && ch.name && nKey === ch.name) {
        if (!byName.includes(ch.email)) byName.push(ch.email);
      }
    }
    return byAvatar.length > 0 ? byAvatar : byName;
  };

  const getCleanCellText = (cell) => {
    const clone = cell.cloneNode(true);
    clone.querySelectorAll('.cf-dup-badge').forEach((el) => el.remove());
    return (clone.textContent || '').trim();
  };

  const styleId = 'cf-pippit-dup-style';
  if (!document.getElementById(styleId)) {
    const style = document.createElement('style');
    style.id = styleId;
    style.textContent = \`
      .cf-dup-banner {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin: 0 0 12px;
        padding: 9px 12px;
        border-radius: 8px;
        background: #fffbeb;
        border: 1px solid #fcd34d;
        color: #92400e;
        font-size: 12px;
        line-height: 1.4;
      }
      .cf-dup-toggle {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        cursor: pointer;
        font-weight: 600;
        color: #92400e;
        user-select: none;
      }
      .cf-dup-row td {
        background: #fffbeb !important;
      }
      .cf-dup-row.cf-dup-locked {
        opacity: 0.62;
      }
      .cf-dup-row.cf-dup-locked input[type="radio"],
      .cf-dup-row.cf-dup-locked .arco-radio {
        pointer-events: none !important;
        cursor: not-allowed !important;
      }
      .cf-dup-badge {
        display: inline-flex;
        align-items: center;
        margin-left: 8px;
        padding: 1px 7px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 600;
        background: #fef3c7;
        border: 1px solid #f59e0b;
        color: #b45309;
        white-space: nowrap;
        vertical-align: middle;
      }
    \`;
    (document.head || document.documentElement).appendChild(style);
  }

  const updateBanner = (dupCount) => {
    let banner = document.getElementById('cf-pippit-dup-banner');
    if (dupCount <= 0) {
      if (banner) banner.remove();
      return;
    }
    const anchor = document.querySelector('.arco-table') || document.querySelector('table');
    if (!anchor || !anchor.parentElement) return;
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'cf-pippit-dup-banner';
      banner.className = 'cf-dup-banner';
      const msg = document.createElement('span');
      msg.className = 'cf-dup-banner-text';
      const label = document.createElement('label');
      label.className = 'cf-dup-toggle';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = allowDuplicate;
      cb.addEventListener('change', () => {
        allowDuplicate = cb.checked;
        scan();
      });
      label.appendChild(cb);
      label.appendChild(document.createTextNode('Cho phép chọn trùng'));
      banner.appendChild(msg);
      banner.appendChild(label);
      anchor.parentElement.insertBefore(banner, anchor);
    }
    const msgEl = banner.querySelector('.cf-dup-banner-text');
    if (msgEl) {
      msgEl.textContent = allowDuplicate
        ? \`CreatorFlow: Đang mở khóa \${dupCount} kênh đã gắn ở tài khoản Pippit khác.\`
        : \`CreatorFlow: Đã khóa \${dupCount} kênh đã nạp ở tài khoản Pippit khác để tránh trùng.\`;
    }
  };

  const scan = () => {
    const rows = document.querySelectorAll('.meta-select-page-wrapper tbody tr, tbody tr');
    let dupCount = 0;
    const seenRows = new Set();

    rows.forEach((tr) => {
      if (seenRows.has(tr)) return;
      seenRows.add(tr);
      const tds = Array.from(tr.querySelectorAll('td'));
      if (tds.length < 2) return;

      const radio = tr.querySelector('input[type="radio"]');
      if (radio && tr.getAttribute('data-cf-native-checked') !== '1') {
        tr.setAttribute('data-cf-native-checked', '1');
        if (radio.disabled) {
          tr.setAttribute('data-cf-native-disabled', '1');
        }
      }
      // Bỏ qua dòng đã bị chính Pippit vô hiệu hóa (đã gắn sẵn vào tài khoản hiện tại).
      if (tr.getAttribute('data-cf-native-disabled') === '1') return;

      const img = tr.querySelector('img');
      const nameCell = [...tds].reverse().find((td) => !td.querySelector('input') && !td.querySelector('img')) || tds[tds.length - 1];
      if (!nameCell) return;

      const rawName = getCleanCellText(nameCell);
      const matches = findMatches(rawName, img ? img.getAttribute('src') : '');
      if (matches.length === 0) return;

      dupCount += 1;
      tr.setAttribute('data-cf-dup', '1');
      tr.classList.add('cf-dup-row');

      const host = nameCell.querySelector('.arco-table-cell') || nameCell;
      let badge = host.querySelector('.cf-dup-badge');
      const firstLabel = matches[0].split('@')[0] || matches[0];
      const badgeText = matches.length > 1
        ? \`Đã nạp · \${firstLabel} (+\${matches.length - 1})\`
        : \`Đã nạp · \${firstLabel}\`;
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'cf-dup-badge';
        host.appendChild(badge);
      }
      badge.textContent = badgeText;
      badge.title = \`Kênh này đã liên kết ở tài khoản Pippit: \${matches.join(', ')}\`;

      if (!allowDuplicate) {
        tr.classList.add('cf-dup-locked');
        tr.setAttribute('data-cf-locked', '1');
        if (radio) radio.disabled = true;
      } else {
        tr.classList.remove('cf-dup-locked');
        if (tr.getAttribute('data-cf-locked') === '1') {
          tr.removeAttribute('data-cf-locked');
          if (radio) radio.disabled = false;
        }
      }
    });

    updateBanner(dupCount);
  };

  const blockLockedClick = (ev) => {
    if (allowDuplicate) return;
    const target = ev.target;
    if (!target || typeof target.closest !== 'function') return;
    const lockedRow = target.closest('tr[data-cf-locked="1"]');
    if (lockedRow) {
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation();
    }
  };

  document.addEventListener('click', blockLockedClick, true);
  document.addEventListener('mousedown', blockLockedClick, true);

  let scheduled = false;
  const scheduleScan = () => {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      scan();
    });
  };

  const observer = new MutationObserver(scheduleScan);
  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }
  scan();
  const retryTimer = setInterval(scan, 800);
  setTimeout(() => clearInterval(retryTimer), 15000);

  window.__cfPippitDupGuardCleanup = () => {
    observer.disconnect();
    clearInterval(retryTimer);
    document.removeEventListener('click', blockLockedClick, true);
    document.removeEventListener('mousedown', blockLockedClick, true);
  };
})();`
}
