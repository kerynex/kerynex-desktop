// @vitest-environment node

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { DatabaseSync } from 'node:sqlite'
import { openCommonDatabase, openUserDatabase } from '../database'
import { SyncStateRepository } from '../repositories/sync-state'
import { ConversationRepository } from '../repositories/conversation'
import { MessageRepository, LocalMessageRepository } from '../repositories/message'
import {
  MyProfileRepository,
  ContactRepository,
  PendingFriendRequestRepository,
  UserCacheRepository,
  BlockedUserRepository
} from '../repositories/user'
import {
  GroupRepository,
  GroupCacheRepository,
  GroupMemberCacheRepository
} from '../repositories/group'
import { AgentCacheRepository } from '../repositories/agent'
import { MediaFileRepository } from '../repositories/media-file'

let db: DatabaseSync
let commonDb: DatabaseSync

beforeEach(() => {
  db = openUserDatabase(':memory:')
  commonDb = openCommonDatabase(':memory:')
})

afterEach(() => {
  db.close()
  commonDb.close()
})

describe('openDatabase', () => {
  it('should create all tables', () => {
    const userTables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all() as { name: string }[]
    const userNames = userTables.map((t) => t.name)
    expect(userNames).toContain('sync_state')
    expect(userNames).toContain('conversations')
    expect(userNames).toContain('messages')
    expect(userNames).toContain('local_messages')
    expect(userNames).toContain('contacts')
    expect(userNames).toContain('pending_friend_requests')
    expect(userNames).toContain('users_cache')
    expect(userNames).toContain('groups')
    expect(userNames).toContain('groups_cache')
    expect(userNames).toContain('agents_cache')
    expect(userNames).toContain('blocked_users')
    expect(userNames).toContain('group_members_cache')
    expect(userNames).toContain('media_files')

    const commonTables = commonDb
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all() as { name: string }[]
    const commonNames = commonTables.map((t) => t.name)
    expect(commonNames).toContain('my_profile')
  })

  it('should create client_message_id column on messages', () => {
    const columns = db.prepare('PRAGMA table_info(messages)').all() as { name: string }[]
    expect(columns.map((c) => c.name)).toContain('client_message_id')
  })


})

describe('SyncStateRepository', () => {
  let repo: SyncStateRepository

  beforeEach(() => {
    repo = new SyncStateRepository(db)
  })

  it('should upsert and get', () => {
    repo.upsert({ key: 'conversations', local_sn: 10, local_sn_updated_at: 1000 })
    const result = repo.getByKey('conversations')
    expect(result).toEqual({ key: 'conversations', local_sn: 10, local_sn_updated_at: 1000 })
  })

  it('should update on conflict', () => {
    repo.upsert({ key: 'k1', local_sn: 1, local_sn_updated_at: 100 })
    repo.upsert({ key: 'k1', local_sn: 5, local_sn_updated_at: 200 })
    expect(repo.getByKey('k1')?.local_sn).toBe(5)
  })

  it('should delete', () => {
    repo.upsert({ key: 'k1', local_sn: 1, local_sn_updated_at: 100 })
    repo.deleteByKey('k1')
    expect(repo.getByKey('k1')).toBeUndefined()
  })

  it('should getAll', () => {
    repo.upsert({ key: 'a', local_sn: 1, local_sn_updated_at: 100 })
    repo.upsert({ key: 'b', local_sn: 2, local_sn_updated_at: 200 })
    expect(repo.getAll()).toHaveLength(2)
  })
})

