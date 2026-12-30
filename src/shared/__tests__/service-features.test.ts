import { describe, expect, it } from 'vitest'
import { FALLBACK_API_BASE_URL as defaultApi, serviceFeatures, isDefaultService, normalizeGatewayWsUrl } from '../service-config'

describe('service boundaries', () => {
  it('uses independent flags from the current server', () => {
    expect(serviceFeatures()).toEqual({ media: true, verification: true })
    const headers = new Headers({ 'kerynex-disabled-features': ' PUSH, media' })
    expect(serviceFeatures(headers)).toEqual({ media: false, verification: true })
  })
  it('recognizes the default origin', () => {
    expect(isDefaultService(defaultApi + ':443/')).toBe(true)
    expect(isDefaultService(defaultApi + '.example.org')).toBe(false)
    expect(isDefaultService('http://localhost:8080')).toBe(false)
  })
  it('rejects a default gateway override and TLS downgrade', () => {
    expect(() => normalizeGatewayWsUrl('wss://kerynex.codectn.com/ws', 'https://example.org')).toThrow()
    expect(() => normalizeGatewayWsUrl('wss://other.example.org/ws', defaultApi)).toThrow()
    expect(() => normalizeGatewayWsUrl('ws://example.org/ws', 'https://example.org')).toThrow()
    expect(normalizeGatewayWsUrl('ws://localhost:8444/ws', 'http://localhost:8080')).toBe('ws://localhost:8444/ws')
  })
})
