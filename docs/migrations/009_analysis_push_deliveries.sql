CREATE TABLE IF NOT EXISTS analysis_push_deliveries (
    job_id TEXT NOT NULL REFERENCES place_analysis_jobs(id) ON DELETE CASCADE,
    receipt_id TEXT NOT NULL,
    push_token TEXT NOT NULL,
    next_attempt INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (job_id, receipt_id)
);
CREATE INDEX IF NOT EXISTS idx_analysis_push_due ON analysis_push_deliveries(next_attempt);
