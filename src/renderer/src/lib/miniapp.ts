/**
 * Mini App launch utilities for the renderer process.
 *
 * Provides functions to prepare Mini App sessions from various entry points:
 * - Private chat menu button
 * - Card Action (Action.OpenMiniApp)
 * - Direct Link (kerynex://miniapp/{username}?startparam=xxx)
 * - Agent detail page "Open App" button
 */
import { agentClient } from '@/lib/network/rpc-client'
import { useUserStore } from '@/lib/stores/user-store'
import { useMiniAppStore } from '@/lib/stores/miniapp-store'
import { logger } from '@/lib/logger'

export interface MiniAppSessionPayload {
  instanceId: string
  dedupeKey: string
  agentUserId: number
  agentName: string
  agentAvatarUrl: string
  miniAppUrl: string
  initData: string
  startParam: string
  platform: string
  allowedOrigins: string[]
  permissions: number
  themeParams: string
  conversationId: string
}

interface MiniAppSessionContext {
  instanceId: string
  agentUserId: number
  conversationId: string
  startParam: string
}

/**
 * Get the current theme parameters for passing to Mini Apps.
 */
export function getThemeParams(): Record<string, string> {
  const isDark = document.documentElement.classList.contains('dark')
  const style = getComputedStyle(document.documentElement)

  return {
    bg_color: style.getPropertyValue('--background').trim() || (isDark ? '#0a0a0a' : '#ffffff'),
    text_color: style.getPropertyValue('--foreground').trim() || (isDark ? '#fafafa' : '#0a0a0a'),
    hint_color: style.getPropertyValue('--muted-foreground').trim() || (isDark ? '#a3a3a3' : '#737373'),
    link_color: style.getPropertyValue('--primary').trim() || '#22c55e',
    button_color: style.getPropertyValue('--primary').trim() || '#22c55e',
    button_text_color: style.getPropertyValue('--primary-foreground').trim() || '#ffffff',
    secondary_bg_color: style.getPropertyValue('--muted').trim() || (isDark ? '#262626' : '#f5f5f5')
  }
}

function createMiniAppInstanceId(agentUserId: number, conversationId: string, startParam: string): string {
  const normalized = startParam.trim() || 'default'
  const nonce = Math.random().toString(36).slice(2, 10)
  return `miniapp:${agentUserId}:${conversationId}:${normalized}:${nonce}`
}

export function buildMiniAppDedupeKey(agentUserId: number, conversationId: string, startParam = ''): string {
  return `${agentUserId}:${conversationId}:${startParam.trim()}`
}

async function resolveMiniAppSessionPayload(
  context: MiniAppSessionContext
): Promise<MiniAppSessionPayload> {
  const launchRes = await agentClient.getMiniAppLaunchData({
    agentUserId: context.agentUserId,
    conversationId: BigInt(context.conversationId),
    startParam: context.startParam,
    platform: 'desktop'
  })

  const userDisplay = useUserStore.getState().getUserDisplay(context.agentUserId)
  const agentInfo = useMiniAppStore.getState().getAgentMiniApp(context.agentUserId)
  const agentName = userDisplay.nickname || 'Mini App'
  const agentAvatarUrl = userDisplay.avatar_url || ''
  const permissions = agentInfo?.miniAppPermissions ?? 0
  const allowedOrigins: string[] = []
  const themeParams = JSON.stringify(getThemeParams())

  return {
    instanceId: context.instanceId,
    dedupeKey: buildMiniAppDedupeKey(context.agentUserId, context.conversationId, context.startParam),
    agentUserId: context.agentUserId,
    agentName,
    agentAvatarUrl,
    miniAppUrl: launchRes.miniAppUrl,
    initData: launchRes.initData,
    startParam: context.startParam,
    platform: 'desktop',
    allowedOrigins,
    permissions,
    themeParams,
    conversationId: context.conversationId
  }
}

/**
 * Prepare a Mini App session for either docked manager rendering or an independent window.
 */
export async function prepareMiniAppSession(
  agentUserId: number,
  conversationId: string,
  startParam: string = ''
): Promise<MiniAppSessionPayload> {
  try {
    return await resolveMiniAppSessionPayload({
      instanceId: createMiniAppInstanceId(agentUserId, conversationId, startParam),
      agentUserId,
      conversationId,
      startParam
    })
  } catch (err) {
    logger.error('MiniApp', 'Failed to prepare Mini App session', err)
    throw err
  }
}

export async function refreshMiniAppSession(session: Pick<
  MiniAppSessionPayload,
  'instanceId' | 'agentUserId' | 'conversationId' | 'startParam'
>): Promise<MiniAppSessionPayload> {
  try {
    return await resolveMiniAppSessionPayload({
      instanceId: session.instanceId,
      agentUserId: session.agentUserId,
      conversationId: session.conversationId,
      startParam: session.startParam
    })
  } catch (err) {
    logger.error('MiniApp', 'Failed to refresh Mini App session launch data', err)
    throw err
  }
}

export async function openMiniAppView(
  session: MiniAppSessionPayload,
  mode: 'docked' | 'windowed'
): Promise<void> {
  await window.miniApp.open({
    instanceId: session.instanceId,
    agentUserId: session.agentUserId,
    agentName: session.agentName,
    agentAvatarUrl: session.agentAvatarUrl,
    miniAppUrl: session.miniAppUrl,
    initData: session.initData,
    startParam: session.startParam,
    platform: session.platform,
    allowedOrigins: session.allowedOrigins,
    permissions: session.permissions,
    themeParams: session.themeParams,
    conversationId: session.conversationId,
    mode
  })
}

export async function openMiniAppWindow(session: MiniAppSessionPayload): Promise<void> {
  await openMiniAppView(session, 'windowed')
}

/**
 * Parse a kerynex:// deep link for Mini App.
 * Returns null if the URL is not a valid Mini App deep link.
 */
export function parseMiniAppDeepLink(url: string): {
  agentUsername: string
  startParam: string
} | null {
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'kerynex:') return null
    if (parsed.hostname !== 'miniapp') return null

    const agentUsername = parsed.pathname.replace(/^\//, '')
    if (!agentUsername) return null

    const startParam = parsed.searchParams.get('startparam') || ''
    return { agentUsername, startParam }
  } catch {
    return null
  }
}
