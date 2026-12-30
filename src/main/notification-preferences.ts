interface NotificationPreferences {
  enabled: boolean
}

let preferences: NotificationPreferences = {
  enabled: true
}

export function setNotificationPreferences(next: Partial<NotificationPreferences>): void {
  preferences = { ...preferences, ...next }
}

export function getNotificationPreferences(): NotificationPreferences {
  return preferences
}
