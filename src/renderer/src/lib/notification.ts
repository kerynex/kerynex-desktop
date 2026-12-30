import { logger } from '@/lib/logger'
import { useNotificationStore } from '@/lib/stores/notification-store'
import { useConversationStore, type ConversationItem } from '@/lib/stores/conversation-store'
import { useContactStore } from '@/lib/stores/contact-store'
import { useNavStore } from '@/lib/stores/nav-store'
import { useUserStore } from '@/lib/stores/user-store'
import { useGroupStore } from '@/lib/stores/group-store'
import { isGroupConversation } from '@/lib/conversation-utils'
import type { MessageEnvelope } from '@gen/shared/v1/message_pb'
import { t } from '@/lib/i18n'

function getMessageSummary(env: MessageEnvelope): string {
  const c = env.body?.content
  if (!c) return t('message.generic')
  switch (c.case) {
    case 'text': return c.value.text
    case 'audio': return t('message.audio')
    case 'video': return t('message.video')
    case 'image': return t('message.image')
    case 'markdown': return c.value.rawMarkdown
    case 'file': return c.value.filename
    case 'card': return c.value.fallbackText || t('message.card')
    case 'stream': return c.value.accumulatedText || t('message.generic')
    case 'group': return t('message.groupEvent')
    case 'recalled': return t('message.recalled')
    default: return t('message.generic')
  }
}

function getSenderName(env: MessageEnvelope): string {
  return useUserStore.getState().getUserDisplay(env.senderId).nickname
}

function getConversationTitle(convItem: ConversationItem): string {
  if (convItem.conversation_type === 2 && convItem.peer_id) {
    const group = useGroupStore.getState().groupsCache.get(convItem.peer_id)
    return group?.name || t('conversation.groupFallback', { id: convItem.conversation_id })
  }
  if (convItem.peer_id) {
    return useUserStore.getState().getUserDisplay(convItem.peer_id).nickname
  }
  return t('conversation.fallback', { id: convItem.conversation_id })
}

export function notifyNewMessage(env: MessageEnvelope, convItem: ConversationItem): void {
  const { enabled, soundEnabled } = useNotificationStore.getState()
  if (!enabled) return
  if (document.hasFocus()) return
  if (convItem.is_muted) return

  // Skip self-sent messages
  const myId = useUserStore.getState().myProfile?.user_id
  if (myId && env.senderId === myId) return

  const title = getConversationTitle(convItem)
  const isGroup = isGroupConversation(env.conversationId)
  const summary = getMessageSummary(env)
  const body = isGroup ? `${getSenderName(env)}: ${summary}` : summary

  try {
    window.api.notify.show(title, body, convItem.conversation_id)
  } catch (err) {
    logger.warn('Notification', 'Failed to send notification', err)
  }

  if (soundEnabled) playNotificationSound()
}

export function notifyContactRequest(type: 'received' | 'accepted' | 'rejected'): void {
  const { enabled } = useNotificationStore.getState()
  if (!enabled) return

  const bodyMap = {
    received: t('notification.contactReceived'),
    accepted: t('notification.contactAccepted'),
    rejected: t('notification.contactRejected')
  }

  try {
    window.api.notify.show(t('notification.contactTitle'), bodyMap[type])
  } catch (err) {
    logger.warn('Notification', 'Failed to send contact notification', err)
  }

  if (useNotificationStore.getState().soundEnabled) playNotificationSound()
}

export function updateBadgeCount(): void {
  const summary = getAppBadgeSummary()
  window.api.setBadgeCount(summary.total, summary)
}

function getAppBadgeSummary(): {
  total: number
  messageUnread: number
  pendingContacts: number
} {
  const messageUnread = useConversationStore.getState().getTotalBadgeUnreadCount()
  const myUserId = useUserStore.getState().myProfile?.user_id
  const pendingContacts = useContactStore.getState().getPendingIncomingCount(myUserId)
  return {
    total: messageUnread + pendingContacts,
    messageUnread,
    pendingContacts
  }
}

let badgeUpdaterRegistered = false
let lastBadgeSummary: ReturnType<typeof getAppBadgeSummary> | null = null

export function registerBadgeCountUpdater(): void {
  if (badgeUpdaterRegistered) return
  badgeUpdaterRegistered = true

  const refresh = () => {
    const summary = getAppBadgeSummary()
    if (
      lastBadgeSummary &&
      summary.total === lastBadgeSummary.total &&
      summary.messageUnread === lastBadgeSummary.messageUnread &&
      summary.pendingContacts === lastBadgeSummary.pendingContacts
    ) {
      return
    }
    lastBadgeSummary = summary
    window.api.setBadgeCount(summary.total, summary)
  }

  useConversationStore.subscribe(refresh)
  useContactStore.subscribe(refresh)
  useUserStore.subscribe(refresh)
  refresh()
}

/** Register once at app init to handle notification click navigation */
export function registerNotificationHandler(): void {
  window.api.notify.setPreferences({ enabled: useNotificationStore.getState().enabled })
  window.api.notify.onShow((payload) => {
    showRendererNotification(payload.title, payload.body, payload.conversationId)
  })
  window.api.notify.onNavigate((conversationId) => {
    useConversationStore.getState().selectConversation(conversationId)
    useNavStore.getState().setActivePage('chat')
  })

}

function showRendererNotification(title: string, body: string, conversationId?: string): void {
  if (!useNotificationStore.getState().enabled) return
  if (!('Notification' in window)) return

  const show = () => {
    try {
      const notification = new Notification(title, { body })
      notification.onclick = () => {
        window.api.window.showMain(conversationId)
      }
    } catch (err) {
      logger.warn('Notification', 'Failed to show renderer notification', err)
    }
  }

  if (Notification.permission === 'granted') {
    show()
    return
  }
  if (Notification.permission === 'default') {
    void Notification.requestPermission().then((permission) => {
      if (permission === 'granted') show()
    })
  }
}

function playNotificationSound(): void {
  window.api.beep()
}
