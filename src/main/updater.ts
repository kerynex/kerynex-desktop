import { app, net } from 'electron'
import { mainLogger } from './file-logger'

// Build the releases URL from base URL + channel, injected at build time.
// If not configured, update checking is disabled.
const RELEASES_BASE_URL = process.env.VITE_RELEASES_BASE_URL || ''
const RELEASE_CHANNEL = process.env.VITE_RELEASE_CHANNEL || 'stable'
const RELEASES_URL = RELEASES_BASE_URL
  ? `${RELEASES_BASE_URL}/desktop/channels/${RELEASE_CHANNEL}/desktop.json`
  : ''

export interface ReleaseAsset {
  platform: string
  arch: string
  available: boolean
  download_url: string
  checksum_sha256: string
  size_bytes: number
}

export interface ReleaseInfo {
  version: string
  release_date: string
  assets: ReleaseAsset[]
}

export interface UpdateCheckResult {
  hasUpdate: boolean
  currentVersion: string
  latestVersion: string
  releaseDate: string
  downloadUrl: string
}

function detectPlatform(): string {
  switch (process.platform) {
    case 'darwin':
      return 'macos'
    case 'win32':
      return 'windows'
    default:
      return 'linux'
  }
}

function detectArch(): string {
  return process.arch === 'arm64' ? 'arm64' : 'x86_64'
}

function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split('.').map(Number)
  const pb = b.replace(/^v/, '').split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0)
    if (diff !== 0) return diff
  }
  return 0
}

async function fetchReleaseInfo(): Promise<ReleaseInfo> {
  return new Promise((resolve, reject) => {
    const request = net.request(RELEASES_URL)
    let body = ''

    request.on('response', (response) => {
      if (response.statusCode !== 200) {
        reject(new Error(`HTTP ${response.statusCode} from releases endpoint`))
        return
      }
      response.on('data', (chunk) => {
        body += chunk.toString()
      })
      response.on('end', () => {
        try {
          resolve(JSON.parse(body))
        } catch (err) {
          reject(new Error(`Invalid release metadata: ${err}`))
        }
      })
    })

    request.on('error', (err) => {
      reject(err)
    })

    request.end()
  })
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  const currentVersion = app.getVersion()

  if (!RELEASES_URL) {
    mainLogger.warn('Updater', 'VITE_RELEASES_BASE_URL not configured, update check disabled')
    return { hasUpdate: false, currentVersion, latestVersion: '', releaseDate: '', downloadUrl: '' }
  }

  if (!RELEASES_URL.startsWith('https://')) throw new Error('Expected HTTPS release metadata')

  mainLogger.info('Updater', `Current version: ${currentVersion}`)

  const release = await fetchReleaseInfo()
  mainLogger.info('Updater', `Latest version: ${release.version}`)

  return selectUpdate(release, currentVersion, detectPlatform(), detectArch())
}

export function selectUpdate(
  release: ReleaseInfo,
  currentVersion: string,
  platform: string,
  arch: string
): UpdateCheckResult {
  const candidates = release.assets.filter(
    (a) => a.platform === platform && a.arch === arch && a.available === true
  )
  const asset = candidates.length === 1 ? candidates[0] : undefined
  const hasUpdate = Boolean(
    asset &&
    /^\d+\.\d+\.\d+$/.test(release.version) &&
    compareVersions(release.version, currentVersion) > 0 &&
    Number.isSafeInteger(asset.size_bytes) &&
    asset.size_bytes > 0 &&
    /^[a-f0-9]{64}$/i.test(asset.checksum_sha256) &&
    /^https:\/\/[a-z0-9.-]+(?::\d+)?\/[^\s?#]+\.(?:zip|dmg|exe|AppImage)$/i.test(asset.download_url)
  )

  return {
    hasUpdate,
    currentVersion,
    latestVersion: release.version,
    releaseDate: release.release_date,
    downloadUrl: hasUpdate && asset ? asset.download_url : ''
  }
}
