import { app, dialog, Menu, nativeImage, session, shell } from 'electron'
import { BROWSER_PARTITION, INCOGNITO_PARTITION, createBrowserSession, type BrowserSessionHooks } from './browser/browserSession'
import { TabManager } from './browser/TabManager'
import { MediaDetectionCoordinator } from './media/MediaDetectionCoordinator'
import { Html5MediaDetector } from './media/Html5MediaDetector'
import { registerBrowserHandlers } from './ipc/registerBrowserHandlers'
import { registerIpcHandlers } from './ipc/registerHandlers'
import { ShutdownCoordinator } from './services/ShutdownCoordinator'
import { AppWindow } from './window/AppWindow'
import { WindowHub } from './window/WindowHub'
import type { Session } from 'electron'
import { join } from 'node:path'
import type { DownloadRepository } from './downloads/DownloadRepository'
import { SafeStorageDownloadSecretVault } from './downloads/SafeStorageDownloadSecretVault'
import { createDownloadRepository } from './downloads/createDownloadRepository'
import { recoverInterruptedDownloads } from './downloads/DownloadRecovery'
import { DownloadManager } from './downloads/DownloadManager.ts'
import { DownloadLocation } from './downloads/DownloadLocation.ts'
import { HistoryStore } from './history/HistoryStore.ts'
import { createDownloadRecorder, historyUrl, recordVisit } from './history/historyEvents.ts'
import { registerHistoryIpcHandlers } from './ipc/registerHistoryHandlers.ts'
import { registerSettingsIpcHandlers } from './ipc/registerSettingsHandlers.ts'
import { createHttpDownloadExecutor } from './downloads/HttpDownloadExecutor.ts'
import { createFallbackFetch } from './downloads/fallbackFetch.ts'
import { createFfmpegDownloadExecutor } from './downloads/FfmpegDownloadExecutor.ts'
import { BrowserDownloadBroker, createBrowserDownloadExecutor } from './downloads/BrowserDownloadExecutor.ts'
import { registerDownloadIpcHandlers } from './ipc/registerDownloadHandlers.ts'
import { createExtractorDownloadExecutor } from './downloads/ExtractorDownloadExecutor.ts'
import { createCaptionExecutor } from './downloads/createCaptionExecutor.ts'
import { createCoverExecutor } from './downloads/createCoverExecutor.ts'
import { createUniversalExecutor } from './downloads/createUniversalExecutor.ts'
import { ExtractorService } from './extractor/ExtractorService.ts'
import { resolveExtractor } from './extractor/binaries.ts'
import { registerExtractorIpcHandlers } from './ipc/registerExtractorHandlers.ts'
import { DownloadScheduler } from './downloads/DownloadScheduler.ts'
import { JsonScheduleStore } from './downloads/ScheduleStore.ts'
import { registerScheduleIpcHandlers } from './ipc/registerScheduleHandlers.ts'
import { createImageExecutor } from './downloads/createImageExecutor.ts'
import { ImageService } from './images/ImageService.ts'
import { createImagePreviewMaker } from './images/imagePreview.ts'
import { registerImageIpcHandlers } from './ipc/registerImageHandlers.ts'
import { GoogleAccountService } from './account/GoogleAccountService.ts'
import { loadGoogleOAuthConfig } from './account/googleOAuthConfig.ts'
import { registerAccountHandlers } from './ipc/registerAccountHandlers.ts'
import { registerAppMenuHandlers } from './ipc/registerAppMenuHandlers.ts'
import { registerDetectionHandlers } from './ipc/registerDetectionHandlers.ts'

let hub: WindowHub | null = null
let quitReady = false
let shutdownAttemptInProgress = false
let downloadRepository: DownloadRepository | null = null
let downloadManager: DownloadManager | null = null

/** Cleanup that must finish before VELO exits. Download workers flush before storage closes. */
const shutdown = new ShutdownCoordinator()
shutdown.registerCritical('download-engine-stop', async () => {
  await downloadManager?.shutdown()
})

function lockDownDefaultSession(): void {
  const ses = session.defaultSession
  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  ses.setPermissionCheckHandler(() => false)
}

app.on('web-contents-created', (_event, contents) => {
  // Never allow <webview>; deny popups by default (TabManager overrides this per website view).
  contents.on('will-attach-webview', (event) => event.preventDefault())
  contents.setWindowOpenHandler(() => ({ action: 'deny' }))
})

