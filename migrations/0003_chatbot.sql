CREATE TABLE IF NOT EXISTS chat_sessions (
  id TEXT PRIMARY KEY,
  profile_id TEXT NOT NULL,
  status TEXT NOT NULL,
  subject_kind TEXT NOT NULL,
  subject_id TEXT,
  revision INTEGER NOT NULL,
  session_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_sessions_profile_updated
  ON chat_sessions(profile_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_chat_sessions_subject_updated
  ON chat_sessions(subject_kind, subject_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS chat_events (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  sequence INTEGER NOT NULL,
  type TEXT NOT NULL,
  event_json TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  UNIQUE(session_id, sequence)
);
CREATE INDEX IF NOT EXISTS idx_chat_events_session_sequence
  ON chat_events(session_id, sequence ASC);

CREATE TABLE IF NOT EXISTS chat_event_sequences (
  session_id TEXT PRIMARY KEY,
  last_sequence INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_artifacts (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  checksum TEXT NOT NULL,
  status TEXT NOT NULL,
  artifact_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(session_id, ordinal),
  UNIQUE(session_id, checksum)
);
CREATE INDEX IF NOT EXISTS idx_chat_artifacts_session_ordinal
  ON chat_artifacts(session_id, ordinal ASC);

CREATE TABLE IF NOT EXISTS chat_turns (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  client_turn_id TEXT NOT NULL,
  status TEXT NOT NULL,
  turn_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(session_id, client_turn_id)
);

CREATE TABLE IF NOT EXISTS chat_context_checkpoints (
  session_id TEXT PRIMARY KEY,
  through_sequence INTEGER NOT NULL,
  checkpoint_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
