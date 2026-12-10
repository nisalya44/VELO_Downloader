import type { DownloadItemView } from './downloads'

/**
 * Contracts for the image detection tool.
 * The renderer only ever sees sanitized, URL-free summaries. Picture addresses stay in the
 * main process and are referenced by a short-lived scan ID plus an image ID.
 */

export interface ImageQualityOption {
  /** Opaque ID such as "i-0" (the best version the page offers), "i-1"..., "i-jpg" or "i-s640". */
  id: string
  label: string
  /** Short secondary text such as "JPG - 240 KB". Null when nothing real is known. */
  detail: string | null
}

export interface ImageItemView {
  /** Opaque ID such as "img-0". */
  id: string
  name: string
  width: number | null
  height: number | null
  /** Upper-case format such as "JPG". Null when unknown. */
  format: string | null
  sizeBytes: number | null
  /** A small data: image for the list, or null when none could be made. */
  previewUrl: string | null
  /** Best quality first. */
  options: ImageQualityOption[]
  /** Set when this looks like an advertisement. Ads are listed apart. */
  isAd?: boolean
}

export interface ImageScanView {
  scanId: string
  images: ImageItemView[]
  /** True when the page had more pictures than VELO lists. */
  truncated: boolean
}

export interface ImageAddRequest {
  scanId: string
  picks: Array<{ imageId: string; optionId: string }>
}

/** Restricted image surface exposed to the trusted VELO renderer. */
export interface ImagesApi {
  /** Find every picture of the page open in a tab. The page address is read by the main process. */
  scanTab(tabId: string): Promise<ImageScanView>
  /** Queue the chosen pictures, each in the chosen quality. */
  addImages(input: ImageAddRequest): Promise<DownloadItemView[]>
}
