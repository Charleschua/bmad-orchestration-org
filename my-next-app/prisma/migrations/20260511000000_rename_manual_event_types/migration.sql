-- Rename PRD §10 operator event_type values from snake/mixed-case to PascalCase
-- for consistency with all other EventType discriminators in the codebase.
--
-- These rows are only written by the operator API (Story 4.1) and no prior
-- production rows exist at the time of this migration.

UPDATE event_log SET event_type = 'ManualVerifyEvent'    WHERE event_type = 'Manual_Verify_Event';
UPDATE event_log SET event_type = 'ManualDismissEvent'   WHERE event_type = 'Manual_Dismiss_Event';
UPDATE event_log SET event_type = 'ManualReconcileEvent' WHERE event_type = 'Manual_Reconcile_Event';
