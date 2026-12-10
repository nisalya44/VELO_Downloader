/**
 * Google refuses to sign users in when the browser calls itself "Electron" or names an app, which
 * is how embedded browsers are recognised. VELO's website session therefore reports the plain
 * Chromium user agent. Pure function, so it can be unit-tested directly.
 */
const CHROMIUM_PRODUCTS: ReadonlySet<string> = new Set(['mozilla', 'applewebkit', 'chrome', 'safari'])

/** Removes every product token that is not part of Chromium's own user agent (Electron/x, appname/x). */
export function toChromiumUserAgent(userAgent: string): string {
  return userAgent
    .replace(/\s([A-Za-z][\w.-]*)\/\S+/g, (token, name: string) => (CHROMIUM_PRODUCTS.has(name.toLowerCase()) ? token : ''))
    .replace(/\s{2,}/g, ' ')
    .trim()
}
