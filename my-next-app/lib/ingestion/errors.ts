export const INGEST_ERROR_CODES = [
  'INGEST_INVALID_JSON',
  'INGEST_SLACK_SHAPE',
  'INGEST_SLACK_EVENT',
  'INGEST_JIRA_SHAPE',
  'INGEST_JIRA_ISSUE',
  'INGEST_JIRA_TIMESTAMP',
  'ANCHOR_LINK_SHAPE',
  'ANCHOR_TARGET_NOT_SLACK',
  'ANCHOR_ALREADY_LINKED',
  'ANCHOR_LINK_TIMESTAMP',
] as const;

export type IngestErrorCode = (typeof INGEST_ERROR_CODES)[number];

export class IngestionValidationError extends Error {
  readonly code: IngestErrorCode;

  constructor(code: IngestErrorCode, message: string) {
    super(message);
    this.name = 'IngestionValidationError';
    this.code = code;
    // Required for correct instanceof checks when transpiling to ES5.
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
