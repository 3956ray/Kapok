CREATE TABLE jarvis_threads (
  id TEXT PRIMARY KEY NOT NULL,
  team_id TEXT NOT NULL REFERENCES teams(id),
  owner_id TEXT NOT NULL REFERENCES users(id),
  latest INTEGER NOT NULL DEFAULT 0,
  removed INTEGER NOT NULL DEFAULT 0 CHECK (removed IN (0,1))
);
--> statement-breakpoint
CREATE INDEX jarvis_threads_owner ON jarvis_threads(team_id,owner_id,removed,latest);
--> statement-breakpoint
CREATE TABLE jarvis_turns (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  thread_id TEXT NOT NULL REFERENCES jarvis_threads(id),
  turn_id TEXT NOT NULL,
  payload TEXT CHECK (payload IS NULL OR (json_valid(payload) AND length(payload)<=20000)),
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX jarvis_turn_once ON jarvis_turns(thread_id,turn_id);
--> statement-breakpoint
CREATE INDEX jarvis_turn_order ON jarvis_turns(thread_id,seq) WHERE payload IS NOT NULL;
