-- ============================================================
-- PAYROLLHQ - Supabase Schema Migration
-- Paste this into Supabase SQL Editor and run
-- ============================================================

-- Enable UUID extension
create extension if not exists "uuid-ossp";

-- ----------------------------------------
-- 1. EMPLOYEES
-- ----------------------------------------
create table if not exists employees (
  id          text primary key,          -- e.g. "114943"
  client_id   uuid not null default uuid_nil(),
  name        text not null,
  designation text not null default '',
  department  text not null default '',
  doj         text not null default '',
  contact     text not null default '',
  salary_type text not null default 'Fixed',   -- "Hourly" | "Fixed"
  basic       numeric not null default 0,
  hourly_rate numeric not null default 0,
  ot_rate     numeric not null default 0,
  attendance_bonus numeric not null default 0,
  monthly_bonuses jsonb not null default '{}'::jsonb,  -- per-month override: { "YYYY-MM": amount }
  pf          boolean not null default false,
  esi         boolean not null default false,
  pt_state    text not null default 'None',
  bank_name   text not null default '',
  bank_account text not null default '',
  bank_ifsc   text not null default '',
  bank_method text not null default 'Bank Transfer',
  avatar      text not null default '',
  created_at  timestamptz not null default now()
);

create index if not exists idx_employees_client on employees(client_id);

-- ----------------------------------------
-- 2. ATTENDANCE
-- ----------------------------------------
create table if not exists attendance (
  id         bigint generated always as identity primary key,
  client_id  uuid not null default uuid_nil(),
  emp_code   text not null references employees(id) on delete cascade,
  date       date not null,
  punches    jsonb not null default '[]'::jsonb,
  in_time    text not null default '',
  out_time   text not null default '',
  status     text not null default 'Absent',
  duration   numeric not null default 0,
  overtime   numeric not null default 0,
  deductions numeric not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists idx_attendance_emp on attendance(emp_code);
create index if not exists idx_attendance_date on attendance(date);
create index if not exists idx_attendance_client on attendance(client_id);
-- Attendance rows are unique per client, employee, and day. This matches all
-- application upserts and prevents one licensed client from overwriting another.
drop index if exists idx_attendance_emp_date;
create unique index if not exists idx_attendance_client_emp_date on attendance(client_id, emp_code, date);

-- ----------------------------------------
-- 3. LOANS
-- ----------------------------------------
create table if not exists loans (
  id          text primary key,          -- e.g. "LOAN101"
  client_id   uuid not null default uuid_nil(),
  emp_code    text not null references employees(id) on delete cascade,
  amount      numeric not null default 0,
  emi         numeric not null default 0,
  tenure      integer not null default 0,
  repaid      numeric not null default 0,
  reason      text not null default '',
  date        text not null default '',
  payments    jsonb not null default '[]'::jsonb,
  adjustments jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now()
);

create index if not exists idx_loans_emp on loans(emp_code);
create index if not exists idx_loans_client on loans(client_id);

-- ----------------------------------------
-- 4. PAYROLLS
-- ----------------------------------------
create table if not exists payrolls (
  id         bigint generated always as identity primary key,
  client_id  uuid not null default uuid_nil(),
  month      text not null,              -- "YYYY-MM"
  records    jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_payrolls_month on payrolls(month);
create index if not exists idx_payrolls_client on payrolls(client_id);
create unique index if not exists idx_payrolls_client_month on payrolls(client_id, month);

-- ----------------------------------------
-- 5. SETTINGS
-- ----------------------------------------
create table if not exists settings (
  client_id   uuid primary key default uuid_nil(),
  company_name     text not null default '',
  company_address  text not null default '',
  company_pan      text not null default '',
  company_tan      text not null default '',
  company_gst      text not null default '',
  company_reg      text not null default '',
  rule_work_start  text not null default '09:00',
  rule_work_end    text not null default '17:30',
  rule_grace       integer not null default 15,
  rule_late_pen    integer not null default 30,
  rule_early_pen   integer not null default 30,
  rule_weekly_off  text not null default 'Thursday',
  -- Configurable attendance rules (defaults = legacy behavior)
  rule_ot_threshold_min   integer not null default 480,
  rule_half_day_min       integer not null default 300,
  rule_punch_debounce_sec integer not null default 120,
  rule_work_days_month    integer not null default 26,
  attendance_bonus_amount numeric not null default 2000,
  -- Statutory contribution settings (defaults = current statutory rates)
  pf_emp_percent   numeric not null default 12,
  pf_empr_percent  numeric not null default 13.61,
  pf_cap           numeric not null default 15000,
  esi_emp_percent  numeric not null default 0.75,
  esi_empr_percent numeric not null default 3.25,
  esi_cap          numeric not null default 21000,
  pt_amount        numeric not null default 200,
  prorate_absent_days boolean not null default false,
  theme_color      text not null default '#8b5cf6',
  created_at       timestamptz not null default now()
);

-- ----------------------------------------
-- Row Level Security (multi-tenant client_id isolation)
-- ----------------------------------------
alter table employees  enable row level security;
alter table attendance enable row level security;
alter table loans      enable row level security;
alter table payrolls   enable row level security;
alter table settings   enable row level security;

-- Drop old wide-open policies if they exist
drop policy if exists "Allow all on employees" on employees;
drop policy if exists "Allow all on attendance" on attendance;
drop policy if exists "Allow all on loans" on loans;
drop policy if exists "Allow all on payrolls" on payrolls;
drop policy if exists "Allow all on settings" on settings;

-- Block anonymous access completely — server uses service_role key (bypasses RLS)
-- Only the service_role key (used by the local server) can access these tables
create policy "Block anonymous employees" on employees
  for all using (false) with check (false);

create policy "Block anonymous attendance" on attendance
  for all using (false) with check (false);

create policy "Block anonymous loans" on loans
  for all using (false) with check (false);

create policy "Block anonymous payrolls" on payrolls
  for all using (false) with check (false);

create policy "Block anonymous settings" on settings
  for all using (false) with check (false);
