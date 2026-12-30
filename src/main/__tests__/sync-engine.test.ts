// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  upsertSyncState: vi.fn(),
  getDifference: vi.fn(),
  handleSnUpdate: vi.fn(),
  emitSyncApplied: vi.fn(),
  emitColdStartRequired: vi.fn()
}))

vi.mock('../ipc-handlers', () => ({
  hasUserDatabase: () => true,
  getRepos: () => ({
    syncState: {
      getByKey: () => ({ key: 'current', local_sn: 0, local_sn_updated_at: 0 }),
      upsert: mocks.upsertSyncState
    }
  })
}))

vi.mock('../rpc-client', () => ({
  runMainBackgroundRpcWithRetry: (_label: string, call: (options: unknown) => Promise<unknown>) =>
    call({}),
  mainSyncClient: {
    getDifference: mocks.getDifference
  }
}))

vi.mock('../update-handler', () => ({
  handleSnUpdate: mocks.handleSnUpdate,
  handleNonSnUpdate: vi.fn(),
  cacheUpdateRelatedData: vi.fn(() => ({})),
  mergeChangedSummary: (...items: Record<string, boolean>[]) =>
    items.reduce((acc, item) => ({ ...acc, ...item }), {})
}))

vi.mock('../realtime-events', () => ({
  emitSyncApplied: mocks.emitSyncApplied,
  emitColdStartRequired: mocks.emitColdStartRequired
}))

vi.mock('../file-logger', () => ({
  mainLogger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn()
  }
}))

import { fetchDifference, processSnUpdate, resetMainSyncState } from '../sync-engine'

describe('main sync-engine', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetMainSyncState()
    mocks.handleSnUpdate.mockResolvedValue({ messages: true })
  })

  it('fetches all GetDifference pages and advances local_sn after applying updates', async () => {
    mocks.getDifference
      .mockResolvedValueOnce({
        updates: [{ sn: 1 }, { sn: 2 }],
        sn: 2,
        hasMore: true,
        updateTooLong: false
      })
      .mockResolvedValueOnce({
        updates: [{ sn: 3 }],
        sn: 3,
        hasMore: false,
        updateTooLong: false
      })

    const coldStartRequired = await fetchDifference()

    expect(coldStartRequired).toBe(false)
    expect(mocks.getDifference).toHaveBeenNthCalledWith(1, { sn: 0 }, {})
    expect(mocks.getDifference).toHaveBeenNthCalledWith(2, { sn: 2 }, {})
    expect(mocks.handleSnUpdate).toHaveBeenCalledTimes(3)
    expect(mocks.upsertSyncState).toHaveBeenLastCalledWith({
      key: 'current',
      local_sn: 3,
      local_sn_updated_at: expect.any(Number)
    })
    expect(mocks.emitSyncApplied).toHaveBeenCalledWith({
      isPush: false,
      changed: { messages: true }
    })
  })

  it('emits cold-start signal when GetDifference reports updateTooLong', async () => {
    mocks.getDifference.mockResolvedValueOnce({
      updates: [],
      sn: 0,
      hasMore: false,
      updateTooLong: true
    })

    const coldStartRequired = await fetchDifference()

    expect(coldStartRequired).toBe(true)
    expect(mocks.emitColdStartRequired).toHaveBeenCalled()
    expect(mocks.handleSnUpdate).not.toHaveBeenCalled()
  })

  it('applies the next sequential push update and advances local_sn', async () => {
    const changed = await processSnUpdate({ sn: 1 } as never, true)

    expect(changed).toEqual({ messages: true })
    expect(mocks.handleSnUpdate).toHaveBeenCalledWith({ sn: 1 }, true)
    expect(mocks.upsertSyncState).toHaveBeenCalledWith({
      key: 'current',
      local_sn: 1,
      local_sn_updated_at: expect.any(Number)
    })
  })
})
