import type { DownloadFileManager } from './DownloadFileManager.ts'
import type { DownloadRecord } from './DownloadTypes.ts'

/**
 * Records that belong together arrive carrying the wanted folder title. This creates that folder
 * once and gives every record its real name. Records without a title are returned unchanged.
 */
export async function groupIntoFolder(
  records: DownloadRecord[],
  fileManager: Pick<DownloadFileManager, 'createFolder'>
): Promise<DownloadRecord[]> {
  const title = records.find((record) => record.folder !== undefined)?.folder
  if (title === undefined) return records
  const folder = await fileManager.createFolder(title)
  return records.map((record) => ({ ...record, folder }))
}
