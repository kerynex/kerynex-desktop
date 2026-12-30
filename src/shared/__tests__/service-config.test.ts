import { describe, expect, it } from 'vitest'
import { isDesktopServiceAllowed, normalizeApiBaseUrl, normalizeGatewayWsUrl } from '../service-config'

describe('service config URL validation', () => {
  it('requires HTTPS even for local packaged services', () => {
    expect(isDesktopServiceAllowed('http://localhost:8080', false)).toBe(false)
    expect(isDesktopServiceAllowed('https://chat.example.com/im/', false)).toBe(true)
    expect(isDesktopServiceAllowed('https://chat.example.com/?query', false)).toBe(false)
    expect(isDesktopServiceAllowed('invalid', false)).toBe(false)
  })

  it('allows HTTP only for the development localhost origin', () => {
    expect(isDesktopServiceAllowed('http://localhost:8080', true)).toBe(true)
    expect(isDesktopServiceAllowed('http://localhost.example.com', true)).toBe(false)
    expect(isDesktopServiceAllowed('http://127.0.0.1:8080', true)).toBe(false)
    expect(isDesktopServiceAllowed('https://127.0.0.1:8080', true)).toBe(true)
  })

  it('normalizes API base URLs without changing an optional path prefix', () => {
    expect(normalizeApiBaseUrl(' https://api.example.com/kerynex/// ')).toBe(
      'https://api.example.com/kerynex'
    )
  })

  it('rejects unsafe or ambiguous API base URLs', () => {
    expect(() => normalizeApiBaseUrl('ftp://api.example.com')).toThrow(/http/)
    expect(() => normalizeApiBaseUrl('https://user:secret@example.com')).toThrow(/credentials/)
    expect(() => normalizeApiBaseUrl('https://api.example.com?tenant=one')).toThrow(/query/)
  })

  it('accepts only WebSocket protocols for discovered gateway endpoints', () => {
    expect(normalizeGatewayWsUrl('wss://ws.example.com/ws')).toBe('wss://ws.example.com/ws')
    expect(() => normalizeGatewayWsUrl('https://ws.example.com/ws')).toThrow(/ws/)
  })
})
