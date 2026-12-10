import { useUiStore } from '../stores/uiStore'

/** Splits a detection list into what the page is really about and its ads. */
export function splitAds<T extends { isAd?: boolean }>(items: readonly T[]): { content: T[]; ads: T[] } {
  return {
    content: items.filter((item) => item.isAd !== true),
    ads: items.filter((item) => item.isAd === true)
  }
}

export function adNotice(count: number, noun: string): string {
  return `${count} ${noun} ad${count === 1 ? '' : 's'} detected. Listed separately under "Ads".`
}

/** Shows the notice after a scan that found ads. */
export function announceAds(count: number, noun: string): void {
  if (count > 0) useUiStore.getState().showNotice(adNotice(count, noun))
}

const announced = new Set<string>()

/** Ads seen while a page plays: one notice per loaded page, however many ads follow. */
export function announcePageAds(pageKey: string, count: number): void {
  if (count === 0 || announced.has(pageKey)) return
  announced.add(pageKey)
  announceAds(count, 'media')
}
