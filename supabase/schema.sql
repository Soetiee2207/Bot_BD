-- ============================================================================
-- Bot_BaoDuong — Supabase PostgreSQL Schema (translated from SQLite 001 -> 029)
-- Run once in Supabase SQL Editor (Dashboard -> SQL Editor -> New query).
-- Safe & idempotent: uses CREATE TABLE/INDEX IF NOT EXISTS and CREATE OR REPLACE VIEW.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS citext;

-- 1. Core Auth & Settings
CREATE TABLE IF NOT EXISTS admin_users (
  id            TEXT PRIMARY KEY,
  username      CITEXT NOT NULL UNIQUE CHECK (length(trim(username::text)) >= 3),
  password_hash TEXT NOT NULL CHECK (password_hash LIKE '$argon2id$%'),
  full_name     TEXT NOT NULL,
  last_login_at TEXT,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'SUPER_ADMIN'
                CHECK (role IN ('SUPER_ADMIN', 'DEPARTMENT_MANAGER')),
  department    TEXT,
  is_active     INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  CHECK (role <> 'DEPARTMENT_MANAGER' OR (department IS NOT NULL AND length(trim(department)) > 0))
);

CREATE TABLE IF NOT EXISTS app_settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id          TEXT PRIMARY KEY,
  actor_type  TEXT NOT NULL CHECK (actor_type IN ('ADMIN', 'SYSTEM', 'BOT')),
  admin_id    TEXT REFERENCES admin_users(id),
  action      TEXT NOT NULL,
  target_type TEXT,
  target_id   TEXT,
  details     TEXT,
  ip_address  TEXT,
  created_at  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id           TEXT PRIMARY KEY,
  admin_id     TEXT NOT NULL REFERENCES admin_users(id) ON DELETE CASCADE,
  csrf_token   TEXT NOT NULL,
  expires_at   TEXT NOT NULL,
  ip_address   TEXT,
  user_agent   TEXT,
  created_at   TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS schema_migrations (
  version    INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  checksum   TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

-- 2. Employees & Positions
CREATE TABLE IF NOT EXISTS employees (
  id                TEXT PRIMARY KEY,
  employee_code     CITEXT NOT NULL UNIQUE CHECK (length(trim(employee_code::text)) > 0),
  full_name         TEXT NOT NULL CHECK (length(trim(full_name)) > 0),
  phone             TEXT,
  zalo_user_id      TEXT UNIQUE,
  is_active         INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  department        TEXT,
  position          TEXT,
  can_register_zalo INTEGER NOT NULL DEFAULT 0 CHECK (can_register_zalo IN (0, 1)),
  team_name         TEXT,
  is_deleted        INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1))
);

CREATE TABLE IF NOT EXISTS department_positions (
  id         TEXT PRIMARY KEY,
  department TEXT NOT NULL CHECK (length(trim(department)) > 0),
  name       CITEXT NOT NULL CHECK (length(trim(name::text)) > 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (department, name)
);

-- 3. Zalo Bots, Groups, Templates, Links & Inbox
CREATE TABLE IF NOT EXISTS zalo_bots (
  id                     TEXT PRIMARY KEY,
  code                   CITEXT NOT NULL UNIQUE CHECK (length(trim(code::text)) BETWEEN 2 AND 50),
  name                   TEXT NOT NULL CHECK (length(trim(name)) > 0),
  department             TEXT NOT NULL CHECK (length(trim(department)) > 0),
  bot_name               TEXT,
  mode                   TEXT NOT NULL DEFAULT 'polling' CHECK (mode IN ('disabled', 'polling', 'webhook')),
  is_active              INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  is_default             INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  bot_token_enc          TEXT NOT NULL,
  webhook_secret_enc     TEXT,
  auto_register_groups   INTEGER NOT NULL DEFAULT 1 CHECK (auto_register_groups IN (0, 1)),
  restrict_to_department INTEGER NOT NULL DEFAULT 0 CHECK (restrict_to_department IN (0, 1)),
  sender_title           TEXT NOT NULL CHECK (length(trim(sender_title)) > 0),
  footer_text            TEXT NOT NULL,
  created_at             TEXT NOT NULL,
  updated_at             TEXT NOT NULL,
  bot_scope              TEXT NOT NULL DEFAULT 'BOTH' CHECK (bot_scope IN ('LEAVE', 'WORK_REPORT', 'BOTH'))
);

CREATE TABLE IF NOT EXISTS bot_message_templates (
  id           TEXT PRIMARY KEY,
  bot_id       TEXT NOT NULL REFERENCES zalo_bots(id) ON DELETE CASCADE,
  template_key TEXT NOT NULL CHECK (length(trim(template_key)) > 0),
  content      TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  UNIQUE (bot_id, template_key)
);

CREATE TABLE IF NOT EXISTS zalo_groups (
  id            TEXT PRIMARY KEY,
  zalo_group_id TEXT NOT NULL UNIQUE CHECK (length(trim(zalo_group_id)) > 0),
  name          TEXT NOT NULL,
  is_active     INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  bot_id        TEXT REFERENCES zalo_bots(id) ON DELETE SET NULL,
  group_type    TEXT NOT NULL DEFAULT 'LEAVE' CHECK (group_type IN ('LEAVE', 'WORK_REPORT', 'BOTH'))
);

CREATE TABLE IF NOT EXISTS employee_zalo_links (
  id           TEXT PRIMARY KEY,
  employee_id  TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  bot_id       TEXT REFERENCES zalo_bots(id) ON DELETE CASCADE,
  bot_key      TEXT NOT NULL,
  zalo_user_id TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  UNIQUE (employee_id, bot_key),
  UNIQUE (bot_key, zalo_user_id)
);

CREATE TABLE IF NOT EXISTS zalo_inbox_events (
  id                TEXT PRIMARY KEY,
  source            TEXT NOT NULL CHECK (source IN ('WEBHOOK', 'POLLING')),
  event_name        TEXT NOT NULL,
  source_message_id TEXT,
  zalo_chat_id      TEXT,
  zalo_user_id      TEXT,
  payload_json      TEXT NOT NULL,
  status            TEXT NOT NULL CHECK (status IN ('RECEIVED', 'PROCESSING', 'PROCESSED', 'FAILED', 'DEAD_LETTER')),
  attempts          INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts      INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts >= 1),
  next_retry_at     TEXT,
  last_error        TEXT,
  processed_at      TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  reply_sent        INTEGER NOT NULL DEFAULT 0 CHECK (reply_sent IN (0, 1)),
  bot_id            TEXT REFERENCES zalo_bots(id) ON DELETE SET NULL
);