describe('ConversationRepository', () => {
  let repo: ConversationRepository

  beforeEach(() => {
    repo = new ConversationRepository(db)
  })

  const conv = {
    conversation_id: '1001',
    conversation_type: 1,
    peer_id: 42,
    last_message_time: 5000,
    last_message_id: '99',
    last_read_message_id: '98',
    last_message_content: null,
    is_muted: 0,
    readonly: null,
    draft: null
  }

  it('should upsert and getById', () => {
    repo.upsert(conv)
    expect(repo.getById(1001)).toEqual(conv)
  })

  it('should update on conflict', () => {
    repo.upsert(conv)
    repo.upsert({ ...conv, last_message_id: '101' })
    expect(repo.getById(1001)?.last_message_id).toBe('101')
  })

  it('keeps a draft during sync and clears it without reverting newer messages', () => {
    repo.upsert(conv)
    repo.setDraft('1001', 'writing')
    repo.upsert({ ...conv, last_message_id: '102', last_message_content: 'new' })
    expect(repo.getById(1001)?.draft).toBe('writing')
    repo.setDraft('1001', null)
    expect(repo.getById(1001)).toMatchObject({ draft: null, last_message_id: '102', last_message_content: 'new' })
  })

  it('does not resurrect removed chats or change another draft', () => {
    repo.upsert(conv)
    repo.upsert({ ...conv, conversation_id: '1002', draft: 'other' })
    repo.delete('1001')
    repo.setDraft('1001', 'late')
    expect(repo.getById(1001)).toBeUndefined()
    expect(repo.getById(1002)?.draft).toBe('other')
  })

  it('should getAll ordered by last_message_time DESC', () => {
    repo.upsert({ ...conv, conversation_id: 1, last_message_time: 100 })
    repo.upsert({ ...conv, conversation_id: 2, last_message_time: 300 })
    repo.upsert({ ...conv, conversation_id: 3, last_message_time: 200 })
    const all = repo.getAll()
    expect(all.map((c) => c.conversation_id)).toEqual(['2', '3', '1'])
  })

  it('should delete', () => {
    repo.upsert(conv)
    repo.delete(1001)
    expect(repo.getById(1001)).toBeUndefined()
  })
})