async function bootstrap(): Promise<void> {
  app.setAppUserModelId('com.velo.app')
  Menu.setApplicationMenu(null)
  lockDownDefaultSession()

  const history = new HistoryStore(join(app.getPath('userData'), 'history.json'))
  shutdown.register('history-save', () => history.flush())
  history.add('activity', 'VELO opened', '')

  const vault = await SafeStorageDownloadSecretVault.create()
  const downloadDirectory = join(app.getPath('userData'), 'downloads')

  const storage = await createDownloadRepository({
    databasePath: join(downloadDirectory, 'velo.sqlite'),
    jsonPath: join(downloadDirectory, 'downloads-fallback.json'),
    vault
  })

  const repository = storage.repository
  downloadRepository = repository

  // Register immediately so even startup failures retain a safe cleanup path.
  shutdown.registerCritical('download-repository-close', async () => {
    const activeRepository = downloadRepository
    if (!activeRepository) return

    await activeRepository.close()

    if (downloadRepository === activeRepository) {
      downloadRepository = null
    }
  })

  if (storage.backend === 'json') {
    console.warn('[VELO] SQLite unavailable; JSON download storage selected.')
  }

  const recovery = await recoverInterruptedDownloads(repository)

  if (recovery.recoveredIds.length > 0) {
    console.info(
      `[VELO] Recovered ${recovery.recoveredIds.length} interrupted download(s).`
    )
  }

  const downloadLocation = new DownloadLocation({
    file: join(app.getPath('userData'), 'download-location.json'),
    defaultDirectory: app.getPath('downloads'),
    legacyDirectories: [join(downloadDirectory, 'files')],
    isBusy: () =>
      downloadManager?.list().some((item) => ['queued', 'downloading', 'merging'].includes(item.status)) ?? false
  })
  const downloadFileManager = downloadLocation.fileManager
  // Make VELO_Downloads straight away. If its drive is missing, each download reports that itself.
  await downloadFileManager.getDirectory().catch((error: unknown) => {
    console.warn('[VELO] The download folder is not available:', error)
  })

  // Extraction engine (yt-dlp + FFmpeg). Binaries live in resources/bin (see scripts/fetch-binaries.mjs).
  const binDir = app.isPackaged
    ? join(process.resourcesPath, 'bin')
    : join(app.getAppPath(), 'resources', 'bin')
  const resolveTools = () => resolveExtractor({ binDir, electronExecPath: process.execPath })
  const extractorCacheDir = join(app.getPath('userData'), 'extractor-cache')

  // Plain fetch first. After a certificate error, or when a video server refuses it (HTTP 401/403),
  // the same request is retried through the browser session, exactly as the page itself would make it.
  const browserFetch = ((input, init) =>
    session.fromPartition(BROWSER_PARTITION).fetch(input as string, init as RequestInit)) as typeof fetch
  const robustFetch = createFallbackFetch(globalThis.fetch, browserFetch, { retryStatuses: [401, 403] })

  // Browser-engine downloads: the last resort for a plain file whose server refuses VELO's downloader.
  const browserDownloads = new BrowserDownloadBroker((url, headers) => {
    session.fromPartition(BROWSER_PARTITION).downloadURL(url, { headers })
  })

  // Direct media files keep using the HTTP executor; YouTube, other sites and manifests use yt-dlp.
  // Captions are added after whichever engine saved the video.
  const mediaExecutor = createCoverExecutor(createCaptionExecutor(createUniversalExecutor({
      http: createHttpDownloadExecutor({ fileManager: downloadFileManager, fetch: robustFetch }),
      browser: createBrowserDownloadExecutor({ fileManager: downloadFileManager, broker: browserDownloads }),
      ffmpeg: createFfmpegDownloadExecutor({ fileManager: downloadFileManager, resolve: resolveTools }),
      extractor: createExtractorDownloadExecutor({
        fileManager: downloadFileManager,
        resolve: resolveTools,
        cacheDir: extractorCacheDir
      })
    }), {
      fileManager: downloadFileManager,
      resolve: resolveTools,
      cacheDir: extractorCacheDir,
      fetch: robustFetch,
      log: (message) => console.log(`[velo-captions] ${message}`)
    }), {
      fileManager: downloadFileManager,
      resolve: resolveTools,
      cacheDir: extractorCacheDir,
      fetch: robustFetch,
      log: (message) => console.log(`[velo-cover] ${message}`)
    })

  // Pictures from the image detection tool are handled first; every other download goes on to the chain above.
  const manager = new DownloadManager(
    repository,
    createImageExecutor(mediaExecutor, {
      fileManager: downloadFileManager,
      resolve: resolveTools,
      fetch: robustFetch,
      log: (message) => console.log(`[velo-images] ${message}`)
    })
  )
  const extractorService = new ExtractorService({ resolve: resolveTools, cacheDir: extractorCacheDir, fetch: robustFetch })
  const imageService = new ImageService({
    fetch: robustFetch,
    ffmpegAvailable: () => resolveTools().ffmpegPath !== null,
    makePreview: createImagePreviewMaker(nativeImage)
  })
  downloadManager = manager

  // The download schedule (daily window + per-download start times). It is loaded and set as the start
  // gate BEFORE the manager initializes, so a download recovered at startup cannot begin outside the window.
  const scheduler = new DownloadScheduler(manager, new JsonScheduleStore(join(downloadDirectory, 'schedule.json')))
  await scheduler.load()
  manager.setStartGate(() => scheduler.canStart())
  shutdown.register('download-scheduler', () => scheduler.dispose())
  await manager.initialize()
  await scheduler.start()
  manager.subscribe(createDownloadRecorder(history, manager.list()))

  const mediaDetection = new MediaDetectionCoordinator()

  const html5MediaDetector = new Html5MediaDetector(mediaDetection, {
    onSnapshot: (snapshot) => {
      // Only the window that owns the tab shows its media.
      hub?.contextForTab(snapshot.tabId)?.window.sendToUi({
        type: 'media-state',
        snapshot
      })
    },
    onError: (tabId) => {
      console.warn(`[VELO] HTML5 media inspection failed for tab ${tabId}.`)
    }
  })

  /**
   * Website-session events name the WebContents they came from; they go to the window that owns it.
   * Without one, they go to the most recently used window of the same kind (normal or incognito).
   */
  const sessionHooks = (incognito: boolean): BrowserSessionHooks => {
    const tabsFor = (webContentsId: number | null): TabManager | null =>
      (webContentsId !== null ? hub?.tabsForWebContents(webContentsId) : null) ?? hub?.latest(incognito)?.tabs ?? null
    return {
      onDownloadIntercepted: (info, webContentsId) => tabsFor(webContentsId)?.handleInterceptedDownload(info, webContentsId),
      claimDownload: (item) => browserDownloads.claim(item),
      onMediaRequest: (candidate, webContentsId) => tabsFor(webContentsId)?.handleMediaRequest(candidate, webContentsId),
      onCaptionRequest: (url, webContentsId) => tabsFor(webContentsId)?.handleCaptionRequest(url, webContentsId),
      onStreamingActivity: (activity, webContentsId) =>
        tabsFor(webContentsId)?.handleStreamingActivity(activity, webContentsId)
    }
  }

  const browserSession = createBrowserSession(sessionHooks(false))
  // The incognito session is set up the first time an incognito window opens.
  let incognitoSession: Session | null = null

  const windows = new WindowHub((incognito) => {
    const window = new AppWindow(
      () => app.quit(),
      // Closing one window just closes it; closing the last one quits VELO through the safe shutdown.
      () => quitReady || (hub?.count() ?? 0) > 1,
      { incognito }
    )
    if (incognito && incognitoSession === null) {
      incognitoSession = createBrowserSession(sessionHooks(true), INCOGNITO_PARTITION)
    }
    const tabs = new TabManager({
      host: window,
      layout: window.layout,
      session: incognito && incognitoSession !== null ? incognitoSession : browserSession,
      mediaDetection,
      html5MediaDetector,
      // Incognito pages are never written to history.
      onPageVisited: incognito ? undefined : (url) => recordVisit(history, url),
      onPageTitled: incognito
        ? undefined
        : (url, title) => {
            const safe = historyUrl(url)
            if (safe !== null) history.retitle(safe, title)
          },
      onWindowRequested: (wantIncognito) => hub?.open(wantIncognito)
    })
    return { window, tabs, incognito, focusedAt: Date.now() }
  })
  hub = windows

  // When the last incognito window closes, its cookies, cache and site data are wiped.
  windows.onIncognitoGone(() => {
    const ses = incognitoSession
    if (ses === null) return
    void Promise.all([ses.clearStorageData(), ses.clearCache(), ses.clearAuthCache()]).catch((error: unknown) => {
      console.warn('[VELO] Could not clear incognito data:', error)
    })
  })

  shutdown.register('browser-tabs', () => hub?.disposeAllTabs())
  shutdown.register('html5-media-detector', () => html5MediaDetector.dispose())
  shutdown.register('media-detection', () => mediaDetection.dispose())

  registerIpcHandlers(windows)
  registerBrowserHandlers(windows)
  registerAppMenuHandlers(windows)
  registerDetectionHandlers(windows)
  registerDownloadIpcHandlers(windows, manager, mediaDetection, downloadFileManager)
  registerExtractorIpcHandlers(windows, windows.tabLookup, extractorService, manager, downloadFileManager, history, scheduler)
  registerScheduleIpcHandlers(windows, scheduler)
  registerImageIpcHandlers(windows, windows.tabLookup, imageService, manager, downloadFileManager, history)
  registerSettingsIpcHandlers(windows, downloadLocation, history)
  registerHistoryIpcHandlers(windows, history)

  // Google account for VELO itself. The client ID comes from VELO_GOOGLE_CLIENT_ID (+ _SECRET) or a
  // google-oauth.json file; see GOOGLE_SIGN_IN.md. Without one, sign-in explains how to set it up.
  const googleAccount = new GoogleAccountService({
    config: loadGoogleOAuthConfig({
      env: process.env,
      files: [join(app.getPath('userData'), 'google-oauth.json'), join(app.getAppPath(), 'google-oauth.json')]
    }),
    file: join(app.getPath('userData'), 'google-account.json'),
    openExternal: (url) => shell.openExternal(url),
    onChange: (state) => hub?.sendAccountState(state)
  })
  shutdown.register('google-account', () => googleAccount.dispose())
  registerAccountHandlers(windows, googleAccount)
  windows.open(false)
}



