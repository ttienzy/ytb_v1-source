import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, Notification, session, shell } from 'electron'
import type { AppUpdater } from 'electron-updater'
import { isNewerVersion } from './version.ts'
import { probe } from './networkProbe.ts'
import {
  buildElectronCookieDetails,
  buildMetaSelectDuplicateGuardScript,
  getPlatformDisplayName,
  isAllowedOAuthPopupUrl,
  isPippitCookieDomain,
  isPippitOAuthPlatform,
  parseCookieHeader,
  parsePippitOAuthResultUrl,
  parseProxyForElectron,
  PIPPIT_OAUTH_PARTITION,
  sanitizeBrowserUserAgent,
  type PippitOAuthPlatform,
  type PippitOAuthPopupResult,
  type PippitOtherBoundChannel,
} from './pippitOAuth.ts'
import { basename, delimiter, join } from 'node:path'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import http from 'node:http'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { autoUpdater } = require('electron-updater') as { autoUpdater: AppUpdater }

declare const __APP_VERSION__: string | undefined
declare const __GITHUB_REPO__: { owner: string; repo: string } | undefined

function getAppIcon() {
  const candidates = [
    join(__dirname, '../resources/icon.ico'),
    join(__dirname, '../../assets/forever.ico'),
    join(app.getAppPath(), 'resources/icon.ico'),
    'D:\\GOOGLE SEARCH\\tools\\assets\\forever.ico',
    join(__dirname, '../../assets/forever.png'),
    join(__dirname, '../resources/icon.png'),
    join(app.getAppPath(), '../assets/forever.png'),
    join(app.getAppPath(), 'resources/icon.png'),
    join(app.getAppPath(), 'public/forever.png'),
    join(process.cwd(), 'assets/forever.png'),
    join(process.cwd(), '../assets/forever.png'),
    'D:\\GOOGLE SEARCH\\tools\\assets\\forever.png',
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      try {
        const img = nativeImage.createFromPath(candidate)
        if (!img.isEmpty()) return img
      } catch {
        /* continue */
      }
    }
  }
  return undefined
}

let mainWindow: BrowserWindow | null = null
let activePippitOAuthWindow: BrowserWindow | null = null
const backendProcesses: ChildProcess[] = []
let voiceProcessStarted = false
type UpdaterStatusPayload = {
  status: 'checking' | 'available' | 'up_to_date' | 'downloading' | 'downloaded' | 'error' | 'idle'
  version?: string
  releaseDate?: string
  releaseNotes?: string | null
  percent?: number
  bytesPerSecond?: number
  transferred?: number
  total?: number
  message?: string
  isDev?: boolean
  currentVersion?: string
}
let latestUpdaterStatus: UpdaterStatusPayload = { status: 'idle' }
let updateNotification: Notification | null = null
let lastNotifiedUpdateVersion = ''

const configuredBackendPort = Number.parseInt(process.env.BACKEND_PORT || process.env.PORT || '8000', 10)
const backendPort = Number.isFinite(configuredBackendPort) && configuredBackendPort > 0 ? configuredBackendPort : 8000
const backendHost = process.env.BACKEND_HOST?.trim() || '127.0.0.1'
const backendUrl = (process.env.BACKEND_URL?.trim() || `http://${backendHost}:${backendPort}`).replace(/\/+$/, '')
const backendReadyUrl = `${backendUrl}/api/workflow/config`

/** Diệt cả cây tiến trình trên Windows / Linux khi app thoát */
function killProcessTree(pid?: number) {
  if (!pid) return
  if (process.platform === 'win32') {
    try {
      // spawnSync (không phải spawn): Electron PHẢI đợi taskkill hoàn thành trước khi
      // app.quit() chạy, nếu không backend_server.exe sẽ sống sót thành tiến trình mồ côi.
      spawnSync('taskkill', ['/T', '/F', '/PID', String(pid)], {
        stdio: 'ignore',
        shell: false,
        windowsHide: true,
        timeout: 5000,
      })
    } catch {
      /* ignore */
    }
  } else {
    try {
      process.kill(-pid, 'SIGKILL')
    } catch {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        /* ignore */
      }
    }
  }
}

/** Tự động khởi chạy Backend Server trong môi trường đóng gói (Production) */
function isBackendReady(timeoutMs = 1200): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get(backendReadyUrl, (res) => {
      const ready = res.statusCode !== undefined && res.statusCode >= 200 && res.statusCode < 300
      res.resume()
      resolve(ready)
    })
    req.on('error', () => resolve(false))
    req.setTimeout(timeoutMs, () => {
      req.destroy()
      resolve(false)
    })
  })
}