describe('MessageRepository', () => {
  let repo: MessageRepository

  beforeEach(() => {
    repo = new MessageRepository(db)
  })

  const msg = {
    conversation_id: '1',
    message_id: '100',
    client_message_id: null,
    sender_id: 42,
    msg_type: 1,
    content: 'hello',
    body: Buffer.from('test'),
    reply_to_message_id: null,
    reply_context: null,
    edited: null,
    updated_at: null,
    created_at: 1000
  }

  it('searches local text only, treats wildcards literally and scopes by chat', () => {
    repo.upsert({ ...msg, content: '100%_OK' })
    repo.upsert({ ...msg, message_id: '101', content: '100xxOK' })
    repo.upsert({ ...msg, message_id: '102', msg_type: 11, content: '100%_OK' })
    repo.upsert({ ...msg, conversation_id: '2', content: '100%_OK' })
    const matches = repo.searchText('1', '%_ok')
    expect(matches.map(row => row.message_id)).toEqual(['100'])
    expect(matches[0]).not.toHaveProperty('body')
    expect(repo.searchText('1', ' ')).toEqual([])
    expect(repo.searchText('1', 'OK', -1)).toEqual([])
  })

  it('paginates equal timestamps with numeric message IDs and includes Markdown', () => {
    for (let id = 90; id < 114; id++) {
      repo.upsert({ ...msg, message_id: String(id), msg_type: 6, content: '你好' })
    }
    const first = repo.searchText('1', '你好')
    expect(first).toHaveLength(21)
    expect(first[0].message_id).toBe('113')
    expect(repo.searchText('1', '你好', 20).map(row => row.message_id)).toEqual(['93','92','91','90'])
  })

  it('should upsert and getById', () => {
    repo.upsert(msg)
    const result = repo.getById(1, 100)
    expect(result?.content).toBe('hello')
    expect(Buffer.from(result!.body).toString()).toBe('test')
  })

  it('should update on conflict', () => {
    repo.upsert(msg)
    repo.upsert({
      ...msg,
      client_message_id: '123',
      content: 'edited',
      edited: 1,
      updated_at: 2000
    })
    const result = repo.getById(1, 100)
    expect(result?.content).toBe('edited')
    expect(result?.edited).toBe(1)
    expect(result?.client_message_id).toBe('123')
  })

  it('should preserve client_message_id when conflict update has no client id', () => {
    repo.upsert({ ...msg, client_message_id: '123' })
    repo.upsert({ ...msg, content: 'edited without client id' })
    const result = repo.getById(1, 100)
    expect(result?.content).toBe('edited without client id')
    expect(result?.client_message_id).toBe('123')
  })

  it('does not let delayed history undo an edit or recall', () => {
    repo.upsert({ ...msg, content: 'edited', updated_at: 2000 })
    repo.upsert(msg)
    expect(repo.getById(1, 100)?.content).toBe('edited')
    repo.upsert({ ...msg, msg_type: 11, content: 'recalled' })
    repo.upsert({ ...msg, updated_at: 3000 })
    expect(repo.getById(1, 100)?.msg_type).toBe(11)
  })

  it('should getByConversation with limit', () => {
    for (let i = 0; i < 5; i++) {
      repo.upsert({ ...msg, message_id: i, created_at: 1000 + i })
    }
    expect(repo.getByConversation(1, 3)).toHaveLength(3)
  })

  it('should getByConversation with a message cursor even for identical timestamps', () => {
    for (let i = 0; i < 5; i++) {
      repo.upsert({ ...msg, message_id: i, created_at: 1000 })
    }
    const results = repo.getByConversation(1, 50, '3')
    expect(results).toHaveLength(3)
    expect(results.map((m) => String(m.message_id))).toEqual(['2', '1', '0'])
  })

  it('should delete single message', () => {
    repo.upsert(msg)
    repo.delete(1, 100)
    expect(repo.getById(1, 100)).toBeUndefined()
  })

  it('should deleteByConversation', () => {
    repo.upsert({ ...msg, message_id: 1 })
    repo.upsert({ ...msg, message_id: 2 })
    repo.deleteByConversation(1)
    expect(repo.getByConversation(1)).toHaveLength(0)
  })

  it('should deleteUpTo', () => {
    repo.upsert({ ...msg, message_id: 1 })
    repo.upsert({ ...msg, message_id: 2 })
    repo.upsert({ ...msg, message_id: 3 })
    repo.deleteUpTo(1, 2)
    const remaining = repo.getByConversation(1)
    expect(remaining).toHaveLength(1)
    expect(remaining[0].message_id).toBe('3')
  })

  it('should preserve large int64 client_message_id as text', () => {
    const largeClientMessageId = '1778123195503523676'
    repo.upsert({ ...msg, client_message_id: largeClientMessageId })
    const result = repo.getByConversation('1', 50)
    expect(result).toHaveLength(1)
    expect(result[0].client_message_id).toBe(largeClientMessageId)
  })
})

describe('LocalMessageRepository', () => {
  let repo: LocalMessageRepository

  beforeEach(() => {
    repo = new LocalMessageRepository(db)
  })

  const localMsg = {
    client_message_id: '1',
    conversation_id: '10',
    message_id: '0',
    msg_type: 1,
    content: 'pending',
    body: Buffer.from('data'),
    reply_to_message_id: null,
    send_state: 0,
    created_at: 1000
  }

  it('should insert and getByConversation', () => {
    repo.insert(localMsg)
    const results = repo.getByConversation(10)
    expect(results).toHaveLength(1)
    expect(results[0].content).toBe('pending')
  })

  it('should updateSendState', () => {
    repo.insert(localMsg)
    repo.updateSendState(1, 1)
    const results = repo.getByConversation(10)
    expect(results[0].send_state).toBe(1)
  })

  it('should delete', () => {
    repo.insert(localMsg)
    repo.delete(1)
    expect(repo.getByConversation(10)).toHaveLength(0)
  })

  it('should updateMessageId', () => {
    repo.insert(localMsg)
    repo.updateMessageId(1, 999)
    const results = repo.getByConversation(10)
    expect(results[0].message_id).toBe('999')
  })

  it('should markSent', () => {
    repo.insert(localMsg)
    repo.markSent(1, 999)
    const results = repo.getByConversation(10)
    expect(results[0].message_id).toBe('999')
    expect(results[0].send_state).toBe(2)
  })

  it('should findByConversationAndMessageId', () => {
    repo.insert(localMsg)
    repo.updateMessageId(1, 888)
    const found = repo.findByConversationAndMessageId(10, 888)
    expect(found).toBeDefined()
    expect(found!.client_message_id).toBe('1')
    expect(repo.findByConversationAndMessageId(10, 0)).toBeUndefined()
  })

  it('should findByConversationAndClientMessageId', () => {
    repo.insert(localMsg)
    const found = repo.findByConversationAndClientMessageId(10, 1)
    expect(found).toBeDefined()
    expect(found!.client_message_id).toBe('1')
    expect(repo.findByConversationAndClientMessageId(11, 1)).toBeUndefined()
  })
})

