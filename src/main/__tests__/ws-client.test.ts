// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { create, toBinary } from '@bufbuild/protobuf'
import { ServerFrameSchema, ServerFrameType } from '../../generated/api/v1/gateway_frame_pb'

const mocks = vi.hoisted(() => ({
  expire: vi.fn(),
  emitRealtimeStatus: vi.fn(),
  fetchDifference: vi.fn(),
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
  }
}))

vi.mock('../auth-session', () => ({
  sessionGuard: () => () => true,
  expireSession: mocks.expire,
  getAccessToken: () => 'access-token',
  getSessionDeviceInfo: () => undefined,
  refreshAccessToken: vi.fn().mockResolvedValue(true)
}))

vi.mock('../realtime-events', () => ({
  emitRealtimeStatus: mocks.emitRealtimeStatus
}))

vi.mock('../sync-engine', () => ({
  processGatewayUpdate: vi.fn(),
  fetchDifference: mocks.fetchDifference
}))

vi.mock('../file-logger', () => ({
  mainLogger: mocks.logger
}))

class FakeWebSocket {
  static readonly CONNECTING = 0
  static readonly OPEN = 1
  static readonly CLOSING = 2
  static readonly CLOSED = 3
  static instances: FakeWebSocket[] = []

  readonly url: string
  readyState = FakeWebSocket.CONNECTING
  binaryType: BinaryType = 'blob'
  onopen: ((event: Event) => void) | null = null
  onmessage: ((event: MessageEvent) => void) | null = null
  onclose: ((event: CloseEvent) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  send = vi.fn()
  close = vi.fn(() => {
    this.readyState = FakeWebSocket.CLOSED
    this.onclose?.(new Event('close') as CloseEvent)
  })

  constructor(url: string) {
    this.url = url
    FakeWebSocket.instances.push(this)
  }

  emitErrorWithoutClose(): void {
    this.onerror?.(new Event('error'))
  }

  emitClose(): void {
    this.readyState = FakeWebSocket.CLOSED
    this.onclose?.(new Event('close') as CloseEvent)
  }
}

import { MainWsClient } from '../ws-client'

describe('MainWsClient reconnect lifecycle', () => {
  let client: MainWsClient

  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    FakeWebSocket.instances = []
    vi.stubGlobal('WebSocket', FakeWebSocket)
    client = new MainWsClient()
  })

  afterEach(() => {
    client.disconnect()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('reconnects when a socket error is not followed by a close event', () => {
    client.connect('wss://example.test/ws')
    const firstSocket = FakeWebSocket.instances[0]

    firstSocket.emitErrorWithoutClose()

    expect(firstSocket.close).toHaveBeenCalledOnce()
    expect(mocks.emitRealtimeStatus).toHaveBeenCalledWith('reconnecting')

    vi.advanceTimersByTime(1_000)

    expect(FakeWebSocket.instances).toHaveLength(2)
    expect(FakeWebSocket.instances[1].url).toBe('wss://example.test/ws')
  })

  it('reconnects when the connection attempt never settles', () => {
    client.connect('wss://example.test/ws')

    vi.advanceTimersByTime(15_000)

    expect(FakeWebSocket.instances[0].close).toHaveBeenCalledOnce()
    expect(mocks.emitRealtimeStatus).toHaveBeenCalledWith('reconnecting')

    vi.advanceTimersByTime(1_000)

    expect(FakeWebSocket.instances).toHaveLength(2)
  })

  it('does not create duplicate reconnect attempts for the same failure', () => {
    client.connect('wss://example.test/ws')
    const firstSocket = FakeWebSocket.instances[0]

    firstSocket.emitErrorWithoutClose()
    firstSocket.emitClose()
    vi.advanceTimersByTime(1_000)

    expect(FakeWebSocket.instances).toHaveLength(2)
  })

  it('cancels a pending reconnect on intentional disconnect', () => {
    client.connect('wss://example.test/ws')
    FakeWebSocket.instances[0].emitErrorWithoutClose()

    client.disconnect()
    vi.advanceTimersByTime(30_000)

    expect(FakeWebSocket.instances).toHaveLength(1)
    expect(mocks.emitRealtimeStatus).toHaveBeenLastCalledWith('offline')
  })

  function receiveError(fatal: boolean, code: number) {
    const data = toBinary(ServerFrameSchema, create(ServerFrameSchema, {
      type: ServerFrameType.ERROR,
      payload: { case: 'error', value: { fatal, error: { errorCode: code } } }
    }))
    return FakeWebSocket.instances[0].onmessage?.(new MessageEvent('message', { data }))
  }

  it('ends a replaced session without reconnecting', async () => {
    client.connect('wss://example.test/ws')
    await receiveError(true, 1008)
    expect(mocks.expire).toHaveBeenCalledOnce()
    expect(client.getWsUrl()).toBeNull()
    vi.advanceTimersByTime(60000)
    expect(FakeWebSocket.instances).toHaveLength(1)
  })

  it('does not expire sessions on unrelated errors or nonfatal notices', async () => {
    client.connect('wss://example.test/ws')
    await receiveError(false, 1008)
    await receiveError(true, 1002)
    expect(mocks.expire).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1000)
    expect(FakeWebSocket.instances).toHaveLength(2)
  })

  it('ignores an old socket while a revocation frame is being decoded', async () => {
    client.connect('wss://example.test/ws')
    const pending = receiveError(true, 1008)
    client.connect('wss://example.test/new')
    await pending
    expect(mocks.expire).not.toHaveBeenCalled()
    expect(client.getWsUrl()).toBe('wss://example.test/new')
  })
})