async function waitForBackend(maxAttempts = 30, intervalMs = 300): Promise<boolean> {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (await isBackendReady()) return true
    if (attempt < maxAttempts - 1) await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
  return false
}

function findDevBackendDir(): string | null {
  const candidates = [
    join(process.cwd(), '..', 'Backend'),
    join(app.getAppPath(), '..', 'Backend'),
    join(__dirname, '..', '..', '..', 'Backend'),
  ]
  return candidates.find((candidate) => existsSync(join(candidate, 'run_server.py'))) || null
}

function spawnDevelopmentBackend() {
  const backendDir = findDevBackendDir()
  if (!backendDir) {
    console.error('[Electron] Backend source directory not found; set BACKEND_URL or start Backend manually.')
    return
  }

  const venvPython = join(backendDir, '.venv', 'Scripts', 'python.exe')
  const python = process.env.WORKFLOW_PYTHON?.trim() || (existsSync(venvPython) ? venvPython : 'python')
  try {
    const backendProc = spawn(python, ['run_server.py'], {
      cwd: backendDir,
      windowsHide: true,
      stdio: 'pipe',
      env: {
        ...process.env,
        PORT: String(backendPort),
        HOST: backendHost,
      },
    })
    backendProc.stdout?.on('data', (data) => console.log(`[Backend] ${String(data).trimEnd()}`))
    backendProc.stderr?.on('data', (data) => console.error(`[Backend] ${String(data).trimEnd()}`))
    backendProc.on('error', (err) => console.error('[Electron] Failed to start development backend:', err))
    backendProcesses.push(backendProc)
    console.log(`[Electron] Started development backend (PID: ${backendProc.pid})`)
  } catch (err) {
    console.error('[Electron] Failed to start development backend:', err)
  }
}

async function startProductionBackend() {
  if (!app.isPackaged) {
    if (!await isBackendReady()) spawnDevelopmentBackend()
    if (!await waitForBackend()) console.error(`[Electron] Backend did not become ready at ${backendReadyUrl}`)
    return
  }

  const userDataDir = app.getPath('userData')
  const resourcesDir = process.resourcesPath
  const binDir = join(resourcesDir, 'bin')
  const watermarkModulesDir = join(resourcesDir, 'watermark-runtime', 'node_modules')
  const watermarkGwrScript = join(watermarkModulesDir, '@pilio', 'gemini-watermark-remover', 'bin', 'gwr.mjs')
  const watermarkBrowsersDir = join(watermarkModulesDir, 'playwright-core', '.local-browsers')

  const backendExe = join(binDir, 'backend_server.exe')
  if (existsSync(backendExe)) {
    try {
      const backendProc = spawn(backendExe, [], {
        cwd: binDir,
        windowsHide: true,
        stdio: 'ignore',
        env: {
          ...process.env,
          APP_DATA_DIR: userDataDir,
          PORT: String(backendPort),
          HOST: backendHost,
          WATERMARK_NODE_PATH: process.execPath,
          WATERMARK_NODE_IS_ELECTRON: '1',
          WATERMARK_GWR_SCRIPT: watermarkGwrScript,
          WATERMARK_PLAYWRIGHT_BROWSERS_PATH: watermarkBrowsersDir,
          PLAYWRIGHT_BROWSERS_PATH: watermarkBrowsersDir,
          PARENT_PID: String(process.pid),
        },
      })
      backendProcesses.push(backendProc)
      console.log(`[Electron] Started backend process (PID: ${backendProc.pid})`)
    } catch (err) {
      console.error('[Electron] Failed to start backend_server.exe:', err)
    }
  }

  if (!await waitForBackend()) console.error(`[Electron] Backend did not become ready at ${backendReadyUrl}`)

}