describe('MyProfileRepository', () => {
  let repo: MyProfileRepository

  beforeEach(() => {
    repo = new MyProfileRepository(commonDb)
  })

  const profile = {
    user_id: 1,
    username: 'testuser',
    phone: null,
    email: null,
    nickname: 'Test',
    avatar_url: null,
    signature: null,
    has_password: 1,
    can_change_username: 0,
    created_at: 1000
  }

  it('should upsert and get', () => {
    repo.upsert(profile)
    expect(repo.get()?.username).toBe('testuser')
  })

  it('should update on conflict', () => {
    repo.upsert(profile)
    repo.upsert({ ...profile, nickname: 'Updated' })
    expect(repo.get()?.nickname).toBe('Updated')
  })

  it('should delete', () => {
    repo.upsert(profile)
    repo.delete(1)
    expect(repo.get()).toBeUndefined()
  })
})

describe('ContactRepository', () => {
  let repo: ContactRepository

  beforeEach(() => {
    repo = new ContactRepository(db)
  })

  it('should upsert, getById, getAll, delete', () => {
    repo.upsert({ user_id: 1, alias: 'Alice' })
    repo.upsert({ user_id: 2, alias: null })
    expect(repo.getById(1)?.alias).toBe('Alice')
    expect(repo.getAll()).toHaveLength(2)
    repo.delete(1)
    expect(repo.getById(1)).toBeUndefined()
  })
})

describe('PendingFriendRequestRepository', () => {
  let repo: PendingFriendRequestRepository

  beforeEach(() => {
    repo = new PendingFriendRequestRepository(db)
  })

  it('should upsert, getAll, delete', () => {
    repo.upsert({
      request_id: 1,
      from_user_id: 42,
      to_user_id: 99,
      message: 'hi',
      status: 0,
      created_at: 1000
    })
    expect(repo.getAll()).toHaveLength(1)
    repo.delete(1)
    expect(repo.getAll()).toHaveLength(0)
  })
})

describe('UserCacheRepository', () => {
  let repo: UserCacheRepository

  beforeEach(() => {
    repo = new UserCacheRepository(db)
  })

  it('should upsert, getById, delete', () => {
    repo.upsert({
      user_id: 1,
      username: 'testuser',
      nickname: 'Nick',
      avatar_url: null,
      signature: null,
      account_type: 1,
      updated_at: 1000
    })
    expect(repo.getById(1)?.nickname).toBe('Nick')
    repo.delete(1)
    expect(repo.getById(1)).toBeUndefined()
  })
})

describe('BlockedUserRepository', () => {
  let repo: BlockedUserRepository

  beforeEach(() => {
    repo = new BlockedUserRepository(db)
  })

  it('should insert, getAll, delete', () => {
    repo.insert({ user_id: 99, blocked_at: 1000 })
    expect(repo.getAll()).toHaveLength(1)
    repo.delete(99)
    expect(repo.getAll()).toHaveLength(0)
  })

  it('should ignore duplicate insert', () => {
    repo.insert({ user_id: 99, blocked_at: 1000 })
    repo.insert({ user_id: 99, blocked_at: 2000 })
    expect(repo.getAll()).toHaveLength(1)
  })
})

describe('GroupRepository', () => {
  let repo: GroupRepository

  beforeEach(() => {
    repo = new GroupRepository(db)
  })

  it('should upsert, getById, getAll, delete', () => {
    repo.upsert({ group_id: 1 })
    expect(repo.getById(1)?.group_id).toBe(1)
    expect(repo.getAll()).toHaveLength(1)
    repo.delete(1)
    expect(repo.getById(1)).toBeUndefined()
  })
})

