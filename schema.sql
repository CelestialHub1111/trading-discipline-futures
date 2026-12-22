-- Trading Discipline & Pre-Market Log (Futures 3-Session Edition)
-- Neon Postgres Schema (Free Tier Compatible)
-- Supports Prop Eval, Prop Funded, Personal Futures + US / London / Asia sessions.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Users
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE,
  display_name TEXT,
  auth_provider TEXT NOT NULL DEFAULT 'guest',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Trading Accounts & Guardrails (Prop Eval, Prop Funded, Personal Futures)
CREATE TABLE IF NOT EXISTS trading_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_type TEXT NOT NULL CHECK (account_type IN ('prop_eval', 'prop_funded', 'personal')),
  label TEXT NOT NULL,
  daily_loss_limit NUMERIC(12, 2) NOT NULL DEFAULT 1000,
  max_drawdown NUMERIC(12, 2) NOT NULL DEFAULT 2000,
  max_contracts INTEGER NOT NULL DEFAULT 5,
  profit_target NUMERIC(12, 2) NOT NULL DEFAULT 3000,
  consistency_pct NUMERIC(5, 2) NOT NULL DEFAULT 0,
  win_days_req INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, account_type)
);

-- 3. Entitlements (Unified Google Play Billing + Stripe Companion Web)
CREATE TABLE IF NOT EXISTS entitlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  source TEXT NOT NULL CHECK (source IN ('google_play', 'stripe')),
  plan_tier TEXT NOT NULL DEFAULT 'free' CHECK (plan_tier IN ('free', 'pro')),
  status TEXT NOT NULL DEFAULT 'inactive' CHECK (status IN ('active', 'grace_period', 'canceled', 'expired', 'inactive')),
  product_id TEXT NOT NULL,
  external_ref TEXT UNIQUE,
  current_period_end TIMESTAMPTZ,
  raw_payload JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_entitlements_user_status ON entitlements(user_id, status);

-- 4. Pre-Market Checks (per user, account mode, market session, and date)
CREATE TABLE IF NOT EXISTS pre_market_checks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_type TEXT NOT NULL CHECK (account_type IN ('prop_eval', 'prop_funded', 'personal')),
  market_session TEXT NOT NULL DEFAULT 'US' CHECK (market_session IN ('US', 'London', 'Asia')),
  trade_date DATE NOT NULL,
  rules_snapshot JSONB NOT NULL DEFAULT '[]'::jsonb,
  checked_map JSONB NOT NULL DEFAULT '{}'::jsonb,
  readiness SMALLINT NOT NULL CHECK (readiness BETWEEN 1 AND 5),
  cleared BOOLEAN NOT NULL DEFAULT FALSE,
  cleared_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, account_type, market_session, trade_date)
);

CREATE INDEX IF NOT EXISTS idx_pre_market_user_sess_date ON pre_market_checks(user_id, market_session, trade_date DESC);

-- 5. Futures Trade Logs (tagged by account type + US/London/Asia session)
CREATE TABLE IF NOT EXISTS trade_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_log_id TEXT NOT NULL,
  account_type TEXT NOT NULL DEFAULT 'prop_eval' CHECK (account_type IN ('prop_eval', 'prop_funded', 'personal')),
  market_session TEXT NOT NULL DEFAULT 'US' CHECK (market_session IN ('US', 'London', 'Asia')),
  trade_date DATE NOT NULL,
  instrument TEXT NOT NULL,
  contracts INTEGER NOT NULL DEFAULT 1,
  direction TEXT NOT NULL DEFAULT 'Long' CHECK (direction IN ('Long', 'Short')),
  outcome TEXT NOT NULL CHECK (outcome IN ('Win', 'Loss', 'BE')),
  points NUMERIC(10, 2),
  ticks INTEGER,
  pnl NUMERIC(12, 2) NOT NULL DEFAULT 0,
  r_multiple NUMERIC(8, 2) NOT NULL DEFAULT 0,
  session_window TEXT,
  setup_tag TEXT,
  emotion_tag TEXT,
  rules_followed BOOLEAN NOT NULL DEFAULT TRUE,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, client_log_id)
);

CREATE INDEX IF NOT EXISTS idx_trade_logs_user_sess_date ON trade_logs(user_id, market_session, trade_date DESC);
CREATE INDEX IF NOT EXISTS idx_trade_logs_user_acct_date ON trade_logs(user_id, account_type, trade_date DESC);

-- 6. AI Pattern Summaries
CREATE TABLE IF NOT EXISTS ai_summaries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  account_filter TEXT NOT NULL DEFAULT 'all',
  session_filter TEXT NOT NULL DEFAULT 'all',
  metrics_json JSONB NOT NULL,
  summary_text TEXT NOT NULL,
  model_used TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_accounts_updated_at ON trading_accounts;
CREATE TRIGGER trg_accounts_updated_at BEFORE UPDATE ON trading_accounts FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_entitlements_updated_at ON entitlements;
CREATE TRIGGER trg_entitlements_updated_at BEFORE UPDATE ON entitlements FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_pre_market_updated_at ON pre_market_checks;
CREATE TRIGGER trg_pre_market_updated_at BEFORE UPDATE ON pre_market_checks FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_trade_logs_updated_at ON trade_logs;
CREATE TRIGGER trg_trade_logs_updated_at BEFORE UPDATE ON trade_logs FOR EACH ROW EXECUTE FUNCTION set_updated_at();
