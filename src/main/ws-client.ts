import { create, fromBinary, toBinary } from '@bufbuild/protobuf'
import {
  AuthRequestSchema,
  ClientFrameSchema,
  ClientFrameType,
  HeartbeatPingSchema,
  ServerFrameSchema,
  ServerFrameType,
  type ServerFrame
} from '../generated/api/v1/gateway_frame_pb'
import { expireSession, getAccessToken, getSessionDeviceInfo, refreshAccessToken, sessionGuard } from './auth-session'
import { emitRealtimeStatus } from './realtime-events'
import { processGatewayUpdate, fetchDifference } from './sync-engine'
import { mainLogger } from './file-logger'

const HEARTBEAT_INTERVAL = 30_000
const HEARTBEAT_TIMEOUT = 10_000
const PONG_GLOBAL_TIMEOUT = 90_000
const CONNECTION_TIMEOUT = 15_000
const CONNECTION_REPLACED = 1008
const AUTH_TIMEOUT = 10_000
const INITIAL_RECONNECT_DELAY = 1_000
const MAX_RECONNECT_DELAY = 30_000
const RECONNECT_BACKOFF = 2

export class MainWsClient {
  private ws: WebSocket | null = null
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private pongTimer: ReturnType<typeof setTimeout> | null = null
  private connectionTimer: ReturnType<typeof setTimeout> | null = null
  private authTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectCount = 0
  private intentionalClose = false
  private requestIdCounter = BigInt(0)
  private lastPongTime = 0
  private currentWsUrl: string | null = null
  private wasReconnecting = false

  connect(wsUrl: string): void {
    this.intentionalClose = false
    this.currentWsUrl = wsUrl
    this.cleanupSocket()
    mainLogger.info('WS', `Connecting to ${wsUrl}`)

    let socket: WebSocket
    try {
      socket = new WebSocket(wsUrl)
      socket.binaryType = 'arraybuffer'
      this.ws = socket
    } catch (err) {
      mainLogger.error('WS', 'Connection failed', err)
      this.beginReconnect(wsUrl)
      return
    }

    this.connectionTimer = setTimeout(() => {
      mainLogger.warn('WS', 'Connection timeout, reconnecting')
      this.recoverSocket(socket, wsUrl)
    }, CONNECTION_TIMEOUT)

    socket.onopen = () => {
      if (this.ws !== socket) return
      this.clearConnectionTimer()
      mainLogger.info('WS', 'Connected, sending auth')
      this.sendAuth()
      if (this.ws !== socket) return
      this.authTimer = setTimeout(() => {
        mainLogger.warn('WS', 'Auth timeout, reconnecting')
        this.recoverSocket(socket, wsUrl)
      }, AUTH_TIMEOUT)
    }

    const active = sessionGuard()
    socket.onmessage = async (event) => {
      if (this.ws !== socket) return
      try {
        const bytes = await toUint8Array(event.data)
        if (this.ws !== socket || !active()) return
        const frame = fromBinary(ServerFrameSchema, new Uint8Array(bytes))
        mainLogger.info('WS', `Frame type=${frame.type}`, frame.payload.case)
        this.handleFrame(frame)
      } catch (err) {
        mainLogger.warn('WS', 'Failed to decode server frame', err)
      }
    }

    socket.onclose = () => {
      if (this.ws !== socket) return
      this.ws = null
      this.stopHeartbeat()
      this.clearConnectionTimer()
      this.clearAuthTimer()
      if (!this.intentionalClose) {
        mainLogger.info('WS', 'Disconnected, will reconnect')
        this.beginReconnect(wsUrl)
      } else {
        emitRealtimeStatus('offline')
      }
    }

    socket.onerror = (err) => {
      if (this.ws !== socket) return
      mainLogger.warn('WS', 'Socket error', err)
      this.recoverSocket(socket, wsUrl)
    }
  }

  disconnect(): void {
    this.intentionalClose = true
    this.cleanup()
    this.reconnectCount = 0
    this.currentWsUrl = null
    emitRealtimeStatus('offline')
  }

  getWsUrl(): string | null {
    return this.currentWsUrl
  }

  private nextRequestId(): bigint {
    this.requestIdCounter += BigInt(1)
    return this.requestIdCounter
  }

  private sendAuth(): void {
    const token = getAccessToken()
    const socket = this.ws
    const wsUrl = this.currentWsUrl
    if (!token || !socket || !wsUrl || socket.readyState !== WebSocket.OPEN) return

    const frame = create(ClientFrameSchema, {
      requestId: this.nextRequestId(),
      type: ClientFrameType.AUTH_REQUEST,
      payload: {
        case: 'authRequest',
        value: create(AuthRequestSchema, {
          token,
          deviceInfo: getSessionDeviceInfo()
        })
      }
    })
    mainLogger.info('WS', 'AUTH_REQUEST')
    try {
      socket.send(toBinary(ClientFrameSchema, frame))
    } catch (err) {
      mainLogger.warn('WS', 'Auth send failed', err)
      this.recoverSocket(socket, wsUrl)
    }
  }