function startPackagedVoiceService() {
  if (!app.isPackaged || voiceProcessStarted) return
  const userDataDir = app.getPath('userData')
  const binDir = join(process.resourcesPath, 'bin')
  const voiceExe = join(binDir, 'voice_server.exe')
  if (existsSync(voiceExe)) {
    voiceProcessStarted = true
    try {
      const ffmpegExe = join(binDir, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')
      const voicePath = [binDir, process.env.PATH].filter(Boolean).join(delimiter)
      const voiceProc = spawn(voiceExe, [], {
        cwd: binDir,
        windowsHide: true,
        stdio: 'ignore',
        env: {
          ...process.env,
          APP_DATA_DIR: userDataDir,
          HF_HOME: join(userDataDir, 'voice_data', 'models'),
          PATH: voicePath,
          PORT: '8001',
          HOST: '127.0.0.1',
          ...(existsSync(ffmpegExe) ? { FFMPEG_PATH: ffmpegExe } : {}),
        },
      })
      backendProcesses.push(voiceProc)
      console.log(`[Electron] Started voice process (PID: ${voiceProc.pid})`)
    } catch (err) {
      voiceProcessStarted = false
      console.error('[Electron] Failed to start voice_server.exe:', err)
    }
  }
}

function getPreloadPath(): string {
  const candidates = [
    join(__dirname, '../preload/preload.cjs'),
    join(__dirname, '../preload/preload.mjs'),
    join(__dirname, '../preload/preload.js'),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return join(__dirname, '../preload/preload.cjs')
}

function createWindow() {
  const appIcon = getAppIcon()

  mainWindow = new BrowserWindow({
    title: 'CreatorFlow AI',
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    ...(appIcon ? { icon: appIcon } : {}),
    webPreferences: {
      preload: getPreloadPath(),
      sandbox: false,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  // Ẩn thanh menu ứng dụng (File, Edit, View, Window, Help)
  mainWindow.removeMenu()

  if (appIcon) {
    try {
      mainWindow.setIcon(appIcon)
    } catch {
      /* ignore */
    }
  }

  // Avoid exposing Chromium's first incomplete paint. The renderer can prepare
  // the stable Dashboard shell/skeleton before the window becomes visible.
  mainWindow.once('ready-to-show', () => {
    // Open the main app maximized on startup while preserving the normal
    // Windows title bar controls (minimize, restore/maximize, close).
    mainWindow?.maximize()
    mainWindow?.show()
    // Loading the ONNX voice model is disk/CPU intensive. Give Chromium's
    // first Dashboard paint a short uncontested window, then start TTS.
    setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) startPackagedVoiceService()
    }, 750)
    // Check silently after startup. The status is cached for the Settings page,
    // and an OS notification is shown when a newer release is available.
    if (app.isPackaged) {
      setTimeout(() => {
        void checkForUpdatesNow()
      }, 4_000)
    }
  })

  // Mở các liên kết ngoài (Telegram, GitHub, Google Drive...) bằng trình duyệt mặc định
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  // Phím tắt Debug: F12 hoặc Ctrl+Shift+I để mở DevTools, F5 hoặc Ctrl+R để reload
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type === 'keyDown') {
      if (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i')) {
        mainWindow?.webContents.toggleDevTools()
        event.preventDefault()
      } else if (input.key === 'F5' || (input.control && input.key.toLowerCase() === 'r')) {
        mainWindow?.webContents.reload()
        event.preventDefault()
      }
    }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

ipcMain.handle('video:choose-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow ?? undefined, { properties: ['openDirectory', 'createDirectory'] })
  return result.canceled ? null : result.filePaths[0]
})
ipcMain.handle('network:probe', (_event, targets: unknown) => probe(targets))
ipcMain.handle('video:get-default-folder', () => app.getPath('downloads'))

ipcMain.handle('video:save-file', async (_event, payload: { folder: string; name: string; data: ArrayBuffer }) => {
  const safeName = basename(payload.name).replace(/[<>:"/\\|?*]+/g, '_')
  const target = join(payload.folder, safeName)
  await writeFile(target, Buffer.from(payload.data))
  return target
})

type PippitOAuthBackendSession = {
  account_id: string
  email: string
  platform: PippitOAuthPlatform
  oauth_url: string
  cookie_header: string
  proxy?: string
  media_limit?: number
  connected_count?: number
  other_bound_channels?: PippitOtherBoundChannel[]
}

async function replacePippitCookiesOnly(oauthSession: Electron.Session, cookieHeader: string): Promise<void> {
  const existing = await oauthSession.cookies.get({})
  const pippitCookies = existing.filter((c) => isPippitCookieDomain(c.domain))
  await Promise.allSettled(
    pippitCookies.map((c) => {
      const proto = c.secure ? 'https' : 'http'
      const host = (c.domain || 'www.pippit.ai').replace(/^\.+/, '')
      const url = `${proto}://${host}${c.path || '/'}`
      return oauthSession.cookies.remove(url, c.name)
    })
  )

  const freshPairs = parseCookieHeader(cookieHeader)
  await Promise.allSettled(
    freshPairs.map((pair) => oauthSession.cookies.set(buildElectronCookieDetails(pair.name, pair.value)))
  )
}

async function fetchPippitOAuthSession(accountId: string, platform: PippitOAuthPlatform): Promise<PippitOAuthBackendSession> {
  const endpoint = `${backendUrl}/api/pippit/accounts/${encodeURIComponent(accountId)}/oauth-session`
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ platform }),
  })
  const data = (await res.json().catch(() => ({}))) as Partial<PippitOAuthBackendSession> & { detail?: string }
  if (!res.ok) {
    throw new Error(data.detail || `Không chuẩn bị được phiên OAuth (HTTP ${res.status}).`)
  }
  if (!data.oauth_url || !data.cookie_header) {
    throw new Error('Backend không trả về đầy đủ URL OAuth hoặc cookie phiên Pippit.')
  }
  return data as PippitOAuthBackendSession
}

