import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import type { ExtractorProbeView, ExtractorStatus } from '@shared/extractor'
import type { DownloadItemView } from '@shared/downloads'
import { IpcChannels } from '@shared/ipc-channels'
import {
  extractorAddRequestSchema,
  extractorProbeTabSchema,
  extractorProbeUrlSchema
} from '@shared/schemas'
import type { TabLookup, WindowHub } from '../window/WindowHub'
import type { DownloadManager } from '../downloads/DownloadManager.ts'
import type { DownloadScheduler } from '../downloads/DownloadScheduler.ts'
import type { DownloadFileManager } from '../downloads/DownloadFileManager.ts'
import type { HistoryStore } from '../history/HistoryStore.ts'
import { historyUrl } from '../history/historyEvents.ts'
import { groupIntoFolder } from '../downloads/groupIntoFolder.ts'
import {
  audioMediaCandidates,
  detectedMediaCandidates,
  embeddedPlayerCandidates,
  playlistCandidateFor,
  refererFor
} from '../extractor/embeddedPlayers.ts'
import type { ProbeCandidate } from '../extractor/embeddedPlayers.ts'
import type { ExtractorService } from '../extractor/ExtractorService.ts'

function isTrustedSender(appWindow: WindowHub, event: IpcMainInvokeEvent): boolean {
  return appWindow.isUiSender(event.sender) && event.senderFrame?.parent === null
}

/** The playlist or Mix the open page belongs to, when it has one. */
function playlistCandidates(pageUrl: string): ProbeCandidate[] {
  const candidate = playlistCandidateFor(pageUrl)
  return candidate === null ? [] : [candidate]
}

/**
 * Registers the extraction IPC. The renderer can inspect a tab it names or a link the
 * person typed, then queue a result by short-lived probe ID. Source URLs never come back.
 */
