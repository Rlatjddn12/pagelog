CREATE TABLE hyperlapses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  child_id INTEGER NOT NULL,
  date TEXT NOT NULL,
  seconds INTEGER NOT NULL DEFAULT 0,
  video_blob_key TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT 'video/webm',
  created_at INTEGER NOT NULL
);
