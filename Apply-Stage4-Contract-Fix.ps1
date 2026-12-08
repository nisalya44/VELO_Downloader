$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$projectRoot = 'D:\Projects\VELO'
Set-Location $projectRoot

$branch = (git branch --show-current).Trim()
if ($branch -ne 'feature/phase5b-download-engine') {
    throw "Expected branch feature/phase5b-download-engine, found '$branch'. Stopping."
}

$managerPath = Join-Path $projectRoot 'src\main\downloads\DownloadManager.ts'
if (-not (Test-Path -LiteralPath $managerPath -PathType Leaf)) {
    throw "DownloadManager.ts was not found at $managerPath"
}

$source = [System.IO.File]::ReadAllText($managerPath)
$newline = if ($source.Contains("`r`n")) { "`r`n" } else { "`n" }
$patched = $source.Replace("`r`n", "`n")

function Replace-ExactlyOnce {
    param(
        [string]$Text,
        [string]$Old,
        [string]$New,
        [string]$Description
    )

    $count = [regex]::Matches($Text, [regex]::Escape($Old)).Count
    if ($count -ne 1) {
        throw "Expected exactly one match for '$Description'; found $count. No file has been written."
    }
    return $Text.Replace($Old, $New)
}

$oldProgress = @'
export interface DownloadProgressUpdate {
  receivedBytes: number
  totalBytes?: number | null
  etag?: string | null
  lastModified?: string | null
  acceptRanges?: boolean | null
  speedBytesPerSec?: number | null
  etaSeconds?: number | null
}
'@
$newProgress = @'
export interface DownloadProgressUpdate {
  receivedBytes: number
  totalBytes?: number | null
  etag?: string | null
  lastModified?: string | null
  acceptRanges?: boolean | null
  /** Absolute managed paths become durable as soon as the executor allocates them. */
  filePath?: string
  partialPath?: string
  speedBytesPerSec?: number | null
  etaSeconds?: number | null
}
'@
$patched = Replace-ExactlyOnce $patched $oldProgress $newProgress 'DownloadProgressUpdate interface'

$oldResult = @'
export interface DownloadExecutionResult {
  /** Absolute destination path after the worker has safely finalized the file. */
  filePath: string
  receivedBytes?: number
'@
$newResult = @'
export interface DownloadExecutionResult {
  /** Absolute destination path after the worker has safely finalized the file. */
  filePath: string
  /** Null after successful finalization; otherwise retain the managed partial path. */
  partialPath?: string | null
  receivedBytes?: number
'@
$patched = Replace-ExactlyOnce $patched $oldResult $newResult 'DownloadExecutionResult interface'

$oldContext = @'
export interface DownloadExecutionContext {
  signal: AbortSignal
  /** Persist a checkpoint and publish a renderer-safe snapshot. */
  reportProgress(update: DownloadProgressUpdate): Promise<void>
}
'@
$newContext = @'
export interface DownloadExecutionContext {
  signal: AbortSignal
  /** Persist a normal checkpoint and publish a renderer-safe snapshot. */
  reportProgress(update: DownloadProgressUpdate): Promise<void>
  /**
   * Persist the final on-disk checkpoint even after signal abort.
   * Executors call this only after syncing and closing the partial file.
   */
  flushProgress(update: DownloadProgressUpdate): Promise<void>
}
'@
$patched = Replace-ExactlyOnce $patched $oldContext $newContext 'DownloadExecutionContext interface'

$oldContextBinding = @'
        signal: controller.signal,
        reportProgress: async (update) => this.reportProgress(id, controller, update)
'@
$newContextBinding = @'
        signal: controller.signal,
        reportProgress: async (update) => this.reportProgress(id, controller, update),
        flushProgress: async (update) => this.flushProgress(id, update)
'@
$patched = Replace-ExactlyOnce $patched $oldContextBinding $newContextBinding 'executor context binding'

$oldCompletion = @'
        filePath: result.filePath,
        receivedBytes: result.receivedBytes ?? current.receivedBytes,
'@
$newCompletion = @'
        filePath: result.filePath,
        partialPath: result.partialPath === undefined ? current.partialPath : result.partialPath,
        receivedBytes: result.receivedBytes ?? current.receivedBytes,
'@
$patched = Replace-ExactlyOnce $patched $oldCompletion $newCompletion 'successful result persistence'

$oldShutdownAbort = @'
      this.stopReasons.set(id, 'shutdown')
      controller.abort()
    }
'@
$newShutdownAbort = @'
      this.stopReasons.set(id, 'shutdown')
      controller.abort('shutdown')
    }
'@
$patched = Replace-ExactlyOnce $patched $oldShutdownAbort $newShutdownAbort 'shutdown abort reason'

$oldStopAbort = @'
    this.stopReasons.set(id, reason)
    controller.abort()
    await worker
'@
$newStopAbort = @'
    this.stopReasons.set(id, reason)
    controller.abort(reason)
    await worker
'@
$patched = Replace-ExactlyOnce $patched $oldStopAbort $newStopAbort 'pause/cancel abort reason'