ipcMain.handle(
  'pippit:open-oauth',
  async (_event, payload: { accountId?: unknown; platform?: unknown }): Promise<PippitOAuthPopupResult> => {
    const accountId = typeof payload?.accountId === 'string' ? payload.accountId.trim() : ''
    const platform = payload?.platform
    if (!accountId || !isPippitOAuthPlatform(platform)) {
      return { ok: false, status: 'invalid_args', message: 'Thiếu tài khoản Pippit hoặc nền tảng không hợp lệ.' }
    }

    if (activePippitOAuthWindow && !activePippitOAuthWindow.isDestroyed()) {
      activePippitOAuthWindow.focus()
      return {
        ok: false,
        status: 'busy',
        message: 'Đang có một cửa sổ kết nối kênh mở sẵn. Hãy hoàn tất hoặc đóng cửa sổ đó trước.',
      }
    }

    let sessionData: PippitOAuthBackendSession
    try {
      sessionData = await fetchPippitOAuthSession(accountId, platform)
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err || 'Không thể khởi tạo phiên kết nối kênh.')
      return { ok: false, status: 'prepare_failed', message: msg }
    }

    const oauthSession = session.fromPartition(PIPPIT_OAUTH_PARTITION)
    const cleanUa = sanitizeBrowserUserAgent(oauthSession.getUserAgent())
    oauthSession.setUserAgent(cleanUa)

    try {
      await replacePippitCookiesOnly(oauthSession, sessionData.cookie_header)
    } catch (err) {
      console.error('[Electron][PippitOAuth] Cookie injection failed:', err)
      return { ok: false, status: 'cookie_error', message: 'Không thể nạp phiên Pippit vào cửa sổ kết nối.' }
    }

    const proxyCfg = parseProxyForElectron(sessionData.proxy)
    try {
      if (proxyCfg) {
        await oauthSession.setProxy({ proxyRules: proxyCfg.proxyRules })
      } else {
        await oauthSession.setProxy({ mode: 'system' })
      }
    } catch (err) {
      console.warn('[Electron][PippitOAuth] Proxy setup warning:', err)
    }

    const platformLabel = getPlatformDisplayName(platform)
    const appIcon = getAppIcon()

    return await new Promise<PippitOAuthPopupResult>((resolve) => {
      let settled = false
      let reachedMetaSelect = false
      let closeTimer: NodeJS.Timeout | null = null

      const finish = (result: PippitOAuthPopupResult, closeDelayMs = 0) => {
        if (settled) return
        settled = true
        if (closeTimer) clearTimeout(closeTimer)
        const finalize = () => {
          if (popup && !popup.isDestroyed()) {
            popup.close()
          }
          resolve(result)
        }
        if (closeDelayMs > 0) {
          closeTimer = setTimeout(finalize, closeDelayMs)
        } else {
          finalize()
        }
      }

      const popup = new BrowserWindow({
        title: `Kết nối ${platformLabel} · ${sessionData.email}`,
        width: 580,
        height: 760,
        minWidth: 440,
        minHeight: 560,
        parent: mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined,
        modal: false,
        show: true,
        autoHideMenuBar: true,
        ...(appIcon ? { icon: appIcon } : {}),
        webPreferences: {
          partition: PIPPIT_OAUTH_PARTITION,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
        },
      })

      activePippitOAuthWindow = popup
      popup.removeMenu()
      popup.webContents.setUserAgent(cleanUa)

      if (proxyCfg?.username !== undefined) {
        popup.webContents.on('login', (event, _details, authInfo, callback) => {
          if (authInfo.isProxy) {
            event.preventDefault()
            callback(proxyCfg.username || '', proxyCfg.password || '')
          }
        })
      }

      popup.webContents.setWindowOpenHandler(({ url }) => {
        if (isAllowedOAuthPopupUrl(url)) {
          return {
            action: 'allow',
            overrideBrowserWindowOptions: {
              parent: popup,
              width: 520,
              height: 680,
              autoHideMenuBar: true,
              webPreferences: {
                partition: PIPPIT_OAUTH_PARTITION,
                sandbox: true,
                contextIsolation: true,
                nodeIntegration: false,
              },
            },
          }
        }
        shell.openExternal(url)
        return { action: 'deny' }
      })

      popup.webContents.on('did-create-window', (childWin) => {
        childWin.removeMenu()
        childWin.webContents.setUserAgent(cleanUa)
      })

      const otherBoundChannels = Array.isArray(sessionData.other_bound_channels)
        ? sessionData.other_bound_channels
        : []

      const injectMetaDuplicateGuard = () => {
        if (settled || popup.isDestroyed() || otherBoundChannels.length === 0) return
        const currentUrl = popup.webContents.getURL()
        const sig = parsePippitOAuthResultUrl(currentUrl)
        if (!sig || sig.kind !== 'meta_select') return
        const script = buildMetaSelectDuplicateGuardScript(otherBoundChannels)
        void popup.webContents.executeJavaScript(script).catch(() => {
          /* ignore if page navigated away mid-injection */
        })
      }

      const handleUrl = (url: string) => {
        if (settled) return
        const signal = parsePippitOAuthResultUrl(url)
        if (!signal) return
        if (signal.kind === 'meta_select') {
          reachedMetaSelect = true
          if (!popup.isDestroyed()) {
            popup.setTitle(`Chọn ${platformLabel} muốn gắn · ${sessionData.email}`)
          }
          return
        }
        finish(
          {
            ok: signal.ok,
            status: signal.status,
            platform: signal.platform || platform,
            platformUserId: signal.platformUserId,
            message: signal.message,
            reachedMetaSelect,
          },
          signal.ok ? 650 : 350
        )
      }

      popup.webContents.on('will-redirect', (_e, url) => handleUrl(url))
      popup.webContents.on('did-redirect-navigation', (_e, url) => handleUrl(url))
      popup.webContents.on('did-navigate', (_e, url) => {
        handleUrl(url)
        injectMetaDuplicateGuard()
      })
      popup.webContents.on('did-finish-load', () => {
        injectMetaDuplicateGuard()
      })

      popup.webContents.on('did-fail-load', (_e, errorCode, errorDescription, _validatedURL, isMainFrame) => {
        // -3 = ERR_ABORTED (xảy ra bình thường khi 301/302 redirect)
        if (!isMainFrame || errorCode === -3 || settled) return
        finish({
          ok: false,
          status: 'load_error',
          message: `Không tải được trang xác thực (${errorDescription || `code ${errorCode}`}). Kiểm tra mạng hoặc proxy.`,
          reachedMetaSelect,
        })
      })

      popup.on('closed', () => {
        if (activePippitOAuthWindow === popup) {
          activePippitOAuthWindow = null
        }
        if (closeTimer) {
          clearTimeout(closeTimer)
          closeTimer = null
        }
        if (!settled) {
          settled = true
          resolve({
            ok: false,
            status: 'cancelled',
            closedByUser: true,
            reachedMetaSelect,
            message: 'Bạn đã đóng cửa sổ kết nối kênh.',
          })
        }
      })

      void popup.loadURL(sessionData.oauth_url, { userAgent: cleanUa }).catch((err: unknown) => {
        if (settled) return
        const msg = err instanceof Error ? err.message : String(err || '')
        if (/ERR_ABORTED/i.test(msg)) return
        finish({
          ok: false,
          status: 'load_error',
          message: `Không mở được trang OAuth: ${msg}`,
        })
      })
    })
  }
)

