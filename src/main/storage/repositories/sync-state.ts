import type { DatabaseSync } from 'node:sqlite'
import { sqlParams, sqlRow, sqlRows } from './sqlite-types'

export interface SyncState {
  key: string
  local_sn: number
  local_sn_updated_at: number
}

export class SyncStateRepository {
  constructor(private db: DatabaseSync) {}

  upsert(state: SyncState): void {
    this.db
      .prepare(
        `INSERT INTO sync_state (\`key\`, local_sn, local_sn_updated_at)
         VALUES (@key, @local_sn, @local_sn_updated_at)
         ON CONFLICT(\`key\`) DO UPDATE SET
           local_sn = @local_sn, local_sn_updated_at = @local_sn_updated_at`
      )
      .run(sqlParams(state))
  }

  getByKey(key: string): SyncState | undefined {
    return sqlRow<SyncState>(this.db.prepare('SELECT * FROM sync_state WHERE `key` = ?').get(key))
  }

  getAll(): SyncState[] {
    return sqlRows<SyncState>(this.db.prepare('SELECT * FROM sync_state').all())
  }

  deleteByKey(key: string): void {
    this.db.prepare('DELETE FROM sync_state WHERE `key` = ?').run(key)
  }
}
