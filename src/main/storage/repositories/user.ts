import type { DatabaseSync } from 'node:sqlite'
import { sqlParams, sqlRow, sqlRows } from './sqlite-types'

export interface MyProfile {
  user_id: number
  username: string | null
  phone: string | null
  email: string | null
  nickname: string | null
  avatar_url: string | null
  signature: string | null
  has_password: number
  can_change_username: number
  created_at: number
}

export interface Contact {
  user_id: number
  alias: string | null
}

export interface PendingFriendRequest {
  request_id: number
  from_user_id: number
  to_user_id: number
  message: string | null
  status: number | null
  created_at: number
}

export interface UserCache {
  user_id: number
  username: string | null
  nickname: string | null
  avatar_url: string | null
  signature: string | null
  account_type: number | null
  updated_at: number
}

export interface BlockedUser {
  user_id: number
  blocked_at: number
}

export class MyProfileRepository {
  constructor(private db: DatabaseSync) {}

  upsert(profile: MyProfile): void {
    this.db.exec('BEGIN')
    try {
      this.db.prepare('DELETE FROM my_profile WHERE user_id != ?').run(profile.user_id)
      this.db
        .prepare(
          `INSERT INTO my_profile (user_id, username, phone, email, nickname, avatar_url, signature, has_password, can_change_username, created_at)
           VALUES (@user_id, @username, @phone, @email, @nickname, @avatar_url, @signature, @has_password, @can_change_username, @created_at)
           ON CONFLICT(user_id) DO UPDATE SET
             username = @username, phone = @phone, email = @email, nickname = @nickname,
             avatar_url = @avatar_url, signature = @signature, has_password = @has_password,
             can_change_username = @can_change_username`
        )
        .run(sqlParams(profile))
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
  }

  get(): MyProfile | undefined {
    return sqlRow<MyProfile>(this.db.prepare('SELECT * FROM my_profile LIMIT 1').get())
  }

  delete(userId: number): void {
    this.db.prepare('DELETE FROM my_profile WHERE user_id = ?').run(userId)
  }
}

export class ContactRepository {
  constructor(private db: DatabaseSync) {}

  upsert(contact: Contact): void {
    this.db
      .prepare(
        `INSERT INTO contacts (user_id, alias)
         VALUES (@user_id, @alias)
         ON CONFLICT(user_id) DO UPDATE SET alias = @alias`
      )
      .run(sqlParams(contact))
  }

  getById(userId: number): Contact | undefined {
    return sqlRow<Contact>(this.db.prepare('SELECT * FROM contacts WHERE user_id = ?').get(userId))
  }

  getAll(): Contact[] {
    return sqlRows<Contact>(this.db.prepare('SELECT * FROM contacts ORDER BY user_id').all())
  }

  delete(userId: number): void {
    this.db.prepare('DELETE FROM contacts WHERE user_id = ?').run(userId)
  }
}

export class PendingFriendRequestRepository {
  constructor(private db: DatabaseSync) {}

  upsert(req: PendingFriendRequest): void {
    this.db
      .prepare(
        `INSERT INTO pending_friend_requests (request_id, from_user_id, to_user_id, message, status, created_at)
         VALUES (@request_id, @from_user_id, @to_user_id, @message, @status, @created_at)
         ON CONFLICT(request_id) DO UPDATE SET
           message = @message, status = @status`
      )
      .run(sqlParams(req))
  }

  getAll(): PendingFriendRequest[] {
    return sqlRows<PendingFriendRequest>(
      this.db.prepare('SELECT * FROM pending_friend_requests ORDER BY created_at DESC').all()
    )
  }

  delete(requestId: number): void {
    this.db.prepare('DELETE FROM pending_friend_requests WHERE request_id = ?').run(requestId)
  }
}

export class UserCacheRepository {
  constructor(private db: DatabaseSync) {}

  upsert(user: UserCache): void {
    this.db
      .prepare(
        `INSERT INTO users_cache (user_id, username, nickname, avatar_url, signature, account_type, updated_at)
         VALUES (@user_id, @username, @nickname, @avatar_url, @signature, @account_type, @updated_at)
         ON CONFLICT(user_id) DO UPDATE SET
           username = @username, nickname = @nickname, avatar_url = @avatar_url, signature = @signature,
           account_type = @account_type, updated_at = @updated_at`
      )
      .run(sqlParams(user))
  }

  getAll(): UserCache[] {
    return sqlRows<UserCache>(this.db.prepare('SELECT * FROM users_cache').all())
  }

  getById(userId: number): UserCache | undefined {
    return sqlRow<UserCache>(this.db.prepare('SELECT * FROM users_cache WHERE user_id = ?').get(userId))
  }

  delete(userId: number): void {
    this.db.prepare('DELETE FROM users_cache WHERE user_id = ?').run(userId)
  }
}

export class BlockedUserRepository {
  constructor(private db: DatabaseSync) {}

  insert(blocked: BlockedUser): void {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO blocked_users (user_id, blocked_at) VALUES (@user_id, @blocked_at)`
      )
      .run(sqlParams(blocked))
  }

  getAll(): BlockedUser[] {
    return sqlRows<BlockedUser>(this.db.prepare('SELECT * FROM blocked_users ORDER BY user_id').all())
  }

  delete(userId: number): void {
    this.db.prepare('DELETE FROM blocked_users WHERE user_id = ?').run(userId)
  }
}
