/**
 * Decides whether a detected video, sound or picture is an advertisement.
 *
 * Ads are only listed apart, never blocked or hidden for good, so a wrong guess costs the
 * person one extra click. The rules are still narrow: well-known ad servers, address parts
 * that name an ad, and page boxes that are labelled as ad space.
 */

/** Ad servers. A host matches itself and its sub-domains. */
const AD_HOSTS = [
  '2mdn.net', 'adcolony.com', 'adform.net', 'adnxs.com', 'adsafeprotected.com', 'adservice.google.com',
  'adsrvr.org', 'adsterra.com', 'amazon-adsystem.com', 'applovin.com', 'bidswitch.net', 'casalemedia.com',
  'criteo.com', 'criteo.net', 'doubleclick.net', 'exoclick.com', 'flashtalking.com', 'googleadservices.com',
  'googlesyndication.com', 'innovid.com', 'juicyads.com', 'media.net', 'mgid.com', 'moatads.com', 'openx.net',
  'outbrain.com', 'popads.net', 'propellerads.com', 'pubmatic.com', 'revcontent.com', 'rubiconproject.com',
  'serving-sys.com', 'smartadserver.com', 'spotxchange.com', 'springserve.com', 'taboola.com', 'teads.tv',
  'trafficjunky.net', 'unrulymedia.com', 'vungle.com'
]

/** A whole folder name in the address. Whole names only, so "uploads" or "roads" never match. */
const AD_FOLDERS = new Set([
  'ad', 'ads', 'adserver', 'adservers', 'adservice', 'advert', 'adverts', 'advertisement',
  'advertisements', 'advertising', 'adimages', 'adbanners', 'preroll', 'midroll', 'postroll', 'vast'
])

/** A word inside a file name: "summer-preroll.mp4", "banner_ad_01.jpg". */
const AD_FILE_NAME = /(?:^|[._-])(?:preroll|midroll|postroll|advert|advertisement|adsbygoogle|banner[_-]?ads?|ads?[_-]?banner)(?=$|[._-]|\d)/i

export function isAdUrl(value: string): boolean {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  const host = url.hostname.toLowerCase()
  if (AD_HOSTS.some((ad) => host === ad || host.endsWith(`.${ad}`))) return true
  if (/^(?:ads?|adserver|adservice)\d*\./.test(host)) return true
  const parts = url.pathname.toLowerCase().split('/').filter((part) => part !== '')
  const file = parts.pop() ?? ''
  return parts.some((part) => AD_FOLDERS.has(part)) || AD_FILE_NAME.test(file)
}

export function isYouTubePage(value: string): boolean {
  try {
    const host = new URL(value).hostname.toLowerCase()
    return host === 'youtube.com' || host.endsWith('.youtube.com')
  } catch {
    return false
  }
}

/** Classic banner shapes that ordinary photos and artwork do not use. */
const BANNER_SIZES = new Set(['728x90', '970x90', '970x250', '468x60', '320x50', '320x100', '160x600', '120x600', '300x600'])

/** A banner-shaped picture that leads to another website. Neither fact alone is enough. */
export function isBannerAd(width: number | null, height: number | null, linkUrl: string | null, pageUrl: string): boolean {
  if (width === null || height === null || linkUrl === null || !BANNER_SIZES.has(`${width}x${height}`)) return false
  try {
    const site = (value: string): string => new URL(value).hostname.toLowerCase().split('.').slice(-2).join('.')
    return site(linkUrl) !== site(pageUrl)
  } catch {
    return false
  }
}

/**
 * Page-side helper for VELO's isolated-world scripts: is this element inside a box the page
 * labels as ad space? <html> and <body> are skipped, because a class there describes the
 * whole site.
 */
export const AD_CONTEXT_SCRIPT = String.raw`
  const inAdBox = (element) => {
    const word = /(?:^|[-_ ])(?:ad|ads|advert|adverts|advertisement|advertising|adsbygoogle|adslot|adunit|adbanner|adcontainer|sponsored|preroll|midroll)(?=$|[-_ \d])/i
    // "no-ads", "ad-free" and the like say the opposite, or only that the page can show ads.
    const harmless = /(?:no|non|without|with|has|hide|block)[-_]?ads?(?=$|[-_])|ads?[-_]?(?:free|block|blocker|enabled|supported|created)/i
    let node = element
    try {
      for (let depth = 0; node && depth < 6; depth++, node = node.parentElement) {
        if (node === document.body || node === document.documentElement) break
        if (node.hasAttribute('data-ad-slot') || node.hasAttribute('data-ad-client') || node.hasAttribute('data-ad-unit')) return true
        const names = [node.id || '', ...Array.from(node.classList || [])]
        for (const name of names) {
          const spaced = String(name).replace(/([a-z])([A-Z])/g, '$1-$2')
          if (word.test(spaced) && !harmless.test(spaced)) return true
        }
      }
    } catch {
      return false
    }
    return false
  }
`