ipcMain.handle('pippit:clear-oauth-session', async () => {
  if (activePippitOAuthWindow && !activePippitOAuthWindow.isDestroyed()) {
    activePippitOAuthWindow.close()
  }
  const oauthSession = session.fromPartition(PIPPIT_OAUTH_PARTITION)
  await oauthSession.clearStorageData({
    storages: ['cookies', 'localstorage', 'indexdb', 'serviceworkers', 'cachestorage'],
  })
  return { ok: true }
})

function setupAutoUpdater() {
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.disableDifferentialDownload = true
  autoUpdater.disableWebInstaller = true

  autoUpdater.on('checking-for-update', () => {
    publishUpdaterStatus({ status: 'checking', currentVersion: app.getVersion() })
  })

  autoUpdater.on('update-available', (info) => {
    const payload: UpdaterStatusPayload = {
      status: 'available',
      version: info.version,
      releaseDate: info.releaseDate,
      releaseNotes: info.releaseNotes,
      currentVersion: app.getVersion(),
    }
    publishUpdaterStatus(payload)
    showUpdateNotification(info.version)
  })

  autoUpdater.on('update-not-available', (info) => {
    publishUpdaterStatus({
      status: 'up_to_date',
      version: info.version,
      currentVersion: app.getVersion(),
    })
  })

  autoUpdater.on('download-progress', (progress) => {
    publishUpdaterStatus({
      status: 'downloading',
      percent: Math.round(progress.percent),
      bytesPerSecond: progress.bytesPerSecond,
      transferred: progress.transferred,
      total: progress.total,
    })
  })

  autoUpdater.on('update-downloaded', (info) => {
    publishUpdaterStatus({
      status: 'downloaded',
      version: info.version,
      releaseNotes: info.releaseNotes,
    })
  })

  autoUpdater.on('error', (err) => {
    console.error('[AutoUpdater] Error:', err)
    publishUpdaterStatus({
      status: 'error',
      message: getFriendlyUpdaterError(err),
      currentVersion: app.getVersion(),
    })
  })
}

