import { runBackgroundRpcWithRetry, syncClient } from '@/lib/network/rpc-client'
import { logger } from '@/lib/logger'
import { handleSnUpdate, handleNonSnUpdate, cacheUpdateRelatedData } from './update-handler'
import type { Update } from '@gen/api/v1/gateway_frame_pb'
import type { SnUpdate } from '@gen/shared/v1/updates_pb'

let localSn = 0
let serverSn = 0
let isSyncing = false
let processQueue: Promise<void> = Promise.resolve()

export function resetSyncState(): void {
  localSn = 0
  serverSn = 0
  isSyncing = false
  processQueue = Promise.resolve()
}

export async function initLocalSn(): Promise<void> {
  const state = (await window.api.db.syncState.getByKey('current')) as
    | { local_sn: number }
    | undefined
  localSn = state?.local_sn || 0
  logger.info('Sync', `Loaded local_sn=${localSn}`)
}

export function getLocalSn(): number {
  return localSn
}

export function setServerSn(sn: number): void {
  serverSn = sn
}

export function getServerSn(): number {
  return serverSn
}

async function updateLocalSn(sn: number): Promise<void> {
  localSn = sn
  await window.api.db.syncState.upsert({
    key: 'current',
    local_sn: sn,
    local_sn_updated_at: Date.now()
  })
}

export async function processSnUpdate(update: SnUpdate, isPush: boolean): Promise<void> {
  const sn = update.sn
  if (sn <= localSn) return // duplicate or old
  if (sn > localSn + 1) {
    // Gap detected
    logger.warn('Sync', `Gap detected: local_sn=${localSn}, received sn=${sn}`)
    await fetchDifference()
    return
  }
  // sn == localSn + 1
  await handleSnUpdate(update, isPush)
  await updateLocalSn(sn)
}

export function processUpdate(update: Update, isPush: boolean): void {
  processQueue = processQueue
    .then(async () => {
      cacheUpdateRelatedData(update)

      if (update.update.case === 'snUpdate' && update.update.value) {
        await processSnUpdate(update.update.value, isPush)
      } else if (update.update.case === 'nonSnUpdate' && update.update.value) {
        await handleNonSnUpdate(update.update.value)
      }
    })
    .catch((err) => {
      logger.error('Sync', 'processUpdate queue error', err)
    })
}

export async function fetchDifference(): Promise<boolean> {
  if (isSyncing) return false
  isSyncing = true
  logger.info('Sync', `Fetching difference from sn=${localSn}`)

  try {
    while (true) {
      const res = await runBackgroundRpcWithRetry('SyncService.GetDifference', (options) =>
        syncClient.getDifference({ sn: localSn }, options)
      )

      if (res.updateTooLong) {
        logger.warn('Sync', 'Update too long, need cold start')
        isSyncing = false
        return true // signal cold start needed
      }

      for (const snUpdate of res.updates) {
        if (snUpdate.sn > localSn) {
          await handleSnUpdate(snUpdate, false)
          await updateLocalSn(snUpdate.sn)
        }
      }

      // sync to server sn after process the snUpdate
      await updateLocalSn(res.sn)

      if (!res.hasMore) break
    }
    logger.info('Sync', `Sync complete, local_sn=${localSn}`)
  } catch (err) {
    logger.error('Sync', 'fetchDifference failed', err)
  } finally {
    isSyncing = false
  }
  return false
}