$oldReportProgress = @'
  private async reportProgress(
    id: string,
    controller: AbortController,
    update: DownloadProgressUpdate
  ): Promise<void> {
    if (controller.signal.aborted || this.stopReasons.has(id)) return
    this.assertProgress(update)
    const current = this.records.get(id)
    if (!current || current.status !== 'downloading') return

    const next: DownloadRecord = {
      ...current,
      receivedBytes: update.receivedBytes,
      totalBytes: update.totalBytes === undefined ? current.totalBytes : update.totalBytes,
      etag: update.etag === undefined ? current.etag : update.etag,
      lastModified: update.lastModified === undefined ? current.lastModified : update.lastModified,
      acceptRanges: update.acceptRanges === undefined ? current.acceptRanges : update.acceptRanges,
      updatedAt: this.now()
    }
    this.records.set(id, next)
    if (update.speedBytesPerSec !== undefined || update.etaSeconds !== undefined) {
      this.metrics.set(id, {
        speedBytesPerSec: update.speedBytesPerSec ?? null,
        etaSeconds: update.etaSeconds ?? null
      })
    }
    await this.persist(next)
    this.emit()
  }
'@
$newReportProgress = @'
  private async reportProgress(
    id: string,
    controller: AbortController,
    update: DownloadProgressUpdate
  ): Promise<void> {
    if (controller.signal.aborted || this.stopReasons.has(id)) return
    await this.persistProgress(id, update)
  }

  /**
   * Persist a final checkpoint even after an abort. The HTTP executor calls
   * this only after flushing and closing its file handle, so pause and shutdown
   * cannot lose bytes written since the last periodic checkpoint.
   */
  private async flushProgress(id: string, update: DownloadProgressUpdate): Promise<void> {
    await this.persistProgress(id, update)
  }

  private async persistProgress(id: string, update: DownloadProgressUpdate): Promise<void> {
    this.assertProgress(update)
    const current = this.records.get(id)
    if (!current || current.status !== 'downloading') return

    const next: DownloadRecord = {
      ...current,
      filePath: update.filePath === undefined ? current.filePath : update.filePath,
      partialPath: update.partialPath === undefined ? current.partialPath : update.partialPath,
      receivedBytes: update.receivedBytes,
      totalBytes: update.totalBytes === undefined ? current.totalBytes : update.totalBytes,
      etag: update.etag === undefined ? current.etag : update.etag,
      lastModified: update.lastModified === undefined ? current.lastModified : update.lastModified,
      acceptRanges: update.acceptRanges === undefined ? current.acceptRanges : update.acceptRanges,
      updatedAt: this.now()
    }
    this.records.set(id, next)
    if (update.speedBytesPerSec !== undefined || update.etaSeconds !== undefined) {
      this.metrics.set(id, {
        speedBytesPerSec: update.speedBytesPerSec ?? null,
        etaSeconds: update.etaSeconds ?? null
      })
    }
    await this.persist(next)
    this.emit()
  }
'@
$patched = Replace-ExactlyOnce $patched $oldReportProgress $newReportProgress 'progress persistence methods'

$oldEtaValidation = @'
    if (update.etaSeconds !== undefined && update.etaSeconds !== null &&
      (!Number.isFinite(update.etaSeconds) || update.etaSeconds < 0)) {
      throw new TypeError('Progress etaSeconds must be null or a non-negative finite number.')
    }
'@
$newEtaValidation = @'
    if (update.etaSeconds !== undefined && update.etaSeconds !== null &&
      (!Number.isFinite(update.etaSeconds) || update.etaSeconds < 0)) {
      throw new TypeError('Progress etaSeconds must be null or a non-negative finite number.')
    }
    const hasFilePath = update.filePath !== undefined
    const hasPartialPath = update.partialPath !== undefined
    if (hasFilePath !== hasPartialPath) {
      throw new TypeError('Progress filePath and partialPath must be supplied together.')
    }
    if (hasFilePath && (
      typeof update.filePath !== 'string' ||
      update.filePath.trim() === '' ||
      typeof update.partialPath !== 'string' ||
      update.partialPath.trim() === ''
    )) {
      throw new TypeError('Progress filePath and partialPath must be non-empty paths.')
    }
'@
$patched = Replace-ExactlyOnce $patched $oldEtaValidation $newEtaValidation 'progress path validation'

if ($patched -eq $source.Replace("`r`n", "`n")) {
    throw 'No changes were produced; refusing to write.'
}

$backupPath = Join-Path $env:TEMP ("DownloadManager.ts.before-contract-fix." + (Get-Date -Format 'yyyyMMdd-HHmmss') + ".bak")
[System.IO.File]::Copy($managerPath, $backupPath, $false)

$finalText = $patched.Replace("`n", $newline)
[System.IO.File]::WriteAllText($managerPath, $finalText, [System.Text.UTF8Encoding]::new($false))

Write-Host "`nDownloadManager contract fix applied." -ForegroundColor Green
Write-Host "Backup: $backupPath"
Write-Host "Updated: $managerPath"
Write-Host "`nNo other existing project file was overwritten."