function publishUpdaterStatus(payload: UpdaterStatusPayload) {
  latestUpdaterStatus = payload
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('updater:status', payload)
  }
}

function showUpdateNotification(version: string) {
  if (!Notification.isSupported() || lastNotifiedUpdateVersion === version) return
  lastNotifiedUpdateVersion = version
  updateNotification = new Notification({
    title: 'CreatorFlow AI có bản cập nhật mới',
    body: `Phiên bản ${version} đã sẵn sàng. Mở Cài đặt để tải và cài đặt.`,
    icon: getAppIcon(),
  })
  updateNotification.on('click', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
  })
  updateNotification.on('close', () => {
    updateNotification = null
  })
  updateNotification.show()
}

function getFriendlyUpdaterError(error: unknown): string {
  const rawMessage = error instanceof Error ? error.message : String(error || '')
  if (/404|not found|latest\.yml/i.test(rawMessage)) {
    return 'Không thể truy cập nguồn cập nhật (HTTP 404). Kho phát hành có thể đang để riêng tư hoặc thiếu tệp latest.yml.'
  }
  return rawMessage || 'Có lỗi xảy ra khi kiểm tra hoặc tải bản cập nhật.'
}

ipcMain.handle('updater:get-app-version', () => {
  return app.getVersion()
})

ipcMain.handle('updater:get-status', () => latestUpdaterStatus)

let devSimTimer: NodeJS.Timeout | null = null

function simulateDevDownload() {
  if (devSimTimer) clearInterval(devSimTimer)
  let percent = 0
  const total = 480000000
  publishUpdaterStatus({
    status: 'downloading',
    percent: 0,
    bytesPerSecond: 15000000,
    transferred: 0,
    total,
    isDev: true,
  })
  devSimTimer = setInterval(() => {
    percent += 20
    if (percent >= 100) {
      if (devSimTimer) clearInterval(devSimTimer)
      devSimTimer = null
      publishUpdaterStatus({
        status: 'downloaded',
        version: latestUpdaterStatus.version || app.getVersion(),
        releaseNotes: latestUpdaterStatus.releaseNotes,
        isDev: true,
      })
    } else {
      publishUpdaterStatus({
        status: 'downloading',
        percent,
        bytesPerSecond: 16500000,
        transferred: Math.round((total * percent) / 100),
        total,
        isDev: true,
      })
    }
  }, 400)
}

