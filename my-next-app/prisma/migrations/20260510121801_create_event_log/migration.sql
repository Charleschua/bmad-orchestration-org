-- CreateTable
CREATE TABLE "event_log" (
    "ingest_seq" BIGSERIAL NOT NULL,
    "signal_id" UUID NOT NULL,
    "event_timestamp" TIMESTAMPTZ(6) NOT NULL,
    "thread_id" TEXT NOT NULL,
    "jira_id" TEXT,
    "event_type" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "rule_version" TEXT NOT NULL,
    "schema_version" TEXT NOT NULL,
    "merkle_hash" TEXT,
    "ingested_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_log_pkey" PRIMARY KEY ("ingest_seq")
);

-- CreateIndex
CREATE UNIQUE INDEX "event_log_signal_id_key" ON "event_log"("signal_id");

-- CreateIndex
CREATE INDEX "idx_event_log_thread_id" ON "event_log"("thread_id");

-- CreateIndex
CREATE INDEX "idx_event_log_event_timestamp" ON "event_log"("event_timestamp");
