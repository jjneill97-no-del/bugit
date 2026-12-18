-- Personal Budget & Wealth Tracker — Supabase schema
-- Run this once in the Supabase SQL Editor (Project > SQL Editor > New query > Run).
-- Safe to re-run: uses "create table if not exists" / "drop policy if exists".

create extension if not exists pgcrypto;

-- ─────────────────────────────────────────────────────────────────────────
-- Accounts: checking / savings / investment / debt, each with its own
-- allocation rule for where new cash should go.
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  type text not null check (type in ('checking','savings','investment','debt','other','401k')),
  institution text,
  balance numeric(14,2) not null default 0,
  allocation_pct numeric(5,2) not null default 0,       -- % share of leftover cash, split among accounts with pct > 0
  allocation_fixed numeric(14,2),                        -- optional: fill this $ amount first, before pct split
  allocation_priority int not null default 0,            -- lower runs first when filling fixed amounts
  is_primary boolean not null default false,             -- the one account projections assume expenses are paid from
  -- for type='401k': the anchor point from your last real statement. The app projects
  -- forward from here using linked income sources' contributions + employer match
  -- (no market growth/loss modeled — that only updates when you reconcile a new statement).
  last_reconciled_balance numeric(14,2),
  last_reconciled_date date,
  is_archived boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

-- ─────────────────────────────────────────────────────────────────────────
-- Budget categories: planned monthly amount per income/expense line.
-- keywords[] drive auto-matching of imported bank transactions.
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists budget_categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('income','expense')),
  planned_amount numeric(14,2) not null default 0,
  keywords text[] not null default '{}',
  is_necessity boolean,  -- true = essential, false = optional/discretionary, null = not categorized
  is_archived boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

-- ─────────────────────────────────────────────────────────────────────────
-- Budget month overrides: a per-calendar-month planned_amount for a category
-- that differs from its default (e.g. a bigger Travel budget in a trip month).
-- No row for a given (category_id, month) = use the category's own default.
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists budget_month_overrides (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  category_id uuid not null references budget_categories(id) on delete cascade,
  month text not null,  -- 'YYYY-MM'
  planned_amount numeric(14,2) not null default 0,
  created_at timestamptz not null default now(),
  unique (category_id, month)
);

-- ─────────────────────────────────────────────────────────────────────────
-- Transactions: bank CSV imports (and manual entries), reconciled to a
-- budget category. amount is signed: positive = income, negative = expense.
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  txn_date date not null,
  month text not null,                                   -- 'YYYY-MM', for fast grouping
  description text not null,
  amount numeric(14,2) not null,
  category_id uuid references budget_categories(id) on delete set null,
  account_id uuid references accounts(id) on delete set null,
  source text not null default 'import' check (source in ('import','manual')),
  created_at timestamptz not null default now()
);

-- ─────────────────────────────────────────────────────────────────────────
-- Allocations: a record of each "send leftover cash to accounts" run.
-- breakdown is {account_id: amount_sent}.
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists allocations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  month text not null,
  total_allocated numeric(14,2) not null,
  breakdown jsonb not null default '{}'::jsonb,
  note text,
  created_at timestamptz not null default now()
);

-- ─────────────────────────────────────────────────────────────────────────
-- Goals: target amount, optionally tracked against a linked account balance.
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  target_amount numeric(14,2) not null,
  target_date date,
  linked_account_id uuid references accounts(id) on delete set null,
  manual_current_amount numeric(14,2),
  notes text,
  is_archived boolean not null default false,
  created_at timestamptz not null default now()
);

