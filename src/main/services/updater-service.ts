import { app, BrowserWindow } from 'electron'
import type { ProgressInfo, UpdateInfo } from 'electron-updater'
import { ipcChannels } from '../../shared/channels'
import type { UpdaterStatus } from '../../shared/types'
import { logger } from './log-service'

const updateFeedUrl = process.env['VELOX_UPDATE_URL']

type AutoUpdaterInstance = import('electron-updater').AppUpdater

/**
 * `electron-updater` pulls in a sizeable dependency tree. Loading it while the
 * renderer is still parsing its entry bundle competes for the same CPU, and on
 * a cold start that shows up as extra delay before the first frame. The
 * updater is not needed for anything the user sees first, so it is loaded
 * lazily and only when a check is actually requested.
 */
let autoUpdaterInstance: AutoUpdaterInstance | null = null
let autoUpdaterPromise: Promise<AutoUpdaterInstance> | null = null

async function loadAutoUpdater(): Promise<AutoUpdaterInstance> {
  autoUpdaterPromise ??= import('electron-updater').then((module) => {
    /**
     * `electron-updater` is CommonJS. Depending on how the bundler interops a
     * dynamic import of it, the named export may sit on `default` instead of
     * on the namespace — reaching for `module.autoUpdater` alone yields
     * `undefined` and the install fails with "cannot set properties of
     * undefined".
     */
    const fallback = (module as { default?: { autoUpdater?: AutoUpdaterInstance } }).default
    const instance = module.autoUpdater ?? fallback?.autoUpdater

    if (!instance) {
      throw new Error('electron-updater did not expose autoUpdater')
    }

    autoUpdaterInstance = instance

    return instance
  })

  return autoUpdaterPromise
}

export class UpdaterService {
  private status: UpdaterStatus = createUpdaterStatus(
    'idle',
    app.isPackaged ? '准备检查更新' : '开发模式下不会自动检查更新'
  )

  private installPromise: Promise<void> | null = null

  install(): Promise<void> {
    this.installPromise ??= this.performInstall()

    return this.installPromise
  }

  private async performInstall(): Promise<void> {
    const autoUpdater = await loadAutoUpdater()

    autoUpdater.logger = logger
    autoUpdater.autoDownload = false
    autoUpdater.autoInstallOnAppQuit = true

    if (process.env['VELOX_ALLOW_PRERELEASE_UPDATES'] === 'true') {
      autoUpdater.allowPrerelease = true
    }

    if (updateFeedUrl) {
      autoUpdater.setFeedURL({
        provider: 'generic',
        url: updateFeedUrl
      })
    }

    autoUpdater.on('checking-for-update', () => {
      this.setStatus(createUpdaterStatus('checking', '正在检查更新'))
    })

    autoUpdater.on('update-available', (info) => {
      this.setStatus(createUpdateInfoStatus('available', info, `发现新版本 ${info.version}`))
    })

    autoUpdater.on('update-not-available', (info) => {
      this.setStatus(createUpdateInfoStatus('not-available', info, '当前已是最新版本'))
    })

    autoUpdater.on('download-progress', (progress) => {
      this.setStatus(createDownloadStatus(progress))
    })

    autoUpdater.on('update-downloaded', (info) => {
      this.setStatus(createUpdateInfoStatus('downloaded', info, `版本 ${info.version} 已下载`))
    })

    autoUpdater.on('error', (error) => {
      logger.error('Auto updater failed', error)
      this.setStatus(createUpdaterStatus('error', '更新检查失败', { error: error.message }))
    })
  }

  getStatus(): UpdaterStatus {
    return this.status
  }

  async checkForUpdates(): Promise<UpdaterStatus> {
    if (!app.isPackaged) {
      const status = createUpdaterStatus('not-available', '开发模式下不会检查线上更新')
      this.setStatus(status)
      return status
    }

    this.setStatus(createUpdaterStatus('checking', '正在检查更新'))

    try {
      await this.install()
      const autoUpdater = await loadAutoUpdater()
      await autoUpdater.checkForUpdates()
      return this.status
    } catch (error) {
      const status = createUpdaterStatus('error', '更新检查失败', {
        error: getErrorMessage(error)
      })
      this.setStatus(status)
      return status
    }
  }

  async downloadUpdate(): Promise<UpdaterStatus> {
    if (!app.isPackaged) {
      const status = createUpdaterStatus('not-available', '开发模式下不会下载线上更新')
      this.setStatus(status)
      return status
    }

    if (this.status.state !== 'available') {
      return this.status
    }

    this.setStatus({
      ...this.status,
      state: 'downloading',
      message: '正在下载更新',
      percent: 0,
      updatedAt: new Date().toISOString()
    })

    try {
      await this.install()
      const autoUpdater = await loadAutoUpdater()
      await autoUpdater.downloadUpdate()
      return this.status
    } catch (error) {
      const status = createUpdaterStatus('error', '更新下载失败', {
        error: getErrorMessage(error)
      })
      this.setStatus(status)
      return status
    }
  }

  quitAndInstall(): void {
    if (this.status.state !== 'downloaded') {
      return
    }

    autoUpdaterInstance?.quitAndInstall(false, true)
  }

  private setStatus(status: UpdaterStatus): void {
    this.status = status

    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(ipcChannels.updater.statusChanged, status)
    }
  }
}

function createUpdaterStatus(
  state: UpdaterStatus['state'],
  message: string,
  extra: Partial<UpdaterStatus> = {}
): UpdaterStatus {
  return {
    state,
    message,
    updatedAt: new Date().toISOString(),
    ...extra
  }
}

function createUpdateInfoStatus(
  state: UpdaterStatus['state'],
  info: UpdateInfo,
  message: string
): UpdaterStatus {
  return createUpdaterStatus(state, message, {
    version: info.version,
    releaseName: info.releaseName ?? undefined,
    releaseDate: info.releaseDate,
    releaseNotes: normalizeReleaseNotes(info.releaseNotes)
  })
}

function normalizeReleaseNotes(releaseNotes: unknown): string | undefined {
  if (typeof releaseNotes === 'string') {
    return releaseNotes.trim() || undefined
  }

  if (!Array.isArray(releaseNotes)) {
    return undefined
  }

  const notes = releaseNotes
    .map((note) => {
      if (typeof note === 'string') {
        return note
      }

      if (note && typeof note === 'object') {
        const noteRecord = note as Record<string, unknown>
        const version = typeof noteRecord['version'] === 'string' ? noteRecord['version'] : ''
        const noteText = typeof noteRecord['note'] === 'string' ? noteRecord['note'] : ''

        if (version && noteText) {
          return `## ${version}\n\n${noteText}`
        }

        return noteText || version
      }

      return ''
    })
    .map((note) => note.trim())
    .filter(Boolean)

  return notes.length > 0 ? notes.join('\n\n') : undefined
}

function createDownloadStatus(progress: ProgressInfo): UpdaterStatus {
  return createUpdaterStatus('downloading', `正在下载更新 ${Math.round(progress.percent)}%`, {
    percent: progress.percent,
    transferred: progress.transferred,
    total: progress.total,
    bytesPerSecond: progress.bytesPerSecond
  })
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
