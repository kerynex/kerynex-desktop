import type { Update } from '../generated/api/v1/gateway_frame_pb'
import type { SnUpdate } from '../generated/shared/v1/updates_pb'
import { getRepos, hasUserDatabase } from './ipc-handlers'
import { mainSyncClient, runMainBackgroundRpcWithRetry } from './rpc-client'
import {
  cacheUpdateRelatedData,
  handleNonSnUpdate,
  handleSnUpdate,
  mergeChangedSummary
} from './update-handler'
import { emitColdStartRequired, emitSyncApplied, type SyncChangedSummary } from './realtime-events'
import { mainLogger } from './file-logger'

let localSn: number | null = null
let syncPromise: Promise<boolean> | null = null
let processQueue: Promise<void> = Promise.resolve()

export function resetMainSyncState(): void {
  localSn = null
  syncPromise = null
  processQueue = Promise.resolve()
}

async function ensureLocalSn(): Promise<number> {
  if (localSn !== null) return localSn
  if (!hasUserDatabase()) {
    localSn = 0
    return localSn
  }
  const state = getRepos().syncState.getByKey('current')
  localSn = state?.local_sn || 0
  mainLogger.info('Sync', `Loaded local_sn=${localSn}`)
  return localSn
}

async function updateLocalSn(sn: number): Promise<void> {
  localSn = sn
  getRepos().syncState.upsert({
    key: 'current',
    local_sn: sn,
    local_sn_updated_at: Date.now()
  })
}

export async function processSnUpdate(
  update: SnUpdate,
  isPush: boolean
): Promise<SyncChangedSummary> {
  const current = await ensureLocalSn()
  const sn = update.sn
  if (sn <= current) return {}
  if (sn > current + 1) {
    mainLogger.warn('Sync', `Gap detected: local_sn=${current}, received sn=${sn}`)
    await fetchDifference()
    return {}
  }

  const changed = await handleSnUpdate(update, isPush)
  await updateLocalSn(sn)
  return changed
}

export function processGatewayUpdate(update: Update, isPush: boolean): void {
  processQueue = processQueue
    .then(async () => {
      const related = cacheUpdateRelatedData(update)
      let changed: SyncChangedSummary = related
      if (update.update.case === 'snUpdate' && update.update.value) {
        changed = mergeChangedSummary(changed, await processSnUpdate(update.update.value, isPush))
      } else if (update.update.case === 'nonSnUpdate' && update.update.value) {
        changed = mergeChangedSummary(changed, await handleNonSnUpdate(update.update.value))
      }
      if (Object.keys(changed).length) emitSyncApplied({ isPush, changed })
    })
    .catch((err) => {
      mainLogger.error('Sync', 'processUpdate queue error', err)
    })
}

export async function fetchDifference(): Promise<boolean> {
  if (syncPromise) return syncPromise

  syncPromise = (async () => {
    if (!hasUserDatabase()) return false
    await ensureLocalSn()
    let batchChanged: SyncChangedSummary = {}
    mainLogger.info('Sync', `Fetching difference from sn=${localSn ?? 0}`)

    try {
      while (true) {
        const res = await runMainBackgroundRpcWithRetry('SyncService.GetDifference', (options) =>
          mainSyncClient.getDifference({ sn: localSn ?? 0 }, options)
        )
        if (res.updateTooLong) {
          mainLogger.warn('Sync', 'Update too long, cold start required')
          emitColdStartRequired()
          return true
        }

        for (const snUpdate of res.updates) {
          if (snUpdate.sn > (localSn ?? 0)) {
            batchChanged = mergeChangedSummary(batchChanged, await handleSnUpdate(snUpdate, false))
            await updateLocalSn(snUpdate.sn)
          }
        }

        await updateLocalSn(res.sn)
        if (!res.hasMore) break
      }

      if (Object.keys(batchChanged).length) {
        emitSyncApplied({ isPush: false, changed: batchChanged })
      }
      mainLogger.info('Sync', `Sync complete, local_sn=${localSn ?? 0}`)
      return false
    } catch (err) {
      mainLogger.error('Sync', 'fetchDifference failed', err)
      return false
    } finally {
      syncPromise = null
    }
  })()

  return syncPromise
}
