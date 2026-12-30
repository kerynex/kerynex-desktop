import { create, toBinary, fromBinary } from '@bufbuild/protobuf'
import {
  ClientFrameSchema,
  ServerFrameSchema,
  AuthRequestSchema,
  HeartbeatPingSchema,
  ClientFrameType,
  ServerFrameType,
  type ServerFrame
} from '@gen/api/v1/gateway_frame_pb'
import { useTokenStore } from './token-store'
import { useNetStatusStore } from './net-status'
import { getDeviceInput } from './device'
import { refreshAccessTokenDedup } from './rpc-client'
import { logger } from '@/lib/logger'

const HEARTBEAT_INTERVAL = 30_000
const HEARTBEAT_TIMEOUT = 10_000
const PONG_GLOBAL_TIMEOUT = 90_000
const AUTH_TIMEOUT = 10_000
const INITIAL_RECONNECT_DELAY = 1_000
const MAX_RECONNECT_DELAY = 30_000
const RECONNECT_BACKOFF = 2

type ServerFrameHandler = (frame: ServerFrame) => void

class WsClient {
  private ws: WebSocket | null = null
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null
  private pongTimer: ReturnType<typeof setTimeout> | null = null
  private authTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private reconnectCount = 0
  private intentionalClose = false
  private requestIdCounter = BigInt(0)
  private onServerFrame: ServerFrameHandler | null = null
  private lastPongTime = 0
  private currentWsUrl: string | null = null

  setFrameHandler(handler: ServerFrameHandler): void {
    this.onServerFrame = handler
  }

  connect(wsUrl: string): void {
    this.intentionalClose = false
    this.currentWsUrl = wsUrl
    this.cleanup()

    logger.info('WS', `Connecting to ${wsUrl}`)

    try {
      this.ws = new WebSocket(wsUrl)
      this.ws.binaryType = 'arraybuffer'
    } catch (err) {
      logger.error('WS', 'Connection failed', err)
      this.scheduleReconnect(wsUrl)
      return
    }

    this.ws.onopen = () => {
      logger.info('WS', 'Connected, sending auth')
      this.sendAuth()
      this.authTimer = setTimeout(() => {
        logger.warn('WS', 'Auth timeout, closing')
        this.ws?.close()
      }, AUTH_TIMEOUT)
    }

    this.ws.onmessage = (event) => {
      const data = event.data as ArrayBuffer
      let frame: ServerFrame
      try {
        frame = fromBinary(ServerFrameSchema, new Uint8Array(data))
      } catch {
        return
      }
      logger.info('WS', `← Frame type=${frame.type}`, frame.payload.case)
      this.handleFrame(frame)
    }

    this.ws.onclose = () => {
      this.stopHeartbeat()
      if (this.authTimer) {
        clearTimeout(this.authTimer)
        this.authTimer = null
      }
      if (!this.intentionalClose) {
        logger.info('WS', 'Disconnected, will reconnect')
        useNetStatusStore.getState().setStatus('reconnecting')
        this.scheduleReconnect(wsUrl)
      } else {
        useNetStatusStore.getState().setStatus('offline')
      }
    }

    this.ws.onerror = () => {}
  }

  disconnect(): void {
    this.intentionalClose = true
    this.cleanup()
    this.reconnectCount = 0
    this.currentWsUrl = null
    useNetStatusStore.getState().setStatus('offline')
  }

  getWsUrl(): string | null {
    return this.currentWsUrl
  }

  private nextRequestId(): bigint {
    this.requestIdCounter += BigInt(1)
    return this.requestIdCounter
  }

  private sendAuth(): void {
    const token = useTokenStore.getState().accessToken
    if (!token || !this.ws || this.ws.readyState !== WebSocket.OPEN) return

    const frame = create(ClientFrameSchema, {
      requestId: this.nextRequestId(),
      type: ClientFrameType.AUTH_REQUEST,
      payload: {
        case: 'authRequest',
        value: create(AuthRequestSchema, {
          token,
          deviceInfo: getDeviceInput()
        })
      }
    })
    logger.info('WS', '→ AUTH_REQUEST')
    this.ws.send(toBinary(ClientFrameSchema, frame))
  }

  private handleFrame(frame: ServerFrame): void {
    switch (frame.type) {
      case ServerFrameType.AUTH_RESPONSE:
        if (this.authTimer) {
          clearTimeout(this.authTimer)
          this.authTimer = null
        }
        if (frame.payload.case === 'authResponse' && frame.payload.value.success) {
          this.reconnectCount = 0
          this.lastPongTime = Date.now()
          useNetStatusStore.getState().setStatus('online')
          logger.info('WS', 'Authenticated')
          this.startHeartbeat()
        } else {
          logger.error('WS', 'Auth failed, attempting token refresh before reconnect')
          this.ws?.close()
          // Try refreshing the token before reconnecting so the next attempt uses a fresh one
          refreshAccessTokenDedup().catch(() => {})
        }
        break

      case ServerFrameType.HEARTBEAT_PONG:
        this.lastPongTime = Date.now()
        if (this.pongTimer) {
          clearTimeout(this.pongTimer)
          this.pongTimer = null
        }
        break

      case ServerFrameType.ERROR:
        if (frame.payload.case === 'error') {
          logger.error('WS', 'Server error')
          if (frame.payload.value.fatal) this.ws?.close()
        }
        break

      default:
        break
    }

    this.onServerFrame?.(frame)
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
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return

    // Global pong timeout: no pong received in 90s
    if (this.lastPongTime > 0 && Date.now() - this.lastPongTime > PONG_GLOBAL_TIMEOUT) {
      logger.warn('WS', 'No pong received in 90s, closing')
      this.ws.close()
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
    logger.info('WS', '→ HEARTBEAT_PING')
    this.ws.send(toBinary(ClientFrameSchema, frame))

    this.pongTimer = setTimeout(() => {
      logger.warn('WS', 'Pong timeout, closing')
      this.ws?.close()
    }, HEARTBEAT_TIMEOUT)
  }

  private scheduleReconnect(wsUrl: string): void {
    if (this.intentionalClose) return

    const delay = Math.min(
      INITIAL_RECONNECT_DELAY * Math.pow(RECONNECT_BACKOFF, this.reconnectCount),
      MAX_RECONNECT_DELAY
    )
    this.reconnectCount++
    logger.info('WS', `Reconnecting in ${delay}ms (attempt ${this.reconnectCount})`)

    this.reconnectTimer = setTimeout(() => {
      this.connect(wsUrl)
    }, delay)
  }

  private cleanup(): void {
    this.stopHeartbeat()
    this.lastPongTime = 0
    if (this.authTimer) {
      clearTimeout(this.authTimer)
      this.authTimer = null
    }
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
}

export const wsClient = new WsClient()
