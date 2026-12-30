export const FALLBACK_API_BASE_URL = 'https://kerynex.codectn.com'

export function serviceFeatures(headers?: Headers) {
  const disabled = (headers?.get('Kerynex-Disabled-Features') ?? '')
    .toLowerCase()
    .split(',')
    .map((value) => value.trim())
  return { verification: !disabled.includes('verification'), media: !disabled.includes('media') }
}

export interface ResolvedServiceConfig {
  features: ReturnType<typeof serviceFeatures>
  apiBaseUrl: string
  defaultApiBaseUrl: string
  isCustom: boolean
  gatewayWsUrl: string
  login: {
    emailEnabled: boolean
    phoneEnabled: boolean
  }
}

function normalizeUrl(input: string, protocols: readonly string[], label: string): URL {
  const value = input.trim()
  if (!value) throw new Error(`${label} is required`)

  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(`${label} is not a valid URL`)
  }

  if (!protocols.includes(url.protocol)) {
    throw new Error(`${label} must use ${protocols.join(' or ')}`)
  }
  if (!url.hostname) throw new Error(`${label} must include a host`)
  if (url.username || url.password) throw new Error(`${label} must not include credentials`)
  if (url.search || url.hash)
    throw new Error(`${label} must not include query parameters or fragments`)

  return url
}

export function normalizeApiBaseUrl(input: string): string {
  const url = normalizeUrl(input, ['http:', 'https:'], 'API base URL')
  const pathname = url.pathname.replace(/\/+$/, '')
  return `${url.origin}${pathname === '/' ? '' : pathname}`
}

// Keep the service picker in sync with the renderer's connect-src policy.
export function isDesktopServiceAllowed(input: string, development: boolean): boolean {
  try {
    const url = new URL(normalizeApiBaseUrl(input))
    return url.protocol === 'https:' || (development && url.hostname === 'localhost')
  } catch {
    return false
  }
}

export function isDefaultService(apiBaseUrl: string): boolean {
  return normalizeApiBaseUrl(apiBaseUrl) === FALLBACK_API_BASE_URL
}

export function normalizeGatewayWsUrl(input: string, apiBaseUrl?: string): string {
  const url = normalizeUrl(input, ['ws:', 'wss:'], 'WebSocket URL')
  if (apiBaseUrl && new URL(apiBaseUrl).protocol === 'https:' && url.protocol !== 'wss:') {
    throw new Error('HTTPS requires a secure WebSocket gateway')
  }
  const defaultGateway = url.origin === 'wss://kerynex.codectn.com'
  if (apiBaseUrl && (isDefaultService(apiBaseUrl) !== defaultGateway || (defaultGateway && url.pathname !== '/ws'))) {
    throw new Error('Unexpected default service gateway')
  }
  return url.toString()
}