async function checkForUpdatesNow(): Promise<UpdaterStatusPayload> {
  if (!app.isPackaged) {
    try {
      const owner = typeof __GITHUB_REPO__ !== 'undefined' && __GITHUB_REPO__?.owner ? __GITHUB_REPO__.owner : 'ttienzy'
      const repo = typeof __GITHUB_REPO__ !== 'undefined' && __GITHUB_REPO__?.repo ? __GITHUB_REPO__.repo : 'ytb_v1-source'
      const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/releases/latest`, {
        headers: { 'User-Agent': 'CreatorFlow-App' },
      })
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`)
      }
      const data = (await res.json()) as { tag_name?: string; name?: string; body?: string; published_at?: string }
      // Chỉ báo "có bản mới" khi bản trên GitHub MỚI HƠN (trước đây dùng !== nên máy dev chạy 2.1.0 vẫn thấy "có bản mới v2.0.0")
      if (data.tag_name && isNewerVersion(data.tag_name, app.getVersion())) {
        const payload: UpdaterStatusPayload = {
          status: 'available',
          isDev: true,
          currentVersion: app.getVersion(),
          version: data.tag_name,
          releaseDate: data.published_at,
          releaseNotes: data.body,
        }
        publishUpdaterStatus(payload)
        return payload
      }
      const payload: UpdaterStatusPayload = { status: 'up_to_date', currentVersion: app.getVersion() }
      publishUpdaterStatus(payload)
      return payload
    } catch (err: unknown) {
      const payload: UpdaterStatusPayload = {
        status: 'error',
        message: getFriendlyUpdaterError(err),
        currentVersion: app.getVersion(),
      }
      publishUpdaterStatus(payload)
      return payload
    }
  }

  try {
    const result = await autoUpdater.checkForUpdates()
    if (!result) {
      const payload: UpdaterStatusPayload = {
        status: 'error',
        message: 'Máy chủ cập nhật không trả về thông tin phiên bản.',
        currentVersion: app.getVersion(),
      }
      publishUpdaterStatus(payload)
      return payload
    }
    const payload: UpdaterStatusPayload = {
      status: result.isUpdateAvailable ? 'available' : 'up_to_date',
      version: result.updateInfo.version,
      releaseDate: result.updateInfo.releaseDate,
      releaseNotes: result.updateInfo.releaseNotes,
      currentVersion: app.getVersion(),
    }
    publishUpdaterStatus(payload)
    if (result.isUpdateAvailable) showUpdateNotification(result.updateInfo.version)
    return payload
  } catch (err: unknown) {
    console.error('[AutoUpdater] Check error:', err)
    const payload: UpdaterStatusPayload = {
      status: 'error',
      message: getFriendlyUpdaterError(err),
      currentVersion: app.getVersion(),
    }
    publishUpdaterStatus(payload)
    return payload
  }
}

ipcMain.handle('updater:check', checkForUpdatesNow)

ipcMain.handle('updater:download', async () => {
  if (!app.isPackaged) {
    simulateDevDownload()
    return { ok: true }
  }
  try {
    await autoUpdater.downloadUpdate()
    return { ok: true }
  } catch (err: any) {
    console.error('[AutoUpdater] Download error:', err)
    return { error: err?.message || 'Tải bản cập nhật thất bại' }
  }
})

ipcMain.handle('updater:quit-and-install', () => {
  if (!app.isPackaged) {
    dialog.showMessageBoxSync(mainWindow || undefined, {
      type: 'info',
      title: 'Môi trường Dev',
      message: 'Trong môi trường phát triển (Dev mode), ứng dụng không ghi đè mã nguồn. Trên bản cài (.exe), ứng dụng sẽ tự khởi động lại và cập nhật.',
    })
    return
  }
  cleanUpBackends()
  setImmediate(() => {
    autoUpdater.quitAndInstall(false, true)
  })
})

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null)
  await startProductionBackend()
  setupAutoUpdater()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

function cleanUpBackends() {
  for (const proc of backendProcesses) {
    killProcessTree(proc.pid)
  }
  backendProcesses.length = 0
}

app.on('before-quit', () => {
  if (activePippitOAuthWindow && !activePippitOAuthWindow.isDestroyed()) {
    activePippitOAuthWindow.destroy()
    activePippitOAuthWindow = null
  }
  cleanUpBackends()
})

app.on('window-all-closed', () => {
  cleanUpBackends()
  if (process.platform !== 'darwin') app.quit()
})

