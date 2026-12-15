-- ============================================================
-- PAYROLLHQ - License & Auth Schema
-- Run this in Supabase SQL Editor AFTER the main schema
-- ============================================================

-- ----------------------------------------
-- 6. LICENSES
-- ----------------------------------------
create table if not exists licenses (
  id            uuid primary key default uuid_generate_v4(),
  license_key   text unique not null,
  customer_name text not null default '',
  customer_email text not null default '',
  max_users     integer not null default 1,
  is_active     boolean not null default true,
  expires_at    timestamptz,
  notes         text not null default '',
  created_at    timestamptz not null default now(),
  last_validated_at timestamptz
);

-- ----------------------------------------
-- 7. USERS (login accounts)
-- ----------------------------------------
create table if not exists users (
  id            uuid primary key default uuid_generate_v4(),
  client_id     text,
  username      text not null,
  password_hash text not null,
  full_name     text not null default '',
  role          text not null default 'admin',
  is_active     boolean not null default true,
  created_at    timestamptz not null default now()
);

-- For existing tables that were created without client_id
alter table users add column if not exists client_id text;

-- Each username must be unique within a single license
alter table users drop constraint if exists users_username_key;
create unique index if not exists idx_users_client_username on users (client_id, username);

-- ----------------------------------------
-- 8. SESSIONS (persistent auth sessions)
-- ----------------------------------------
create table if not exists sessions (
  id         uuid primary key default uuid_generate_v4(),
  client_id  text,
  token      text not null unique,
  user_id    uuid not null,
  username   text not null,
  full_name  text not null default '',
  role       text not null default 'admin',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index if not exists idx_sessions_token on sessions(token);
create index if not exists idx_sessions_expires on sessions(expires_at);

-- ----------------------------------------
-- RLS policies
-- ----------------------------------------
alter table licenses enable row level security;
alter table users     enable row level security;
alter table sessions  enable row level security;

-- Drop old wide-open policies
drop policy if exists "Allow all on licenses" on licenses;
drop policy if exists "Allow all on users" on users;

-- Block anonymous access completely — server uses service_role key (bypasses RLS)
create policy "Block anonymous licenses" on licenses
  for all using (false) with check (false);

create policy "Block anonymous users" on users
  for all using (false) with check (false);

create policy "Block anonymous sessions" on sessions
  for all using (false) with check (false);
