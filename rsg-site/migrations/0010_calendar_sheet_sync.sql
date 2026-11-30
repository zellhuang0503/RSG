-- 課程行事曆改由 Google 試算表維護：僅公告的日期（企業外訓、大馬場次等）與同步狀態。
CREATE TABLE IF NOT EXISTS calendar_notices (
  id TEXT PRIMARY KEY,
  data_json TEXT NOT NULL CHECK(json_valid(data_json))
);
CREATE TABLE IF NOT EXISTS calendar_sync_status (
  id INTEGER PRIMARY KEY CHECK(id = 1),
  last_attempt_at INTEGER NOT NULL,
  last_success_at INTEGER,
  ok INTEGER NOT NULL,
  message TEXT NOT NULL,
  errors_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(errors_json)),
  notice_count INTEGER,
  session_count INTEGER
);
