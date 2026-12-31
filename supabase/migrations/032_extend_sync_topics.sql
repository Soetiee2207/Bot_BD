-- Migration 032: Extend sync topic checks for SHIFT_RULES & EMPLOYEES
-- and add REGIME ('Nghỉ chế độ' / NCD) to leave_requests.leave_type

ALTER TABLE sync_outbox_events DROP CONSTRAINT IF EXISTS sync_outbox_events_topic_check;
ALTER TABLE sync_outbox_events
  ADD CONSTRAINT sync_outbox_events_topic_check CHECK (length(trim(topic)) > 0);

ALTER TABLE sync_inbox_events DROP CONSTRAINT IF EXISTS sync_inbox_events_topic_check;
ALTER TABLE sync_inbox_events
  ADD CONSTRAINT sync_inbox_events_topic_check CHECK (length(trim(topic)) > 0);

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN (
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'leave_requests'::regclass
      AND contype = 'c'
      AND (pg_get_constraintdef(oid) LIKE '%leave_type%')
  ) LOOP
    EXECUTE 'ALTER TABLE leave_requests DROP CONSTRAINT IF EXISTS ' || quote_ident(r.conname);
  END LOOP;
END $$;

ALTER TABLE leave_requests
  ADD CONSTRAINT leave_requests_leave_type_check CHECK (leave_type IN (
    'WEEKLY', 'ANNUAL', 'UNPAID', 'COMPENSATORY', 'HOLIDAY_COMP',
    'WEEKLY_COMP', 'INSURANCE', 'MATERNITY', 'BUSINESS_TRIP', 'HOLIDAY', 'REGIME'
  ));

ALTER TABLE leave_requests
  ADD CONSTRAINT leave_requests_weekly_shape_check CHECK (
    leave_type <> 'WEEKLY' OR (start_date = end_date AND week_key IS NOT NULL)
  );

ALTER TABLE leave_requests
  ADD CONSTRAINT leave_requests_non_weekly_key_check CHECK (
    leave_type = 'WEEKLY' OR week_key IS NULL
  );

ALTER TABLE leave_requests
  ADD CONSTRAINT leave_requests_reason_check CHECK (
    leave_type IN ('WEEKLY', 'HOLIDAY', 'HOLIDAY_COMP', 'WEEKLY_COMP', 'REGIME')
    OR (reason IS NOT NULL AND length(trim(reason)) > 0)
  );
