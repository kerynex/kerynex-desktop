import { create as pbCreate } from '@bufbuild/protobuf'
import type { DeviceInput } from '@gen/api/v1/auth_service_pb'
import { DeviceInputSchema } from '@gen/api/v1/auth_service_pb'
import { DeviceType } from '@gen/shared/v1/user_pb'

const DEVICE_ID_KEY = 'kerynex_device_id'

let cachedAppVersion = '0.0.0'
window.api.getVersion().then((v) => { cachedAppVersion = v }).catch(() => {})

function getOrCreateDeviceId(): string {
  let id = localStorage.getItem(DEVICE_ID_KEY)
  if (!id) {
    id = crypto.randomUUID()
    localStorage.setItem(DEVICE_ID_KEY, id)
  }
  return id
}

function getOsVersion(): string {
  const ua = navigator.userAgent
  // macOS: "Mac OS X 10_15_7" or "Mac OS X 15_2"
  const mac = ua.match(/Mac OS X ([\d._]+)/)
  if (mac) return mac[1].replace(/_/g, '.')
  // Windows: "Windows NT 10.0"
  const win = ua.match(/Windows NT ([\d.]+)/)
  if (win) return win[1]
  // Linux
  const linux = ua.match(/Linux ([\w.]+)/)
  if (linux) return linux[1]
  return 'unknown'
}

export function getDeviceInput(): DeviceInput {
  const platform = navigator.platform || ''
  let deviceName = 'Desktop'
  let deviceModel = platform

  if (platform.startsWith('Mac')) {
    deviceName = 'Mac'
    deviceModel = 'macOS'
  } else if (platform.startsWith('Win')) {
    deviceName = 'Windows PC'
    deviceModel = 'Windows'
  } else if (platform.startsWith('Linux')) {
    deviceName = 'Linux PC'
    deviceModel = 'Linux'
  }

  return pbCreate(DeviceInputSchema, {
    deviceId: getOrCreateDeviceId(),
    deviceType: DeviceType.DESKTOP,
    deviceName,
    deviceModel,
    osVersion: getOsVersion(),
    appVersion: cachedAppVersion
  })
}