  private handleFrame(frame: ServerFrame): void {
    switch (frame.type) {
      case ServerFrameType.AUTH_RESPONSE:
        this.clearAuthTimer()
        if (frame.payload.case === 'authResponse' && frame.payload.value.success) {
          const shouldFetchDifference = this.wasReconnecting
          this.wasReconnecting = false
          this.reconnectCount = 0
          this.lastPongTime = Date.now()
          emitRealtimeStatus('online')
          mainLogger.info('WS', 'Authenticated')
          this.startHeartbeat()
          if (shouldFetchDifference) void fetchDifference()
        } else {
          mainLogger.error('WS', 'Auth failed, refreshing token before reconnect')
          void refreshAccessToken()
          this.ws?.close()
        }
        break

      case ServerFrameType.HEARTBEAT_PONG:
        this.lastPongTime = Date.now()
        if (this.pongTimer) {
          clearTimeout(this.pongTimer)
          this.pongTimer = null
        }
        break

      case ServerFrameType.UPDATE:
        if (frame.payload.case === 'update') processGatewayUpdate(frame.payload.value, true)
        break

      case ServerFrameType.ERROR:
        if (frame.payload.case === 'error') {
          const { error, fatal } = frame.payload.value
          if (fatal && error?.errorCode === CONNECTION_REPLACED) {
            this.disconnect()
            expireSession()
            return
          }
          mainLogger.error('WS', 'Server error')
          if (frame.payload.value.fatal) this.ws?.close()
        }
        break
    }
  }

  private startHeartbeat(): void {
    this.stopHeartbeat()
    this.heartbeatTimer = setInterval(() => this.sendPing(), HEARTBEAT_INTERVAL)
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
    if (this.pongTimer) {
      clearTimeout(this.pongTimer)
      this.pongTimer = null
    }
  }

  sendPing(): void {
    const socket = this.ws
    const wsUrl = this.currentWsUrl
    if (!socket || !wsUrl || socket.readyState !== WebSocket.OPEN) return

    if (this.lastPongTime > 0 && Date.now() - this.lastPongTime > PONG_GLOBAL_TIMEOUT) {
      mainLogger.warn('WS', 'No pong received in 90s, reconnecting')
      this.recoverSocket(socket, wsUrl)
      return
    }

    const frame = create(ClientFrameSchema, {
      requestId: this.nextRequestId(),
      type: ClientFrameType.HEARTBEAT_PING,
      payload: {
        case: 'heartbeatPing',
        value: create(HeartbeatPingSchema, {})
      }
    })
    mainLogger.info('WS', 'HEARTBEAT_PING')
    try {
      socket.send(toBinary(ClientFrameSchema, frame))
    } catch (err) {
      mainLogger.warn('WS', 'Heartbeat send failed', err)
      this.recoverSocket(socket, wsUrl)
      return
    }

    this.pongTimer = setTimeout(() => {
      mainLogger.warn('WS', 'Pong timeout, reconnecting')
      this.recoverSocket(socket, wsUrl)
    }, HEARTBEAT_TIMEOUT)
  }

  private beginReconnect(wsUrl: string): void {
    if (this.intentionalClose) return
    emitRealtimeStatus('reconnecting')
    this.wasReconnecting = true
    this.scheduleReconnect(wsUrl)
  }

  private recoverSocket(socket: WebSocket, wsUrl: string): void {
    if (this.ws !== socket) return

    this.stopHeartbeat()
    this.clearConnectionTimer()
    this.clearAuthTimer()
    socket.onopen = null
    socket.onmessage = null
    socket.onclose = null
    socket.onerror = null
    this.ws = null

    if (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING) {
      try {
        socket.close()
      } catch (err) {
        mainLogger.warn('WS', 'Socket close failed during recovery', err)
      }
    }

    this.beginReconnect(wsUrl)
  }

  private scheduleReconnect(wsUrl: string): void {
    if (this.intentionalClose || this.reconnectTimer) return
    const delay = Math.min(
      INITIAL_RECONNECT_DELAY * Math.pow(RECONNECT_BACKOFF, this.reconnectCount),
      MAX_RECONNECT_DELAY
    )
    this.reconnectCount++
    mainLogger.info('WS', `Reconnecting in ${delay}ms (attempt ${this.reconnectCount})`)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.connect(wsUrl)
    }, delay)
  }

  private clearConnectionTimer(): void {
    if (this.connectionTimer) {
      clearTimeout(this.connectionTimer)
      this.connectionTimer = null
    }
  }

  private clearAuthTimer(): void {
    if (this.authTimer) {
      clearTimeout(this.authTimer)
      this.authTimer = null
    }
  }

  private cleanupSocket(): void {
    this.stopHeartbeat()
    this.clearConnectionTimer()
    this.clearAuthTimer()
    this.lastPongTime = 0
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.ws) {
      this.ws.onopen = null
      this.ws.onmessage = null
      this.ws.onclose = null
      this.ws.onerror = null
      if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
        this.ws.close()
      }
      this.ws = null
    }
  }

  private cleanup(): void {
    this.cleanupSocket()
  }
}

async function toUint8Array(data: unknown): Promise<Uint8Array> {
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  }
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    return new Uint8Array(await data.arrayBuffer())
  }
  if (typeof data === 'string') return new TextEncoder().encode(data)
  throw new Error('Unsupported WebSocket message data')
}

export const mainWsClient = new MainWsClient()
