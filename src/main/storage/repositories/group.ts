import type { DatabaseSync } from 'node:sqlite'
import { sqlParams, sqlRow, sqlRows } from './sqlite-types'

export interface Group {
  group_id: number
}

export interface GroupCache {
  group_id: number
  name: string | null
  avatar_url: string | null
  description: string | null
  owner_id: number | null
  status: number | null
  updated_at: number
}

export interface GroupMemberCache {
  group_id: number
  user_id: number
  role: number
  joined_at: number
  cached_at: number
}

export class GroupRepository {
  constructor(private db: DatabaseSync) {}

  upsert(group: Group): void {
    this.db
      .prepare(
        `INSERT INTO groups (group_id)
         VALUES (@group_id)
         ON CONFLICT(group_id) DO NOTHING`
      )
      .run(sqlParams(group))
  }

  getById(groupId: number): Group | undefined {
    return sqlRow<Group>(this.db.prepare('SELECT * FROM groups WHERE group_id = ?').get(groupId))
  }

  getAll(): Group[] {
    return sqlRows<Group>(this.db.prepare('SELECT * FROM groups ORDER BY group_id DESC').all())
  }

  delete(groupId: number): void {
    this.db.prepare('DELETE FROM groups WHERE group_id = ?').run(groupId)
  }
}

export class GroupCacheRepository {
  constructor(private db: DatabaseSync) {}

  upsert(cache: GroupCache): void {
    this.db
      .prepare(
        `INSERT INTO groups_cache (group_id, name, avatar_url, description, owner_id, status, updated_at)
         VALUES (@group_id, @name, @avatar_url, @description, @owner_id, @status, @updated_at)
         ON CONFLICT(group_id) DO UPDATE SET
           name = @name, avatar_url = @avatar_url, description = @description,
           owner_id = @owner_id, status = @status, updated_at = @updated_at`
      )
      .run(sqlParams(cache))
  }

  getAll(): GroupCache[] {
    return sqlRows<GroupCache>(this.db.prepare('SELECT * FROM groups_cache').all())
  }

  getById(groupId: number): GroupCache | undefined {
    return sqlRow<GroupCache>(
      this.db.prepare('SELECT * FROM groups_cache WHERE group_id = ?').get(groupId)
    )
  }

  delete(groupId: number): void {
    this.db.prepare('DELETE FROM groups_cache WHERE group_id = ?').run(groupId)
  }
}

export class GroupMemberCacheRepository {
  constructor(private db: DatabaseSync) {}

  upsert(member: GroupMemberCache): void {
    this.db
      .prepare(
        `INSERT INTO group_members_cache (group_id, user_id, role, joined_at, cached_at)
         VALUES (@group_id, @user_id, @role, @joined_at, @cached_at)
         ON CONFLICT(group_id, user_id) DO UPDATE SET
           role = @role, joined_at = @joined_at, cached_at = @cached_at`
      )
      .run(sqlParams(member))
  }

  getByGroup(groupId: number): GroupMemberCache[] {
    return sqlRows<GroupMemberCache>(
      this.db
        .prepare('SELECT * FROM group_members_cache WHERE group_id = ? ORDER BY joined_at ASC')
        .all(groupId)
    )
  }

  delete(groupId: number, userId: number): void {
    this.db
      .prepare('DELETE FROM group_members_cache WHERE group_id = ? AND user_id = ?')
      .run(groupId, userId)
  }

  deleteByGroup(groupId: number): void {
    this.db.prepare('DELETE FROM group_members_cache WHERE group_id = ?').run(groupId)
  }
}
