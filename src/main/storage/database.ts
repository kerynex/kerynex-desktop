import { DatabaseSync } from 'node:sqlite'

const COMMON_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS my_profile (
    user_id              INTEGER PRIMARY KEY,
    username             TEXT,
    phone                TEXT,
    email                TEXT,
    nickname             TEXT,
    avatar_url           TEXT,
    signature            TEXT,
    has_password         INTEGER NOT NULL DEFAULT 0,
    can_change_username  INTEGER NOT NULL DEFAULT 1,
    created_at           INTEGER NOT NULL
);
`

const USER_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS reaction_snapshots (
    conversation_id TEXT NOT NULL,
    message_id TEXT NOT NULL,
    own_revision TEXT NOT NULL,
    payload TEXT NOT NULL,
    PRIMARY KEY(conversation_id, message_id)
);
CREATE TABLE IF NOT EXISTS sync_state (
    \`key\`   TEXT PRIMARY KEY,
    local_sn  INTEGER NOT NULL DEFAULT 0,
    local_sn_updated_at INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS conversations (
    conversation_id      TEXT PRIMARY KEY,
    conversation_type    INTEGER NOT NULL,
    peer_id              INTEGER,
    last_message_time    INTEGER,
    last_message_id      TEXT,
    last_read_message_id TEXT,
    last_message_content TEXT,
    is_muted             INTEGER NOT NULL DEFAULT 0,
    readonly             INTEGER,
    draft                TEXT
);

CREATE TABLE IF NOT EXISTS messages (
    conversation_id    TEXT    NOT NULL,
    message_id         TEXT    NOT NULL,
    client_message_id  TEXT,
    sender_id          INTEGER NOT NULL,
    msg_type           INTEGER NOT NULL,
    content            TEXT,
    body               BLOB    NOT NULL,
    reply_to_message_id TEXT,
    thread_root_id      TEXT,
    reply_context       TEXT,
    edited             INTEGER,
    updated_at         INTEGER,
    created_at         INTEGER NOT NULL,
    PRIMARY KEY (conversation_id, message_id)
);

CREATE INDEX IF NOT EXISTS idx_messages_cursor ON messages (conversation_id, CAST(message_id AS INTEGER) DESC);
CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages (conversation_id, created_at DESC);

CREATE TABLE IF NOT EXISTS local_messages (
    client_message_id  TEXT PRIMARY KEY,
    conversation_id    TEXT    NOT NULL,
    message_id         TEXT    NOT NULL DEFAULT '0',
    msg_type           INTEGER NOT NULL,
    content            TEXT,
    body               BLOB    NOT NULL,
    reply_to_message_id TEXT,
    send_state         INTEGER NOT NULL DEFAULT 0,
    created_at         INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS contacts (
    user_id      INTEGER PRIMARY KEY,
    alias        TEXT
);

CREATE TABLE IF NOT EXISTS pending_friend_requests (
    request_id     INTEGER PRIMARY KEY,
    from_user_id   INTEGER NOT NULL,
    to_user_id     INTEGER NOT NULL DEFAULT 0,
    message        TEXT,
    status         INTEGER,
    created_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS users_cache (
    user_id      INTEGER PRIMARY KEY,
    username     TEXT,
    nickname     TEXT,
    avatar_url   TEXT,
    signature    TEXT,
    account_type INTEGER,
    updated_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS groups (
    group_id        INTEGER PRIMARY KEY
);

CREATE TABLE IF NOT EXISTS groups_cache (
    group_id     INTEGER PRIMARY KEY,
    name         TEXT,
    avatar_url   TEXT,
    description  TEXT,
    owner_id     INTEGER,
    status       INTEGER,
    updated_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS agents_cache (
    agent_id INTEGER PRIMARY KEY,
    description      TEXT,
    commands         TEXT,
    creator_id       INTEGER,
    status           INTEGER,
    created_at       INTEGER,
    updated_at       INTEGER NOT NULL,
    is_system_agent  INTEGER NOT NULL DEFAULT 0,
    mini_app_enabled INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS blocked_users (
    user_id    INTEGER PRIMARY KEY,
    blocked_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS group_members_cache (
    group_id  INTEGER NOT NULL,
    user_id   INTEGER NOT NULL,
    role      INTEGER NOT NULL,
    joined_at INTEGER NOT NULL,
    cached_at INTEGER NOT NULL,
    PRIMARY KEY (group_id, user_id)
);

CREATE TABLE IF NOT EXISTS media_files (
    file_id          TEXT    PRIMARY KEY,
    conversation_id  TEXT    NOT NULL,
    message_id       TEXT    NOT NULL,
    file_name        TEXT,
    file_size        INTEGER,
    mime_type        TEXT,
    url              TEXT,
    local_path       TEXT,
    width            INTEGER,
    height           INTEGER,
    duration         INTEGER,
    thumbnail_url    TEXT,
    thumbnail_path   TEXT,
    created_at       INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_media_files_conversation ON media_files (conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_media_files_message ON media_files (conversation_id, message_id);
`

export function openCommonDatabase(dbPath: string): DatabaseSync {
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA foreign_keys = ON')
  db.exec(COMMON_SCHEMA_SQL)
  return db
}

export function openUserDatabase(dbPath: string): DatabaseSync {
  const db = new DatabaseSync(dbPath)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA foreign_keys = ON')
  db.exec(USER_SCHEMA_SQL)
  if (!db.prepare('PRAGMA table_info(messages)').all().some(column => column.name === 'thread_root_id')) {
    db.exec('ALTER TABLE messages ADD COLUMN thread_root_id TEXT')
  }
  return db
}
