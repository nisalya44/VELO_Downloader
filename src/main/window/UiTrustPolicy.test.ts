import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
// @ts-ignore -- Node's built-in TypeScript loader needs the explicit .ts extension
import { createUiTrustPolicy } from './UiTrustPolicy.ts'

const base = mkdtempSync(join(tmpdir(), 'velo-trust-'))
const rendererDir = join(base, 'renderer')
mkdirSync(join(rendererDir, 'assets'), { recursive: true })
mkdirSync(join(rendererDir, 'sub'))
mkdirSync(join(base, 'renderer-evil'))
writeFileSync(join(rendererDir, 'index.html'), '<html></html>')
writeFileSync(join(rendererDir, 'sub', 'page.html'), '<html></html>')
writeFileSync(join(rendererDir, 'assets', 'app.js'), '// js')
writeFileSync(join(base, 'renderer-evil', 'index.html'), '<html></html>')
writeFileSync(join(base, 'outside.html'), '<html></html>')
after(() => rmSync(base, { recursive: true, force: true }))

const fileUrl = (path: string): string => pathToFileURL(path).href

test('dev server: trusts only the exact origin', () => {
  const policy = createUiTrustPolicy({ devServerUrl: 'http://localhost:5173/', rendererDir })
  assert.equal(policy.entryUrl, 'http://localhost:5173/')
  assert.equal(policy.isTrustedUrl('http://localhost:5173/'), true)
  assert.equal(policy.isTrustedUrl('http://localhost:5173/some/path?x=1#y'), true)
})

test('dev server: rejects look-alike and cross-origin URLs', () => {
  const policy = createUiTrustPolicy({ devServerUrl: 'http://localhost:5173/', rendererDir })
  for (const bad of [
    'http://localhost:5173.evil.com/',
    'http://localhost:5173@evil.com/',
    'http://user@localhost:5173/',
    'http://localhost:5174/',
    'https://localhost:5173/',
    'http://127.0.0.1:5173/',
    'http://evil.com/',
    'file:///C:/Windows/win.ini',
    'javascript:alert(1)',
    'about:blank',
    ''
  ]) {
    assert.equal(policy.isTrustedUrl(bad), false, bad)
  }
})

test('dev server: refuses non-loopback or non-http dev URLs', () => {
  for (const bad of ['http://evil.com:5173/', 'https://localhost:5173/', 'http://user:pw@localhost:5173/', 'not a url']) {
    assert.throws(() => createUiTrustPolicy({ devServerUrl: bad, rendererDir }), /Refusing to trust a renderer dev server/)
  }
})

test('built renderer: trusts html files inside the renderer directory', () => {
  const policy = createUiTrustPolicy({ rendererDir })
  assert.equal(policy.isTrustedUrl(policy.entryUrl), true)
  assert.equal(policy.isTrustedUrl(policy.entryUrl + '?a=1#b'), true)
  assert.equal(policy.isTrustedUrl(fileUrl(join(rendererDir, 'sub', 'page.html'))), true)
})

test('built renderer: rejects siblings, traversal, non-html, missing files and network paths', () => {
  const policy = createUiTrustPolicy({ rendererDir })
  for (const bad of [
    fileUrl(join(base, 'renderer-evil', 'index.html')),
    fileUrl(rendererDir) + '/../renderer-evil/index.html',
    fileUrl(join(base, 'outside.html')),
    fileUrl(join(rendererDir, 'assets', 'app.js')),
    fileUrl(join(rendererDir, 'missing.html')),
    'file://evil-host/share/index.html',
    'http://localhost:5173/',
    'https://example.com/',
    'about:blank',
    'not a url'
  ]) {
    assert.equal(policy.isTrustedUrl(bad), false, bad)
  }
})

test('built renderer: fails loudly when the build is missing', () => {
  assert.throws(() => createUiTrustPolicy({ rendererDir: join(base, 'does-not-exist') }), /npm\.cmd run build/)
})