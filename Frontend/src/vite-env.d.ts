/// <reference types="vite/client" />

declare const __APP_VERSION__: string
declare const __GITHUB_REPO__: {
  owner: string
  repo: string
}

export interface UpdaterStatusEvent {
  status: 'checking' | 'available' | 'up_to_date' | 'downloading' | 'downloaded' | 'error' | 'checked' | 'idle'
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

// File này có export nên là module: phải khai báo Window trong `declare global` thì nơi khác mới thấy window.desktop.
declare global {
  interface Window {
    desktop?: {
      platform: string
      getPathForFile: (file: File) => string
      chooseVideoFolder: () => Promise<string | null>
      getDefaultVideoFolder: () => Promise<string>
      saveVideoFile: (folder: string, name: string, data: ArrayBuffer) => Promise<string>
      /** Độ trễ (ms) tới từng nơi, null = không tới được. Thiếu khi app chưa mở lại sau khi cập nhật. */
      probeNetwork?: (targets: ('flow' | 'muse' | 'internet')[]) => Promise<{ flow?: number | null; muse?: number | null; internet?: number | null }>
      getAppVersion: () => Promise<string>
      getUpdaterStatus: () => Promise<UpdaterStatusEvent>
      checkForUpdates: () => Promise<UpdaterStatusEvent>
      startDownloadUpdate: () => Promise<{ ok?: boolean; error?: string }>
      quitAndInstall: () => Promise<void>
      onUpdaterStatus: (callback: (data: UpdaterStatusEvent) => void) => () => void
    }
  }
}
