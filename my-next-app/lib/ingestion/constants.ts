/** Ingestion layer versioning — bump when normalization contract changes. */
export const INGEST_RULE_VERSION = 'weve-ingest-1';
export const INGEST_SCHEMA_VERSION = '1';

/** Stable thread handle for DLQ rows when no Slack/Jira thread applies. */
export const DLQ_THREAD_SLACK = 'dlq:ingestion:slack';
export const DLQ_THREAD_JIRA = 'dlq:ingestion:jira';