export function registerExtractorIpcHandlers(
  appWindow: WindowHub,
  tabs: TabLookup,
  service: ExtractorService,
  manager: DownloadManager,
  fileManager: DownloadFileManager,
  history: HistoryStore,
  scheduler: DownloadScheduler
): void {
  ipcMain.handle(IpcChannels.extractorGetStatus, async (event): Promise<ExtractorStatus> => {
    if (!isTrustedSender(appWindow, event)) throw new Error('Untrusted IPC sender')
    return service.getStatus()
  })

  ipcMain.handle(IpcChannels.extractorProbeTab, async (event, payload: unknown): Promise<ExtractorProbeView[]> => {
    if (!isTrustedSender(appWindow, event)) throw new Error('Untrusted IPC sender')
    const parsed = extractorProbeTabSchema.safeParse(payload)
    if (!parsed.success) throw new Error('Invalid request.')

    const url = tabs.getPageUrlForMainProcess(parsed.data.tabId)
    if (url === null) throw new Error('Open a web page in this tab first.')

    // Everything this page can offer: the video the browser saw playing, embedded players
    // (a trailer, say), and the page itself. All are checked and listed, longest first.
    history.add('activity', 'Looked for videos on a page', historyUrl(url) ?? '', historyUrl(url))
    const detected = detectedMediaCandidates(tabs.getDetectedMediaForMainProcess(parsed.data.tabId), url)
    const embedded = embeddedPlayerCandidates(tabs.getEmbeddedFrameUrlsForMainProcess(parsed.data.tabId), url)
    const playerSeconds = tabs.getPlayerDurationForMainProcess(parsed.data.tabId)
    console.log(`[velo-extractor] page ${new URL(url).host}${new URL(url).pathname}`)
    for (const line of tabs.getDetectionDebugForMainProcess(parsed.data.tabId)) console.log(`[velo-extractor] seen: ${line}`)
    for (const candidate of [...detected, ...embedded]) {
      console.log(`[velo-extractor] will try (${candidate.origin}): ${candidate.url.split('?')[0]}`)
    }
    try {
      return await service.probeAll(
        [...detected, ...embedded, { url, referer: null, origin: 'page' }, ...playlistCandidates(url)],
        {
          titleHint: tabs.getPageTitleForMainProcess(parsed.data.tabId),
          durationHint: playerSeconds,
          pageCaptions: { items: await tabs.getPageCaptionsForMainProcess(parsed.data.tabId), referer: refererFor(url) }
        }
      )
    } catch (error) {
      console.log(`[velo-extractor] failed: ${error instanceof Error ? error.message : String(error)}`)
      // The player is running but its stream address never showed up: say what to do about it.
      if (detected.length === 0 && playerSeconds !== null && playerSeconds > 600) {
        throw new Error(
          'VELO can see a long video playing here but could not find its stream address. Reload the page, press play, wait a few seconds, then try again.'
        )
      }
      throw error
    }
  })

  ipcMain.handle(IpcChannels.extractorProbeTabAudio, async (event, payload: unknown): Promise<ExtractorProbeView[]> => {
    if (!isTrustedSender(appWindow, event)) throw new Error('Untrusted IPC sender')
    const parsed = extractorProbeTabSchema.safeParse(payload)
    if (!parsed.success) throw new Error('Invalid request.')

    const url = tabs.getPageUrlForMainProcess(parsed.data.tabId)
    if (url === null) throw new Error('Open a web page in this tab first.')

    history.add('activity', 'Looked for audio on a page', historyUrl(url) ?? '', historyUrl(url))
    const detected = audioMediaCandidates(tabs.getDetectedMediaForMainProcess(parsed.data.tabId), url)
    const embedded = embeddedPlayerCandidates(tabs.getEmbeddedFrameUrlsForMainProcess(parsed.data.tabId), url)
    return service.probeAll(
      [...detected, ...embedded, { url, referer: null, origin: 'page' }, ...playlistCandidates(url)],
      {
        mode: 'audio',
        titleHint: tabs.getPageTitleForMainProcess(parsed.data.tabId),
        durationHint: tabs.getPlayerDurationForMainProcess(parsed.data.tabId)
      }
    )
  })

  ipcMain.handle(IpcChannels.extractorProbeUrl, async (event, payload: unknown): Promise<ExtractorProbeView> => {
    if (!isTrustedSender(appWindow, event)) throw new Error('Untrusted IPC sender')
    const parsed = extractorProbeUrlSchema.safeParse(payload)
    if (!parsed.success) throw new Error('Enter a valid web link.')
    const link = historyUrl(parsed.data.url)
    if (link !== null) history.add('search', 'Checked a download link', link, link)
    return service.probe(parsed.data.url)
  })

  ipcMain.handle(IpcChannels.extractorAddFromProbe, async (event, payload: unknown): Promise<DownloadItemView[]> => {
    if (!isTrustedSender(appWindow, event)) throw new Error('Untrusted IPC sender')
    const parsed = extractorAddRequestSchema.safeParse(payload)
    if (!parsed.success) throw new Error('Invalid download request.')

    // A download chosen to start later is checked first, so nothing is queued for an unusable time.
    const startAt = parsed.data.startAt
    if (startAt !== undefined) scheduler.assertValidStart(startAt)

    const created = service.createRecords(
      parsed.data.probeId,
      parsed.data.optionId,
      parsed.data.captionIds,
      parsed.data.entryIds,
      parsed.data.embedThumbnail ?? true
    )
    // Playlist tracks (a YouTube Mix above all) are only listed, so their list pictures are fetched here.
    const records = await groupIntoFolder(await service.fillPreviews(created), fileManager)
    const added: DownloadItemView[] = []
    for (const record of records) {
      if (startAt === undefined) {
        added.push(await manager.add(record))
        continue
      }
      // Held from the very first moment, so it never starts early; the scheduler continues it at startAt.
      const item = await manager.add(record, { startPaused: true })
      await scheduler.adopt(item.id, startAt)
      added.push(item)
    }
    return added
  })
}
