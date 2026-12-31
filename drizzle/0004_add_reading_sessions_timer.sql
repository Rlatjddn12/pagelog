CREATE TABLE reading_sessions (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  child_id integer NOT NULL,
  date text NOT NULL,
  started_at integer NOT NULL,
  ended_at integer,
  seconds integer DEFAULT 0 NOT NULL,
  created_at integer NOT NULL
);
