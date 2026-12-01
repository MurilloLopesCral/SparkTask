CREATE INDEX IF NOT EXISTS "task_project_created_idx" ON "task" ("project_id", "created_at");
CREATE INDEX IF NOT EXISTS "task_status_created_idx" ON "task" ("status", "created_at");
CREATE INDEX IF NOT EXISTS "file_task_id_idx" ON "file" ("task_id");