async function handleShutdownFailure(details: string): Promise<void> {
  try {
    const result = await dialog.showMessageBox({
      type: 'error',
      title: 'VELO could not close safely',
      message: 'Download storage could not be closed safely.',
      detail: details + '\n\nVELO will remain open. Your download database has not been intentionally discarded.',
      buttons: ['Retry shutdown', 'Keep VELO open'],
      defaultId: 0,
      cancelId: 1
    })

    shutdownAttemptInProgress = false

    if (result.response === 0) {
      app.quit()
    } else {
      hub?.focus()
    }
  } catch (error) {
    shutdownAttemptInProgress = false
    console.error('[VELO] Unable to display shutdown failure dialog:', error)
    hub?.focus()
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => hub?.focus())
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', (event) => {
    if (quitReady) {
      hub?.disposeAllWindows()
      return
    }

    event.preventDefault()

    if (shutdownAttemptInProgress) return

    shutdownAttemptInProgress = true

    void shutdown.run().then(async (report) => {
      if (report.criticalFailed.length > 0) {
        const failures = report.failed
          .filter((failure) => report.criticalFailed.includes(failure.name))
          .map((failure) => `${failure.name}: ${failure.message}`)
          .join('\n')

        await handleShutdownFailure(
          failures || 'A critical shutdown operation did not complete.'
        )
        return
      }

      shutdownAttemptInProgress = false

      if (report.failed.length > 0 || report.timedOut.length > 0) {
        console.warn('[VELO] Shutdown tasks had problems:', JSON.stringify(report))
      }

      quitReady = true
      app.quit()
    }).catch(async (error: unknown) => {
      console.error('[VELO] Shutdown coordinator failed:', error)

      await handleShutdownFailure(
        error instanceof Error ? error.message : String(error)
      )
    })
  })
  // Chromium prints harmless certificate-chain errors for some ad/tracker hosts. Hide them
  // (errors only); certificate checking itself is unchanged.
  app.commandLine.appendSwitch('log-level', '3')
  void app.whenReady().then(bootstrap).catch(async (error: unknown) => {
    console.error('[VELO] Application startup failed:', error)

    const manager = downloadManager
    if (manager) {
      try {
        await manager.shutdown()
      } catch (stopError) {
        // Keep the repository open; the critical shutdown path will report the failure.
        console.error('[VELO] Failed to stop download workers after startup failure:', stopError)
        app.quit()
        return
      }
    }

    const repository = downloadRepository

    if (repository) {
      try {
        await repository.close()
        if (downloadRepository === repository) {
          downloadRepository = null
        }
      } catch (closeError) {
        // Keep the reference so the critical shutdown handler can retry.
        console.error(
          '[VELO] Failed to close download storage after startup failure:',
          closeError
        )
      }
    }

    app.quit()
  })
}