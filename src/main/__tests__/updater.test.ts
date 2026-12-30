import { expect, it, vi } from 'vitest'
import { selectUpdate } from '../updater'

vi.mock('electron', () => ({ app: {}, net: {} }))
vi.mock('../file-logger', () => ({ mainLogger: {} }))

const asset = {
  platform: 'macos',
  arch: 'arm64',
  available: true,
  size_bytes: 123,
  download_url: 'https://example.org/desktop.dmg',
  checksum_sha256: 'a'.repeat(64)
}

const result = (assets: (typeof asset)[], version = '0.1.10') =>
  selectUpdate({ version, release_date: '2026-01-01', assets }, '0.1.9', 'macos', 'arm64')

it('offers a newer release only for this platform and architecture', () => {
  expect(result([asset]).downloadUrl).toBe(asset.download_url)
  expect(result([asset], '0.1.8').hasUpdate).toBe(false)
  expect(result([asset], '0.1.9').hasUpdate).toBe(false)
  expect(result([asset], '0.1.10-test').hasUpdate).toBe(false)
  expect(result([asset, asset]).hasUpdate).toBe(false)
  expect(result([]).hasUpdate).toBe(false)
})

it('does not expose a link to an invalid or unavailable package', () => {
  for (const patch of [
    { arch: 'x86_64' },
    { available: false },
    { checksum_sha256: '' },
    { size_bytes: 0 },
    { download_url: 'http://example.org/client.zip' }
  ]) {
    expect(result([{ ...asset, ...patch }]).downloadUrl).toBe('')
  }
})