-- 4. Leave Management & Overtime
CREATE TABLE IF NOT EXISTS leave_balances (
  id                  TEXT PRIMARY KEY,
  employee_id         TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  year                INTEGER NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  annual_limit_units  INTEGER NOT NULL CHECK (annual_limit_units >= 0),
  monthly_limit_units INTEGER NOT NULL CHECK (monthly_limit_units >= 0),
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  UNIQUE (employee_id, year)
);

CREATE TABLE IF NOT EXISTS leave_requests (
  id                TEXT PRIMARY KEY,
  employee_id       TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  zalo_group_id     TEXT REFERENCES zalo_groups(id) ON DELETE RESTRICT,
  zalo_bot_id       TEXT REFERENCES zalo_bots(id) ON DELETE SET NULL,
  source            TEXT NOT NULL CHECK (source IN ('ZALO', 'ADMIN', 'SYSTEM')),
  source_message_id TEXT,
  raw_message       TEXT,
  leave_type        TEXT NOT NULL CHECK (leave_type IN (
    'WEEKLY', 'ANNUAL', 'UNPAID', 'COMPENSATORY', 'HOLIDAY_COMP',
    'WEEKLY_COMP', 'INSURANCE', 'MATERNITY', 'BUSINESS_TRIP', 'HOLIDAY'
  )),
  session           TEXT NOT NULL CHECK (session IN ('MORNING', 'AFTERNOON', 'FULL_DAY')),
  start_date        TEXT NOT NULL,
  end_date          TEXT NOT NULL,
  day_count         INTEGER NOT NULL CHECK (day_count >= 1),
  duration_units    INTEGER NOT NULL CHECK (duration_units >= 1),
  week_key          TEXT,
  reason            TEXT,
  status            TEXT NOT NULL CHECK (status IN ('SUBMITTED', 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED')),
  decided_by        TEXT REFERENCES admin_users(id) ON DELETE RESTRICT,
  decided_at        TEXT,
  rejection_reason  TEXT,
  cancelled_by      TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  cancelled_at      TEXT,
  cancel_reason     TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  comp_hours        DOUBLE PRECISION CHECK (comp_hours IS NULL OR comp_hours > 0),
  is_deleted        INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
  exported_at       TEXT,
  exported_by       TEXT,
  CHECK (end_date >= start_date),
  CHECK (day_count = (end_date::date - start_date::date) + 1),
  CHECK (duration_units = day_count * (CASE session WHEN 'FULL_DAY' THEN 2 ELSE 1 END)),
  CHECK (leave_type <> 'WEEKLY' OR (start_date = end_date AND week_key IS NOT NULL)),
  CHECK (leave_type = 'WEEKLY' OR week_key IS NULL),
  CHECK (leave_type IN ('WEEKLY', 'HOLIDAY', 'HOLIDAY_COMP', 'WEEKLY_COMP')
         OR (reason IS NOT NULL AND length(trim(reason)) > 0)),
  CHECK (status NOT IN ('APPROVED', 'REJECTED') OR decided_at IS NOT NULL),
  CHECK (status <> 'REJECTED' OR (rejection_reason IS NOT NULL AND length(trim(rejection_reason)) > 0))
);

CREATE TABLE IF NOT EXISTS leave_transactions (
  id                  TEXT PRIMARY KEY,
  employee_id         TEXT NOT NULL,
  year                INTEGER NOT NULL,
  leave_request_id    TEXT REFERENCES leave_requests(id) ON DELETE RESTRICT,
  transaction_type    TEXT NOT NULL CHECK (transaction_type IN ('OPENING_BALANCE', 'CARRY_OVER', 'ADJUSTMENT', 'DEDUCT_ANNUAL')),
  amount_units        INTEGER NOT NULL CHECK (amount_units <> 0),
  balance_after_units INTEGER NOT NULL CHECK (balance_after_units >= 0),
  notes               TEXT,
  created_by          TEXT REFERENCES admin_users(id) ON DELETE RESTRICT,
  created_at          TEXT NOT NULL,
  FOREIGN KEY (employee_id, year) REFERENCES leave_balances(employee_id, year) ON DELETE RESTRICT,
  CHECK (transaction_type <> 'DEDUCT_ANNUAL' OR (amount_units < 0 AND leave_request_id IS NOT NULL)),
  CHECK (transaction_type NOT IN ('OPENING_BALANCE', 'CARRY_OVER') OR amount_units > 0)
);

CREATE TABLE IF NOT EXISTS overtime_records (
  id                      TEXT PRIMARY KEY,
  employee_id             TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  work_date               TEXT NOT NULL,
  hours                   DOUBLE PRECISION NOT NULL CHECK (hours > 0 AND hours <= 24),
  work_description        TEXT NOT NULL CHECK (length(trim(work_description)) > 0),
  recorded_by_employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
  source                  TEXT NOT NULL DEFAULT 'ZALO' CHECK (source IN ('ZALO', 'ADMIN')),
  source_message_id       TEXT,
  created_at              TEXT NOT NULL,
  is_deleted              INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
  start_time              TEXT,
  end_time                TEXT,
  status                  TEXT NOT NULL DEFAULT 'APPROVED' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
  decided_by              TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  decided_at              TEXT,
  rejection_reason        TEXT,
  zalo_group_id           TEXT REFERENCES zalo_groups(id) ON DELETE SET NULL,
  zalo_bot_id             TEXT REFERENCES zalo_bots(id) ON DELETE SET NULL,
  exported_at             TEXT,
  exported_by             TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  export_count            INTEGER NOT NULL DEFAULT 0,
  last_export_batch_id    TEXT
);

CREATE TABLE IF NOT EXISTS comp_hour_transactions (
  id                   TEXT PRIMARY KEY,
  employee_id          TEXT NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  delta_hours          DOUBLE PRECISION NOT NULL CHECK (delta_hours <> 0),
  reason               TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  ref_overtime_id      TEXT REFERENCES overtime_records(id) ON DELETE RESTRICT,
  ref_leave_request_id TEXT REFERENCES leave_requests(id) ON DELETE RESTRICT,
  created_by           TEXT REFERENCES admin_users(id) ON DELETE RESTRICT,
  created_at           TEXT NOT NULL
);

-- 5. Work Schedules & Timesheets
CREATE TABLE IF NOT EXISTS work_schedule_templates (
  id                 TEXT PRIMARY KEY,
  department         TEXT NOT NULL CHECK (length(trim(department)) > 0),
  name               TEXT NOT NULL CHECK (length(trim(name)) > 0),
  original_file_name TEXT NOT NULL,
  sheet_name         TEXT NOT NULL,
  file_path          TEXT NOT NULL,
  parsed_grid_json   TEXT NOT NULL,
  is_active          INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  uploaded_by        TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS work_schedule_weeks (
  id             TEXT PRIMARY KEY,
  template_id    TEXT NOT NULL REFERENCES work_schedule_templates(id) ON DELETE CASCADE,
  department     TEXT NOT NULL CHECK (length(trim(department)) > 0),
  week_key       TEXT NOT NULL CHECK (length(trim(week_key)) > 0),
  week_start     TEXT NOT NULL,
  week_end       TEXT NOT NULL,
  copy_file_path TEXT NOT NULL,
  last_synced_at TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  UNIQUE (department, week_key)
);

CREATE TABLE IF NOT EXISTS timesheet_templates (
  id                 TEXT PRIMARY KEY,
  department         TEXT NOT NULL CHECK (length(trim(department)) > 0),
  name               TEXT NOT NULL CHECK (length(trim(name)) > 0),
  original_file_name TEXT NOT NULL,
  sheet_name         TEXT NOT NULL,
  file_path          TEXT NOT NULL,
  parsed_layout_json TEXT NOT NULL,
  is_active          INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  uploaded_by        TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS timesheet_periods (
  id             TEXT PRIMARY KEY,
  template_id    TEXT NOT NULL REFERENCES timesheet_templates(id) ON DELETE CASCADE,
  department     TEXT NOT NULL CHECK (length(trim(department)) > 0),
  period_key     TEXT NOT NULL CHECK (length(trim(period_key)) = 7),
  year           INTEGER NOT NULL,
  month          INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  start_date     TEXT NOT NULL,
  end_date       TEXT NOT NULL,
  copy_file_path TEXT NOT NULL,
  last_synced_at TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  UNIQUE (department, period_key)
);

CREATE TABLE IF NOT EXISTS timesheet_cell_overrides (
  id             TEXT PRIMARY KEY,
  department     TEXT NOT NULL CHECK (length(trim(department)) > 0),
  employee_id    TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  work_date      TEXT NOT NULL,
  override_value TEXT NOT NULL CHECK (length(trim(override_value)) > 0),
  note           TEXT,
  updated_by     TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  source_code    TEXT,
  UNIQUE (department, employee_id, work_date)
);

-- 6. Daily & Weekly Work Reports + Weekly Maintenance Reports (T5 -> T4)
CREATE TABLE IF NOT EXISTS work_report_templates (
  id                 TEXT PRIMARY KEY,
  template_kind      TEXT NOT NULL CHECK (template_kind IN ('DAILY_REPORT', 'DAILY_PLAN')),
  name               TEXT NOT NULL CHECK (length(trim(name)) > 0),
  original_file_name TEXT NOT NULL,
  file_path          TEXT NOT NULL,
  is_active          INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  uploaded_by        TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_work_reports (
  id                 TEXT PRIMARY KEY,
  report_date        TEXT NOT NULL UNIQUE,
  report_template_id TEXT REFERENCES work_report_templates(id) ON DELETE SET NULL,
  report_copy_path   TEXT,
  plan_template_id   TEXT REFERENCES work_report_templates(id) ON DELETE SET NULL,
  plan_copy_path     TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_work_report_entries (
  id                       TEXT PRIMARY KEY,
  report_id                TEXT NOT NULL REFERENCES daily_work_reports(id) ON DELETE CASCADE,
  team_key                 TEXT NOT NULL CHECK (team_key IN ('TO_MAY', 'TO_CANH_QUAN', 'TO_BVTV', 'TO_PHUN_TUOI')),
  entry_type               TEXT NOT NULL CHECK (entry_type IN ('DONE', 'NEXT_PLAN')),
  sort_order               INTEGER NOT NULL DEFAULT 0,
  content                  TEXT NOT NULL CHECK (length(trim(content)) > 0),
  adjustment_note          TEXT,
  completion_pct           TEXT,
  submitted_by_employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
  source_message_id        TEXT,
  created_at               TEXT NOT NULL,
  updated_at               TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_work_plan_items (
  id                       TEXT PRIMARY KEY,
  report_id                TEXT NOT NULL REFERENCES daily_work_reports(id) ON DELETE CASCADE,
  plan_date                TEXT NOT NULL,
  team_key                 TEXT NOT NULL CHECK (team_key IN ('TO_MAY', 'TO_CANH_QUAN', 'TO_BVTV', 'TO_PHUN_TUOI')),
  employee_id              TEXT REFERENCES employees(id) ON DELETE SET NULL,
  employee_display_name    TEXT NOT NULL CHECK (length(trim(employee_display_name)) > 0),
  shift_time               TEXT,
  task_1                   TEXT,
  task_1_pct               TEXT,
  task_2                   TEXT,
  task_2_pct               TEXT,
  task_3                   TEXT,
  task_3_pct               TEXT,
  note                     TEXT,
  submitted_by_employee_id TEXT REFERENCES employees(id) ON DELETE SET NULL,
  source_message_id        TEXT,
  created_at               TEXT NOT NULL,
  updated_at               TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS work_report_deadline_alerts (
  id                    TEXT PRIMARY KEY,
  alert_date            TEXT NOT NULL,
  deadline_time         TEXT NOT NULL,
  incomplete_teams_json TEXT NOT NULL,
  sent_group_count      INTEGER NOT NULL DEFAULT 0,
  sent_at               TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS weekly_reports (
  id              TEXT PRIMARY KEY,
  week_key        TEXT NOT NULL UNIQUE,
  week_start      TEXT NOT NULL,
  week_end        TEXT NOT NULL,
  file_name       TEXT NOT NULL,
  storage_path    TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('GENERATING', 'COMPLETED', 'FAILED')),
  file_size_bytes INTEGER NOT NULL DEFAULT 0 CHECK (file_size_bytes >= 0),
  error_message   TEXT,
  generated_at    TEXT,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS weekly_maintenance_templates (
  id                  TEXT PRIMARY KEY,
  department          TEXT NOT NULL CHECK (length(trim(department)) > 0),
  name                TEXT NOT NULL CHECK (length(trim(name)) > 0),
  original_file_name  TEXT NOT NULL,
  sheet_name          TEXT NOT NULL,
  file_path           TEXT NOT NULL,
  parsed_catalog_json TEXT NOT NULL,
  is_active           INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  uploaded_by         TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS weekly_maintenance_reports (
  id                TEXT PRIMARY KEY,
  department        TEXT NOT NULL CHECK (length(trim(department)) > 0),
  week_number       INTEGER NOT NULL,
  start_date        TEXT NOT NULL,
  end_date          TEXT NOT NULL,
  state_json        TEXT NOT NULL,
  generated_by_mode TEXT NOT NULL DEFAULT 'MANUAL' CHECK (generated_by_mode IN ('MANUAL', 'RULE_BASED', 'AI_OPENROUTER')),
  generated_model   TEXT,
  generated_at      TEXT,
  copy_file_path    TEXT,
  updated_by        TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  UNIQUE (department, start_date)
);

-- ============================================================================
-- 6. Interactive Grids (Migration 029)
-- ============================================================================
CREATE TABLE IF NOT EXISTS work_schedule_cell_overrides (
  id             TEXT PRIMARY KEY,
  department     TEXT NOT NULL CHECK (length(trim(department)) > 0),
  employee_id    TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  work_date      TEXT NOT NULL,
  shift_code     TEXT NOT NULL,
  cell_note      TEXT,
  updated_by     TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  UNIQUE (department, employee_id, work_date)
);

CREATE TABLE IF NOT EXISTS work_schedule_week_locks (
  id          TEXT PRIMARY KEY,
  department  TEXT NOT NULL CHECK (length(trim(department)) > 0),
  week_key    TEXT NOT NULL CHECK (length(trim(week_key)) > 0),
  is_locked   INTEGER NOT NULL DEFAULT 1 CHECK (is_locked IN (0, 1)),
  reason      TEXT,
  updated_by  TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  UNIQUE (department, week_key)
);

CREATE TABLE IF NOT EXISTS timesheet_period_locks (
  id          TEXT PRIMARY KEY,
  department  TEXT NOT NULL CHECK (length(trim(department)) > 0),
  period_key  TEXT NOT NULL CHECK (length(trim(period_key)) = 7),
  is_locked   INTEGER NOT NULL DEFAULT 1 CHECK (is_locked IN (0, 1)),
  note        TEXT,
  updated_by  TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  UNIQUE (department, period_key)
);

CREATE TABLE IF NOT EXISTS leave_ledger_configs (
  id                      TEXT PRIMARY KEY,
  employee_id             TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  year                    INTEGER NOT NULL,
  contract_date           TEXT,
  annual_entitlement_days DOUBLE PRECISION NOT NULL DEFAULT 12.0,
  seniority_days_override DOUBLE PRECISION,
  carry_over_days         DOUBLE PRECISION NOT NULL DEFAULT 0.0,
  carry_over_expiry_date  TEXT,
  notes                   TEXT,
  updated_by              TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at              TEXT NOT NULL,
  updated_at              TEXT NOT NULL,
  UNIQUE (employee_id, year)
);

-- ============================================================================
-- Indexes
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_admin_users_role_dept ON admin_users(role, department);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action ON audit_logs(action, created_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_created ON audit_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_audit_logs_target ON audit_logs(target_type, target_id);
CREATE INDEX IF NOT EXISTS idx_bot_templates_bot_id ON bot_message_templates(bot_id);
CREATE INDEX IF NOT EXISTS idx_comp_hour_tx_emp ON comp_hour_transactions(employee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_daily_plan_items_date ON daily_work_plan_items(plan_date);
CREATE INDEX IF NOT EXISTS idx_daily_plan_items_report ON daily_work_plan_items(report_id, team_key, created_at);
CREATE INDEX IF NOT EXISTS idx_daily_report_entries_report ON daily_work_report_entries(report_id, team_key, entry_type, sort_order);
CREATE INDEX IF NOT EXISTS idx_department_positions_dept_sort ON department_positions(department, sort_order, name);
CREATE INDEX IF NOT EXISTS idx_employee_zalo_links_emp ON employee_zalo_links(employee_id);
CREATE INDEX IF NOT EXISTS idx_employee_zalo_links_user ON employee_zalo_links(zalo_user_id);
CREATE INDEX IF NOT EXISTS idx_employees_active ON employees(is_active);
CREATE INDEX IF NOT EXISTS idx_employees_can_register_zalo ON employees(can_register_zalo);
CREATE INDEX IF NOT EXISTS idx_employees_full_name ON employees(full_name);
CREATE INDEX IF NOT EXISTS idx_employees_not_deleted ON employees(is_deleted, employee_code);
CREATE INDEX IF NOT EXISTS idx_employees_phone ON employees(phone);
CREATE INDEX IF NOT EXISTS idx_employees_team_name ON employees(team_name);
CREATE INDEX IF NOT EXISTS idx_leave_balances_year ON leave_balances(year);
CREATE INDEX IF NOT EXISTS idx_leave_requests_dates ON leave_requests(start_date, end_date);
CREATE INDEX IF NOT EXISTS idx_leave_requests_emp_dates ON leave_requests(employee_id, start_date, end_date);
CREATE INDEX IF NOT EXISTS idx_leave_requests_export_status ON leave_requests(status, exported_at) WHERE is_deleted = 0;
CREATE INDEX IF NOT EXISTS idx_leave_requests_group ON leave_requests(zalo_group_id);
CREATE INDEX IF NOT EXISTS idx_leave_requests_not_deleted ON leave_requests(is_deleted, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leave_requests_status ON leave_requests(status, created_at);
CREATE INDEX IF NOT EXISTS idx_leave_requests_type_status ON leave_requests(leave_type, status);
CREATE INDEX IF NOT EXISTS idx_leave_requests_zalo_bot_id ON leave_requests(zalo_bot_id);
CREATE INDEX IF NOT EXISTS idx_leave_transactions_emp_year ON leave_transactions(employee_id, year, created_at);
CREATE INDEX IF NOT EXISTS idx_leave_transactions_request ON leave_transactions(leave_request_id);
CREATE INDEX IF NOT EXISTS idx_overtime_records_date ON overtime_records(work_date DESC);
CREATE INDEX IF NOT EXISTS idx_overtime_records_emp_date ON overtime_records(employee_id, work_date DESC);
CREATE INDEX IF NOT EXISTS idx_overtime_records_exported ON overtime_records(status, is_deleted, exported_at);
CREATE INDEX IF NOT EXISTS idx_overtime_records_not_deleted ON overtime_records(is_deleted, work_date DESC);
CREATE INDEX IF NOT EXISTS idx_overtime_records_status ON overtime_records(status, is_deleted, work_date DESC);
CREATE INDEX IF NOT EXISTS idx_sessions_admin ON sessions(admin_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_timesheet_overrides_dept_date ON timesheet_cell_overrides(department, work_date);
CREATE INDEX IF NOT EXISTS idx_timesheet_periods_dept_year ON timesheet_periods(department, year, month);
CREATE INDEX IF NOT EXISTS idx_timesheet_templates_dept_active ON timesheet_templates(department, is_active);
CREATE INDEX IF NOT EXISTS idx_weekly_reports_status_created ON weekly_reports(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_weekly_reports_week ON weekly_reports(week_key);
CREATE INDEX IF NOT EXISTS idx_wm_reports_dept_start ON weekly_maintenance_reports(department, start_date);
CREATE INDEX IF NOT EXISTS idx_wm_templates_dept_active ON weekly_maintenance_templates(department, is_active);
CREATE UNIQUE INDEX IF NOT EXISTS idx_work_report_deadline_alerts_unique ON work_report_deadline_alerts(alert_date, deadline_time);
CREATE INDEX IF NOT EXISTS idx_work_report_templates_kind_active ON work_report_templates(template_kind, is_active);
CREATE INDEX IF NOT EXISTS idx_work_schedule_templates_dept_active ON work_schedule_templates(department, is_active);
CREATE INDEX IF NOT EXISTS idx_work_schedule_weeks_dept_week ON work_schedule_weeks(department, week_key);
CREATE INDEX IF NOT EXISTS idx_ws_cell_overrides_dept_date ON work_schedule_cell_overrides(department, work_date);
CREATE INDEX IF NOT EXISTS idx_leave_ledger_configs_year ON leave_ledger_configs(year);
CREATE INDEX IF NOT EXISTS idx_zalo_bots_active_mode ON zalo_bots(is_active, mode);
CREATE INDEX IF NOT EXISTS idx_zalo_bots_department ON zalo_bots(department);
CREATE INDEX IF NOT EXISTS idx_zalo_groups_bot_id ON zalo_groups(bot_id);
CREATE INDEX IF NOT EXISTS idx_zalo_groups_type ON zalo_groups(group_type);
CREATE INDEX IF NOT EXISTS idx_zalo_inbox_bot_id ON zalo_inbox_events(bot_id);
CREATE INDEX IF NOT EXISTS idx_zalo_inbox_pending ON zalo_inbox_events(status, next_retry_at, created_at) WHERE status IN ('RECEIVED', 'FAILED', 'PROCESSING');
CREATE UNIQUE INDEX IF NOT EXISTS uq_leave_requests_source_message ON leave_requests(source, source_message_id) WHERE source_message_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_leave_transactions_deduct ON leave_transactions(leave_request_id, year) WHERE transaction_type = 'DEDUCT_ANNUAL';
CREATE UNIQUE INDEX IF NOT EXISTS uq_leave_transactions_opening ON leave_transactions(employee_id, year) WHERE transaction_type = 'OPENING_BALANCE';
CREATE UNIQUE INDEX IF NOT EXISTS uq_overtime_records_source_emp ON overtime_records(source, source_message_id, employee_id) WHERE source_message_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_zalo_bots_single_default ON zalo_bots(is_default) WHERE is_default = 1;
CREATE UNIQUE INDEX IF NOT EXISTS uq_zalo_inbox_bot_message_id ON zalo_inbox_events(COALESCE(bot_id, ''), source_message_id) WHERE source_message_id IS NOT NULL;

-- ============================================================================
-- Views
-- ============================================================================
CREATE OR REPLACE VIEW v_employee_comp_hours AS
SELECT
  e.id AS employee_id,
  COALESCE((SELECT SUM(t.delta_hours) FROM comp_hour_transactions t WHERE t.employee_id = e.id), 0)
    AS available_hours,
  COALESCE((SELECT SUM(r.comp_hours) FROM leave_requests r
            WHERE r.employee_id = e.id
              AND r.is_deleted = 0
              AND r.leave_type = 'COMPENSATORY'
              AND r.status IN ('SUBMITTED', 'PENDING')
              AND r.comp_hours IS NOT NULL), 0)
    AS pending_hours
FROM employees e
WHERE e.is_deleted = 0;

CREATE OR REPLACE VIEW v_leave_balance_summary AS
SELECT
  b.employee_id,
  b.year,
  b.annual_limit_units,
  b.monthly_limit_units,
  COALESCE((SELECT SUM(t.amount_units) FROM leave_transactions t
            WHERE t.employee_id = b.employee_id AND t.year = b.year
              AND t.transaction_type IN ('OPENING_BALANCE', 'CARRY_OVER', 'ADJUSTMENT')), 0)
    AS credited_units,
  COALESCE((SELECT SUM(t.amount_units) FROM leave_transactions t
            WHERE t.employee_id = b.employee_id AND t.year = b.year
              AND t.transaction_type = 'CARRY_OVER'), 0)
    AS carried_over_units,
  COALESCE((SELECT -SUM(t.amount_units) FROM leave_transactions t
            WHERE t.employee_id = b.employee_id AND t.year = b.year
              AND t.transaction_type = 'DEDUCT_ANNUAL'), 0)
    AS used_annual_units,
  COALESCE((SELECT SUM(t.amount_units) FROM leave_transactions t
            WHERE t.employee_id = b.employee_id AND t.year = b.year), 0)
    AS remaining_annual_units,
  COALESCE((SELECT SUM(r.duration_units) FROM leave_requests r
            WHERE r.employee_id = b.employee_id AND r.is_deleted = 0
              AND r.leave_type = 'WEEKLY' AND r.status = 'APPROVED'
              AND substring(r.start_date, 1, 4)::int = b.year), 0)
    AS used_weekly_sessions,
  COALESCE((SELECT SUM(
              ((LEAST(r.end_date::date, make_date(b.year, 12, 31))
                - GREATEST(r.start_date::date, make_date(b.year, 1, 1))) + 1)
              * (CASE r.session WHEN 'FULL_DAY' THEN 2 ELSE 1 END))
            FROM leave_requests r
            WHERE r.employee_id = b.employee_id AND r.is_deleted = 0
              AND r.leave_type = 'UNPAID' AND r.status = 'APPROVED'
              AND r.start_date <= to_char(make_date(b.year, 12, 31), 'YYYY-MM-DD')
              AND r.end_date   >= to_char(make_date(b.year, 1, 1), 'YYYY-MM-DD')), 0)
    AS used_unpaid_units,
  COALESCE((SELECT SUM(
              ((LEAST(r.end_date::date, make_date(b.year, 12, 31))
                - GREATEST(r.start_date::date, make_date(b.year, 1, 1))) + 1)
              * (CASE r.session WHEN 'FULL_DAY' THEN 2 ELSE 1 END))
            FROM leave_requests r
            WHERE r.employee_id = b.employee_id AND r.is_deleted = 0
              AND r.leave_type = 'COMPENSATORY' AND r.status = 'APPROVED'
              AND r.start_date <= to_char(make_date(b.year, 12, 31), 'YYYY-MM-DD')
              AND r.end_date   >= to_char(make_date(b.year, 1, 1), 'YYYY-MM-DD')), 0)
    AS used_compensatory_units
FROM leave_balances b;

-- =========================================================
-- Migration 030: Unified Shift Formula & Meal Config module
-- =========================================================
CREATE TABLE IF NOT EXISTS department_meal_configs (
  department           TEXT PRIMARY KEY CHECK (length(trim(department)) > 0),
  display_name         TEXT NOT NULL,
  extra_lunch_per_day  INTEGER NOT NULL DEFAULT 0,
  extra_dinner_per_day INTEGER NOT NULL DEFAULT 0,
  updated_by           TEXT,
  updated_at           TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS department_shift_rules (
  id                  TEXT PRIMARY KEY,
  department          TEXT NOT NULL CHECK (length(trim(department)) > 0),
  shift_code          TEXT NOT NULL CHECK (length(trim(shift_code)) > 0),
  category            TEXT NOT NULL CHECK (category IN (
    'WORK','WEEKLY_OFF','ANNUAL_LEAVE','COMP_OFF','HOLIDAY','UNPAID_LEAVE','SICK_LEAVE','BUSINESS_TRIP'
  )),
  counts_as_work      INTEGER NOT NULL DEFAULT 1 CHECK (counts_as_work IN (0, 1)),
  work_days_weight    DOUBLE PRECISION NOT NULL DEFAULT 1.0,
  counts_as_lunch     INTEGER NOT NULL DEFAULT 0 CHECK (counts_as_lunch IN (0, 1)),
  counts_as_dinner    INTEGER NOT NULL DEFAULT 0 CHECK (counts_as_dinner IN (0, 1)),
  timesheet_symbol    TEXT,
  leave_ledger_bucket TEXT,
  description         TEXT,
  sort_order          INTEGER NOT NULL DEFAULT 0,
  is_active           INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at          TEXT NOT NULL,
  updated_at          TEXT NOT NULL,
  UNIQUE(department, shift_code)
);

CREATE INDEX IF NOT EXISTS idx_shift_rules_dept_order
  ON department_shift_rules(department, sort_order, shift_code);

ALTER TABLE employees ADD COLUMN IF NOT EXISTS include_in_lunch INTEGER NOT NULL DEFAULT 1;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS include_in_dinner INTEGER NOT NULL DEFAULT 1;

ALTER TABLE work_schedule_cell_overrides ADD COLUMN IF NOT EXISTS has_lunch INTEGER;
ALTER TABLE work_schedule_cell_overrides ADD COLUMN IF NOT EXISTS has_dinner INTEGER;
ALTER TABLE work_schedule_cell_overrides ADD COLUMN IF NOT EXISTS is_manual_meal_override INTEGER NOT NULL DEFAULT 0;

-- =========================================================
-- Migration 031: Bidirectional HRM_System sync & unified locks
-- =========================================================
ALTER TABLE work_schedule_week_locks
  ADD COLUMN IF NOT EXISTS status TEXT CHECK (status IS NULL OR status IN ('LOCKED', 'UNLOCKED'));

UPDATE work_schedule_week_locks
SET status = CASE WHEN is_locked = 1 THEN 'LOCKED' ELSE 'UNLOCKED' END
WHERE status IS NULL;

CREATE TABLE IF NOT EXISTS overtime_period_locks (
  id          TEXT PRIMARY KEY,
  department  TEXT NOT NULL CHECK (length(trim(department)) > 0),
  year        INTEGER NOT NULL CHECK (year >= 2000 AND year <= 2100),
  month       INTEGER NOT NULL CHECK (month >= 1 AND month <= 12),
  is_locked   INTEGER NOT NULL DEFAULT 1 CHECK (is_locked IN (0, 1)),
  note        TEXT,
  updated_by  TEXT REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  UNIQUE(department, year, month)
);

CREATE INDEX IF NOT EXISTS idx_overtime_period_locks_dept_ym
  ON overtime_period_locks(department, year, month);

CREATE TABLE IF NOT EXISTS sync_outbox_events (
  id            TEXT PRIMARY KEY,
  event_id      TEXT NOT NULL UNIQUE,
  topic         TEXT NOT NULL CHECK (topic IN (
    'LOCKS', 'WORK_SCHEDULE', 'TIMESHEET', 'OVERTIME', 'LEAVE_REQUEST', 'LEAVE_CONFIG'
  )),
  payload_json  TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN (
    'PENDING', 'PROCESSING', 'SENT', 'FAILED', 'DEAD_LETTER'
  )),
  attempts      INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_retry_at TEXT,
  last_error    TEXT,
  created_at    TEXT NOT NULL,
  processed_at  TEXT
);

CREATE INDEX IF NOT EXISTS idx_sync_outbox_status_retry
  ON sync_outbox_events(status, next_retry_at);

CREATE TABLE IF NOT EXISTS sync_inbox_events (
  event_id    TEXT PRIMARY KEY,
  origin      TEXT NOT NULL CHECK (origin IN ('BOT_BAODUONG', 'HRM_SYSTEM')),
  topic       TEXT NOT NULL CHECK (topic IN (
    'LOCKS', 'WORK_SCHEDULE', 'TIMESHEET', 'OVERTIME', 'LEAVE_REQUEST', 'LEAVE_CONFIG'
  )),
  received_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_inbox_received_at
  ON sync_inbox_events(received_at DESC);

ALTER TABLE leave_requests ADD COLUMN IF NOT EXISTS external_sync_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_leave_requests_external_sync_id
  ON leave_requests(external_sync_id)
  WHERE external_sync_id IS NOT NULL;

ALTER TABLE overtime_records ADD COLUMN IF NOT EXISTS external_sync_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_overtime_records_external_sync_id
  ON overtime_records(external_sync_id)
  WHERE external_sync_id IS NOT NULL;
