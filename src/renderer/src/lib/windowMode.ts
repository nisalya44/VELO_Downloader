/**
 * Incognito windows load VELO's page with ?mode=incognito. The main process decides this when it
 * creates the window; the page only reads it to pick the theme and the start page.
 */
export const isIncognitoWindow: boolean =
  new URLSearchParams(window.location.search).get('mode') === 'incognito'
