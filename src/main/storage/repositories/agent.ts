import type { DatabaseSync } from 'node:sqlite'
import { sqlParams, sqlRow, sqlRows } from './sqlite-types'

export interface AgentCache {
  agent_id: number
  description: string | null
  commands: string | null
  creator_id: number | null
  status: number | null
  created_at: number | null
  updated_at: number
  is_system_agent: number
  mini_app_enabled: number
}

export class AgentCacheRepository {
  constructor(private db: DatabaseSync) {}

  upsert(agent: AgentCache): void {
    this.db
      .prepare(
        `INSERT INTO agents_cache (agent_id, description, commands, creator_id, status, created_at, updated_at, is_system_agent, mini_app_enabled)
         VALUES (@agent_id, @description, @commands, @creator_id, @status, @created_at, @updated_at, @is_system_agent, @mini_app_enabled)
         ON CONFLICT(agent_id) DO UPDATE SET
           description = @description, commands = @commands, creator_id = @creator_id,
           status = @status, updated_at = @updated_at, is_system_agent = @is_system_agent,
           mini_app_enabled = @mini_app_enabled`
      )
      .run(sqlParams(agent))
  }

  getById(agentId: number): AgentCache | undefined {
    return sqlRow<AgentCache>(this.db.prepare('SELECT * FROM agents_cache WHERE agent_id = ?').get(agentId))
  }

  delete(agentId: number): void {
    this.db.prepare('DELETE FROM agents_cache WHERE agent_id = ?').run(agentId)
  }

  getAll(): AgentCache[] {
    return sqlRows<AgentCache>(this.db.prepare('SELECT * FROM agents_cache').all())
  }

  /** Partial update: only patch status and updated_at, preserve all other fields */
  updateStatus(agentId: number, status: number, updatedAt: number): void {
    this.db
      .prepare(
        `INSERT INTO agents_cache (agent_id, status, updated_at, is_system_agent, mini_app_enabled)
         VALUES (@agent_id, @status, @updated_at, 0, 0)
         ON CONFLICT(agent_id) DO UPDATE SET status = @status, updated_at = @updated_at`
      )
      .run({ agent_id: agentId, status, updated_at: updatedAt })
  }
}
