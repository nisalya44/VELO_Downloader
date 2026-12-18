#!/usr/bin/env node
/**
 * One-time, safe patch of YOUR local project (it edits only what is missing, so running it twice is fine):
 *   - AppWindow.ts and DetectionPopout.ts get the VELO icon (taskbar / Alt+Tab / title bar)
 *   - the VELO menu gets "Welcome & feature guide"
 *   - package.json gets the build scripts and installer dev-dependencies
 * Run from the project root:  node scripts/apply-branding.mjs
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'

function patchSource(file, importLine, anchor, insertion, from) {
  if (!existsSync(file)) return console.warn(`! ${file} not found, skipped`)
  let text = readFileSync(file, 'utf8')
  if (text.includes('veloIcon()')) return console.log(`= ${file} already patched`)
  if (!text.includes(anchor)) return console.warn(`! ${file}: could not find "${anchor}". Add  icon: veloIcon()  to the BaseWindow options by hand.`)
  text = text.replace(anchor, anchor + insertion)
  const imports = [...text.matchAll(/^import .*$/gm)]
  const last = imports[imports.length - 1]
  text = text.slice(0, last.index + last[0].length) + '\n' + importLine + text.slice(last.index + last[0].length)
  writeFileSync(file, text)
  console.log(`+ ${file} patched`)
}

patchSource(
  'src/main/window/AppWindow.ts',
  "import { veloIcon } from '../branding'",
  "title: this.incognito ? 'VELO Incognito' : 'VELO',",
  '\n      icon: veloIcon(),'
)
patchSource(
  'src/main/window/DetectionPopout.ts',
  "import { veloIcon } from '../branding'",
  'title: options.title,',
  '\n      icon: veloIcon(),'
)

/** Regex patch that survives Windows (CRLF) line endings. Skips files that already contain `marker`. */
function patchRegex(file, marker, pattern, replacement, importLine) {
  if (!existsSync(file)) return console.warn(`! ${file} not found, skipped`)
  let text = readFileSync(file, 'utf8')
  if (text.includes(marker)) return console.log(`= ${file} already patched`)
  if (!pattern.test(text)) return console.warn(`! ${file}: could not find the spot to patch (your file differs from the GitHub copy). Tell me and I will fix it.`)
  text = text.replace(pattern, replacement)
  if (importLine) {
    const imports = [...text.matchAll(/^import .*$/gm)]
    const last = imports[imports.length - 1]
    text = text.slice(0, last.index + last[0].length) + '\n' + importLine + text.slice(last.index + last[0].length)
  }
  writeFileSync(file, text)
  console.log(`+ ${file} patched`)
}

// VELO menu: "Welcome & feature guide" (reopens the welcome window; the PDF can be saved from it)
patchRegex('src/shared/appMenu.ts', "'feature-guide'", /'settings',(\r?\n\s*)'exit'/, "'settings',$1'feature-guide',$1'exit'")
patchRegex(
  'src/renderer/src/components/appMenu/AppMenuPanel.tsx',
  "'feature-guide'",
  /(\{ command: 'delete-browsing-data'[^\n]*?icon: <TrashIcon \/> \})/,
  "$1,\n  { command: 'feature-guide', label: 'Welcome & feature guide', shortcut: '', icon: <GuideIcon /> }"
)
patchRegex(
  'src/renderer/src/components/appMenu/AppMenuPanel.tsx',
  'const GuideIcon',
  /(const TILES:)/,
  'const GuideIcon = () => (\n  <MenuIcon>\n    <path d="M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14l-4-3H6a2 2 0 0 1-2-2z" />\n    <path d="M8 8h8M8 12h5" />\n  </MenuIcon>\n)\n\n$1'
)
patchRegex(
  'src/main/ipc/registerAppMenuHandlers.ts',
  'showWelcome',
  /(\r?\n\s*)case 'exit':/,
  "$1case 'feature-guide':$1  showWelcome()$1  return$1case 'exit':",
  "import { showWelcome } from '../welcome/firstRun'"
)

const pkgFile = 'package.json'
const pkg = JSON.parse(readFileSync(pkgFile, 'utf8'))
pkg.author = pkg.author ?? 'VELO'
pkg.scripts = {
  ...pkg.scripts,
  'make-icons': 'node scripts/make-icons.mjs',
  'dist': 'npm run make-icons && electron-vite build && electron-builder --win --x64'
}
pkg.devDependencies = {
  ...pkg.devDependencies,
  'electron-builder': '^26.0.0',
  'sharp': '^0.34.0',
  'png-to-ico': '^2.1.8'
}
writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + '\n')
console.log('+ package.json updated. Now run:  npm install')