describe('GroupCacheRepository', () => {
  let repo: GroupCacheRepository

  beforeEach(() => {
    repo = new GroupCacheRepository(db)
  })

  it('should upsert, getById, delete', () => {
    repo.upsert({
      group_id: 1,
      name: 'Group1',
      avatar_url: null,
      description: null,
      owner_id: 42,
      status: 1,
      updated_at: 1000
    })
    expect(repo.getById(1)?.name).toBe('Group1')
    repo.delete(1)
    expect(repo.getById(1)).toBeUndefined()
  })
})

describe('GroupMemberCacheRepository', () => {
  let repo: GroupMemberCacheRepository

  beforeEach(() => {
    repo = new GroupMemberCacheRepository(db)
  })

  it('should upsert, getByGroup, delete, deleteByGroup', () => {
    repo.upsert({ group_id: 1, user_id: 10, role: 2, joined_at: 1000, cached_at: 2000 })
    repo.upsert({ group_id: 1, user_id: 20, role: 1, joined_at: 900, cached_at: 2000 })
    expect(repo.getByGroup(1)).toHaveLength(2)
    repo.delete(1, 10)
    expect(repo.getByGroup(1)).toHaveLength(1)
    repo.deleteByGroup(1)
    expect(repo.getByGroup(1)).toHaveLength(0)
  })
})

describe('AgentCacheRepository', () => {
  let repo: AgentCacheRepository

  beforeEach(() => {
    repo = new AgentCacheRepository(db)
  })

  it('should upsert, getById, delete', () => {
    repo.upsert({
      agent_id: 1,
      description: 'test agent',
      commands: '["cmd1"]',
      creator_id: 42,
      status: 1,
      created_at: 1000,
      updated_at: 2000,
      is_system_agent: 0,
      mini_app_enabled: 0
    })
    expect(repo.getById(1)?.description).toBe('test agent')
    repo.delete(1)
    expect(repo.getById(1)).toBeUndefined()
  })
})

describe('MediaFileRepository', () => {
  let repo: MediaFileRepository

  beforeEach(() => {
    repo = new MediaFileRepository(db)
  })

  const file = {
    file_id: 'f1',
    conversation_id: 1,
    message_id: 100,
    file_name: 'photo.jpg',
    file_size: 1024,
    mime_type: 'image/jpeg',
    url: 'https://example.com/photo.jpg',
    local_path: null,
    width: 800,
    height: 600,
    duration: null,
    thumbnail_url: null,
    thumbnail_path: null,
    created_at: 1000
  }

  it('should upsert and getByConversation', () => {
    repo.upsert(file)
    const results = repo.getByConversation(1)
    expect(results).toHaveLength(1)
    expect(results[0].file_name).toBe('photo.jpg')
  })

  it('should getByMessage', () => {
    repo.upsert(file)
    expect(repo.getByMessage(1, 100)).toHaveLength(1)
    expect(repo.getByMessage(1, 999)).toHaveLength(0)
  })

  it('should updateLocalPath', () => {
    repo.upsert(file)
    repo.updateLocalPath('f1', '/local/photo.jpg')
    const results = repo.getByConversation(1)
    expect(results[0].local_path).toBe('/local/photo.jpg')
  })

  it('preserves cached local paths when metadata upsert has no local path', () => {
    repo.upsert({ ...file, local_path: '/local/photo.jpg', thumbnail_path: '/local/thumb.jpg' })
    repo.upsert({ ...file, local_path: null, thumbnail_path: null })

    const results = repo.getByConversation(1)
    expect(results[0].local_path).toBe('/local/photo.jpg')
    expect(results[0].thumbnail_path).toBe('/local/thumb.jpg')
  })

  it('should delete', () => {
    repo.upsert(file)
    repo.delete('f1')
    expect(repo.getByConversation(1)).toHaveLength(0)
  })
})
