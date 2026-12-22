/** Cada item roda uma vez, em ordem. Nunca edite um item já publicado: acrescente outro no fim. */
export const migrations: string[] = [
  `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    avatar TEXT,
    created_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX sessions_user ON sessions(user_id);

  -- user_a é sempre o menor id, para existir uma linha só por par.
  CREATE TABLE friendships (
    user_a TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_b TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    requested_by TEXT NOT NULL,
    accepted INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_a, user_b),
    CHECK (user_a < user_b)
  ) STRICT;
  CREATE INDEX friendships_b ON friendships(user_b);

  CREATE TABLE blocks (
    blocker_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    blocked_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (blocker_id, blocked_id)
  ) STRICT;

  CREATE TABLE calls (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE call_members (
    call_id TEXT NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    nickname TEXT,
    last_used_at INTEGER NOT NULL,
    hidden INTEGER NOT NULL DEFAULT 0,
    removed INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (call_id, user_id)
  ) STRICT;
  CREATE INDEX call_members_user ON call_members(user_id, last_used_at);

  CREATE TABLE invites (
    id TEXT PRIMARY KEY,
    call_id TEXT NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
    from_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    to_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    UNIQUE (call_id, to_id)
  ) STRICT;
  CREATE INDEX invites_to ON invites(to_id);

  CREATE TABLE files (
    id TEXT PRIMARY KEY,
    call_id TEXT NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    size INTEGER NOT NULL,
    stored_name TEXT NOT NULL UNIQUE,
    mime TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('image', 'video', 'file')),
    done INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    call_id TEXT NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    client_id TEXT,
    text TEXT NOT NULL,
    file_id TEXT UNIQUE REFERENCES files(id) ON DELETE SET NULL,
    reply_to INTEGER REFERENCES messages(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0,
    UNIQUE (user_id, client_id)
  ) STRICT;
  CREATE INDEX messages_call ON messages(call_id, id);

  CREATE TABLE reactions (
    message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (message_id, user_id, emoji)
  ) STRICT;
  `,
  `
  ALTER TABLE users ADD COLUMN color TEXT NOT NULL DEFAULT '#fa5442';
  UPDATE users SET color = CASE abs(random()) % 6
    WHEN 0 THEN '#fa5442' WHEN 1 THEN '#e8c547' WHEN 2 THEN '#8fbf5a' WHEN 3 THEN '#5aa9d6' WHEN 4 THEN '#8a8ff0' ELSE '#ef7fa6' END;
  ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'online';
  ALTER TABLE users ADD COLUMN status_text TEXT NOT NULL DEFAULT '';
  ALTER TABLE users ADD COLUMN bio TEXT NOT NULL DEFAULT '';
  ALTER TABLE users ADD COLUMN banner TEXT;
  ALTER TABLE users ADD COLUMN settings TEXT NOT NULL DEFAULT '{}';
  ALTER TABLE users ADD COLUMN privacy_requests TEXT NOT NULL DEFAULT 'all';
  ALTER TABLE users ADD COLUMN privacy_dm TEXT NOT NULL DEFAULT 'servers';

  ALTER TABLE sessions ADD COLUMN id TEXT NOT NULL DEFAULT '';
  ALTER TABLE sessions ADD COLUMN label TEXT NOT NULL DEFAULT '';
  ALTER TABLE sessions ADD COLUMN last_seen INTEGER NOT NULL DEFAULT 0;
  UPDATE sessions SET id = lower(hex(randomblob(12)));

  CREATE TABLE servers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL,
    icon TEXT,
    banner TEXT,
    code TEXT NOT NULL UNIQUE,
    owner_id TEXT NOT NULL REFERENCES users(id),
    created_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE server_members (
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    joined_at INTEGER NOT NULL,
    banned INTEGER NOT NULL DEFAULT 0,
    notify TEXT NOT NULL DEFAULT 'all',
    PRIMARY KEY (server_id, user_id)
  ) STRICT;
  CREATE INDEX server_members_user ON server_members(user_id);

  CREATE TABLE roles (
    id TEXT PRIMARY KEY,
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    perms INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
  ) STRICT;

  CREATE TABLE member_roles (
    role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    server_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    PRIMARY KEY (role_id, user_id),
    FOREIGN KEY (server_id, user_id) REFERENCES server_members(server_id, user_id) ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX member_roles_user ON member_roles(server_id, user_id);

  CREATE TABLE server_invites (
    id TEXT PRIMARY KEY,
    server_id TEXT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    from_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    to_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    UNIQUE (server_id, to_id)
  ) STRICT;
  CREATE INDEX server_invites_to ON server_invites(to_id);

  -- Canais e conversas diretas são salas como as chamadas: mesmo chat, mesmos arquivos, mesma voz.
  ALTER TABLE calls ADD COLUMN kind TEXT NOT NULL DEFAULT 'call';
  ALTER TABLE calls ADD COLUMN server_id TEXT REFERENCES servers(id) ON DELETE CASCADE;
  ALTER TABLE calls ADD COLUMN name TEXT NOT NULL DEFAULT '';
  ALTER TABLE calls ADD COLUMN topic TEXT NOT NULL DEFAULT '';
  ALTER TABLE calls ADD COLUMN section TEXT NOT NULL DEFAULT '';
  ALTER TABLE calls ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX calls_server ON calls(server_id, position);

  ALTER TABLE messages ADD COLUMN edited_at INTEGER;
  ALTER TABLE messages ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;

  CREATE TABLE mentions (
    message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    PRIMARY KEY (message_id, user_id)
  ) STRICT;

  CREATE TABLE reads (
    call_id TEXT NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    last_id INTEGER NOT NULL,
    PRIMARY KEY (call_id, user_id)
  ) STRICT;
  -- O que já existia conta como lido.
  INSERT INTO reads (call_id, user_id, last_id)
    SELECT m.call_id, m.user_id, COALESCE((SELECT MAX(id) FROM messages WHERE call_id = m.call_id), 0) FROM call_members m;
  `,
];