-- ─────────────────────────────────────────────────────────────────────────
-- Profile: one row per user. Personal/financial context used to tailor
-- advice (not shown to anyone, not used anywhere else in the app's math).
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists profile (
  user_id uuid primary key references auth.users(id) on delete cascade,
  birth_year int,                         -- year only, not full DOB — less sensitive if ever breached
  employment_status text check (employment_status in ('w2','self_employed','unemployed','retired','other')),
  pay_frequency text check (pay_frequency in ('weekly','biweekly','semimonthly','monthly')),
  filing_status text check (filing_status in ('single','married_joint','married_separate','head_of_household')),
  state text,
  dependents int not null default 0,
  risk_tolerance text check (risk_tolerance in ('conservative','moderate','aggressive')),
  retirement_target_age int,
  employer_match_pct numeric(5,2),        -- employer matches this % of your contribution...
  employer_match_limit_pct numeric(5,2),  -- ...up to this % of your salary contributed
  contribution_limit_401k numeric(14,2),  -- this year's IRS elective-deferral limit (user-entered, changes yearly)
  hsa_eligible boolean not null default false,
  contribution_limit_hsa numeric(14,2),   -- this year's IRS HSA limit (user-entered, self-only vs family differ)
  ss_wage_base numeric(14,2),             -- this year's Social Security wage base cap (user-entered, changes yearly)
  fed_withholding_pct numeric(5,2),       -- regular-paycheck effective federal withholding %, read off a real paystub
  state_withholding_pct numeric(5,2),     -- regular-paycheck effective state withholding %
  supplemental_fed_withholding_pct numeric(5,2),   -- flat federal rate applied to bonus/supplemental wages
  supplemental_state_withholding_pct numeric(5,2), -- flat state rate applied to bonus/supplemental wages
  qualified_dividend_rate numeric(5,2),    -- for C-corp dividends: typically 0/15/20% depending on income, user-entered
  notes text,
  updated_at timestamptz not null default now()
);
alter table profile enable row level security;
drop policy if exists "owner_select" on profile;
drop policy if exists "owner_insert" on profile;
drop policy if exists "owner_update" on profile;
drop policy if exists "owner_delete" on profile;
create policy "owner_select" on profile for select using (auth.uid() = user_id);
create policy "owner_insert" on profile for insert with check (auth.uid() = user_id);
create policy "owner_update" on profile for update using (auth.uid() = user_id);
create policy "owner_delete" on profile for delete using (auth.uid() = user_id);

-- ─────────────────────────────────────────────────────────────────────────
-- Income sources: one row per income stream (paycheck, bonus, dividend,
-- K-1, etc.). pay_type separates recurring income from lump-sum bonuses
-- (don't baseline a budget off bonus income); treatment drives the tax
-- notes shown in the app (earned-income / self-employment-tax flags).
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists income_sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  amount numeric(14,2) not null default 0,  -- GROSS ANNUAL total — per-payment is amount / frequency's occurrences-per-year
  frequency text not null default 'annual' check (frequency in ('annual','semiannual','quarterly','monthly','biweekly','weekly','one_time')),
  next_payment_date date,
  pay_type text not null default 'regular' check (pay_type in ('regular','bonus')),
  treatment text not null default 'w2' check (treatment in ('w2','self_employment','k1_active','k1_passive','c_corp_dividend','interest','rental','other')),
  deduction_401k numeric(14,2) not null default 0,   -- pre-tax, per payment — never hits the bank account
  deduction_hsa numeric(14,2) not null default 0,    -- pre-tax, per payment — never hits the bank account
  deduction_other numeric(14,2) not null default 0,  -- other pre-tax (health/dental/vision insurance, etc.)
  deposit_account_id uuid references accounts(id) on delete set null,  -- which account this income lands in, for balance projections
  k401_account_id uuid references accounts(id) on delete set null,     -- which 401k account this source's deduction_401k + employer match feeds
  is_archived boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

-- Linked after income_sources exists: when set, a budget category's planned amount is
-- computed from the income source's own schedule instead of its stored planned_amount.
alter table budget_categories add column if not exists linked_income_source_id uuid references income_sources(id) on delete set null;

-- ─────────────────────────────────────────────────────────────────────────
-- Subscriptions: recurring memberships/services tracked separately from
-- one-off budget categories, with renewal date and billing account/card.
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  amount numeric(14,2) not null default 0,  -- per-payment amount
  frequency text not null default 'monthly' check (frequency in ('weekly','biweekly','monthly','quarterly','semiannual','annual')),
  category_id uuid references budget_categories(id) on delete set null,
  account_id uuid references accounts(id) on delete set null,  -- which account/card this bills to
  next_renewal_date date,
  status text not null default 'active' check (status in ('active','paused','cancelled')),
  notes text,
  is_archived boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

-- ─────────────────────────────────────────────────────────────────────────
-- Assets: stocks/funds/crypto/private investments tracked outside of
-- "accounts" (which are bank/card balances). Counts toward net worth.
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists assets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null,
  type text not null default 'stock' check (type in ('stock','etf_fund','crypto','private_equity','llc_k1','real_estate','other')),
  ticker text,
  quantity numeric(18,6),
  cost_basis numeric(14,2),
  current_value numeric(14,2) not null default 0,
  last_updated date,
  linked_income_source_id uuid references income_sources(id) on delete set null,  -- e.g. a K-1 LLC that also pays distributions
  notes text,
  is_archived boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

-- ─────────────────────────────────────────────────────────────────────────
-- 401k ledger: individual line items from a real statement (employee
-- contribution, employer match, gain/loss, fees, dividends), kept for your
-- own audit trail alongside the account's last_reconciled_balance/date.
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists k401_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  account_id uuid not null references accounts(id) on delete cascade,
  entry_date date not null,
  kind text not null check (kind in ('employee_contribution','employer_match','gain_loss','fee','dividend','other')),
  amount numeric(14,2) not null,
  notes text,
  created_at timestamptz not null default now()
);

-- ─────────────────────────────────────────────────────────────────────────
-- Row Level Security — every table is private to the signed-in user who
-- owns the row. The anon key embedded in the static site can do NOTHING
-- without a logged-in session.
-- ─────────────────────────────────────────────────────────────────────────
alter table accounts enable row level security;
alter table budget_categories enable row level security;
alter table transactions enable row level security;
alter table allocations enable row level security;
alter table goals enable row level security;
alter table income_sources enable row level security;
alter table subscriptions enable row level security;
alter table assets enable row level security;
alter table k401_entries enable row level security;

do $$
declare
  t text;
begin
  for t in select unnest(array['accounts','budget_categories','budget_month_overrides','transactions','allocations','goals','income_sources','subscriptions','assets','k401_entries'])
  loop
    execute format('drop policy if exists "owner_select" on %I', t);
    execute format('drop policy if exists "owner_insert" on %I', t);
    execute format('drop policy if exists "owner_update" on %I', t);
    execute format('drop policy if exists "owner_delete" on %I', t);
    execute format('create policy "owner_select" on %I for select using (auth.uid() = user_id)', t);
    execute format('create policy "owner_insert" on %I for insert with check (auth.uid() = user_id)', t);
    execute format('create policy "owner_update" on %I for update using (auth.uid() = user_id)', t);
    execute format('create policy "owner_delete" on %I for delete using (auth.uid() = user_id)', t);
  end loop;
end $$;

create index if not exists idx_transactions_month on transactions(user_id, month);
create index if not exists idx_transactions_category on transactions(user_id, category_id);
