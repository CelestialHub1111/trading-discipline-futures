// Minimal Express API starter for Render Free Tier + Neon Postgres
// Supports Prop Eval, Prop Funded, Personal Futures + US / London / Asia sessions.
'use strict';

const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');

const app = express();
const PORT = process.env.PORT || 3000;

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL && process.env.DATABASE_URL.includes('neon.tech')
    ? { rejectUnauthorized: false }
    : undefined
});

app.use(cors({ origin: process.env.ALLOWED_ORIGIN || '*' }));
app.use('/api/entitlements/stripe-webhook', express.raw({ type: 'application/json' }));
app.use(express.json({ limit: '2mb' }));

app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'trading-discipline-futures-api', sessions: ['US', 'London', 'Asia'], ts: new Date().toISOString() });
});

function getUserId(req) {
  return req.headers['x-user-id'] || (req.body && req.body.userId) || null;
}

app.post('/api/sync/push', async (req, res) => {
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ error: 'Missing x-user-id header' });

  const { accounts = [], checks = [], logs = [] } = req.body || {};
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    for (const a of accounts) {
      await client.query(
        `INSERT INTO trading_accounts
           (user_id, account_type, label, daily_loss_limit, max_drawdown, max_contracts, profit_target, consistency_pct, win_days_req)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (user_id, account_type) DO UPDATE SET
           label = EXCLUDED.label,
           daily_loss_limit = EXCLUDED.daily_loss_limit,
           max_drawdown = EXCLUDED.max_drawdown,
           max_contracts = EXCLUDED.max_contracts,
           profit_target = EXCLUDED.profit_target,
           consistency_pct = EXCLUDED.consistency_pct,
           win_days_req = EXCLUDED.win_days_req`,
        [
          userId, a.type, a.label,
          Number(a.dailyLossLimit) || 0, Number(a.maxDrawdown) || 0,
          parseInt(a.maxContracts, 10) || 1, Number(a.profitTarget) || 0,
          Number(a.consistencyPct) || 0, parseInt(a.winDaysReq, 10) || 0
        ]
      );
    }

    for (const c of checks) {
      await client.query(
        `INSERT INTO pre_market_checks
           (user_id, account_type, market_session, trade_date, rules_snapshot, checked_map, readiness, cleared, cleared_at)
         VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8,$9)
         ON CONFLICT (user_id, account_type, market_session, trade_date) DO UPDATE SET
           rules_snapshot = EXCLUDED.rules_snapshot,
           checked_map = EXCLUDED.checked_map,
           readiness = EXCLUDED.readiness,
           cleared = EXCLUDED.cleared,
           cleared_at = EXCLUDED.cleared_at`,
        [
          userId,
          c.accountType || 'prop_eval',
          c.marketSession || 'US',
          c.tradeDate,
          JSON.stringify(c.rules || []),
          JSON.stringify(c.checked || {}),
          c.readiness || 3,
          Boolean(c.cleared),
          c.clearedAt || null
        ]
      );
    }

    for (const l of logs) {
      await client.query(
        `INSERT INTO trade_logs
           (user_id, client_log_id, account_type, market_session, trade_date, instrument, contracts, direction, outcome,
            points, ticks, pnl, r_multiple, session_window, setup_tag, emotion_tag, rules_followed, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
         ON CONFLICT (user_id, client_log_id) DO UPDATE SET
           account_type = EXCLUDED.account_type,
           market_session = EXCLUDED.market_session,
           trade_date = EXCLUDED.trade_date,
           instrument = EXCLUDED.instrument,
           contracts = EXCLUDED.contracts,
           direction = EXCLUDED.direction,
           outcome = EXCLUDED.outcome,
           points = EXCLUDED.points,
           ticks = EXCLUDED.ticks,
           pnl = EXCLUDED.pnl,
           r_multiple = EXCLUDED.r_multiple,
           session_window = EXCLUDED.session_window,
           setup_tag = EXCLUDED.setup_tag,
           emotion_tag = EXCLUDED.emotion_tag,
           rules_followed = EXCLUDED.rules_followed,
           note = EXCLUDED.note`,
        [
          userId, l.id, l.accountType || 'prop_eval', l.marketSession || 'US',
          l.date, l.instrument, parseInt(l.contracts, 10) || 1, l.direction || 'Long',
          l.outcome, l.points != null ? Number(l.points) : null, l.ticks != null ? parseInt(l.ticks, 10) : null,
          Number(l.pnl) || 0, Number(l.rMultiple) || 0,
          l.session || null, l.setup || null, l.emotion || null, Boolean(l.rulesFollowed), l.note || null
        ]
      );
    }

    await client.query('COMMIT');
    res.json({ ok: true, syncedAccounts: accounts.length, syncedChecks: checks.length, syncedLogs: logs.length });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('sync/push error:', err);
    res.status(500).json({ error: 'Sync failed' });
  } finally {
    client.release();
  }
});

app.get('/api/sync/pull', async (req, res) => {
  const userId = getUserId(req);
  if (!userId) return res.status(401).json({ error: 'Missing x-user-id header' });

  try {
    const [accounts, checks, logs, entitlement] = await Promise.all([
      pool.query('SELECT * FROM trading_accounts WHERE user_id = $1', [userId]),
      pool.query('SELECT * FROM pre_market_checks WHERE user_id = $1 ORDER BY trade_date DESC LIMIT 180', [userId]),
      pool.query('SELECT * FROM trade_logs WHERE user_id = $1 ORDER BY trade_date DESC LIMIT 500', [userId]),
      pool.query(
        `SELECT source, plan_tier, status, product_id, current_period_end
         FROM entitlements
         WHERE user_id = $1 AND status IN ('active', 'grace_period')
         ORDER BY current_period_end DESC NULLS LAST LIMIT 1`,
        [userId]
      )
    ]);
    res.json({
      accounts: accounts.rows,
      checks: checks.rows,
      logs: logs.rows,
      entitlement: entitlement.rows[0] || { plan_tier: 'free', status: 'inactive' }
    });
  } catch (err) {
    console.error('sync/pull error:', err);
    res.status(500).json({ error: 'Pull failed' });
  }
});

app.post('/api/entitlements/verify-google-play', async (req, res) => {
  const userId = getUserId(req);
  const { purchaseToken, productId, packageName } = req.body || {};
  if (!userId || !purchaseToken || !productId) {
    return res.status(400).json({ error: 'userId, purchaseToken, and productId are required' });
  }
  try {
    if (!process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON) {
      return res.status(501).json({
        error: 'Google Play service account not configured yet',
        expectedEnv: 'GOOGLE_PLAY_SERVICE_ACCOUNT_JSON',
        received: { packageName, productId }
      });
    }
    const periodEnd = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    await pool.query(
      `INSERT INTO entitlements (user_id, source, plan_tier, status, product_id, external_ref, current_period_end)
       VALUES ($1, 'google_play', 'pro', 'active', $2, $3, $4)
       ON CONFLICT (external_ref) DO UPDATE SET
         status = 'active', current_period_end = EXCLUDED.current_period_end`,
      [userId, productId, purchaseToken, periodEnd]
    );
    res.json({ ok: true, source: 'google_play', planTier: 'pro', currentPeriodEnd: periodEnd });
  } catch (err) {
    console.error('verify-google-play error:', err);
    res.status(500).json({ error: 'Verification failed' });
  }
});

app.post('/api/entitlements/stripe-webhook', async (_req, res) => {
  if (!process.env.STRIPE_WEBHOOK_SECRET) {
    return res.status(501).json({ error: 'STRIPE_WEBHOOK_SECRET not configured yet' });
  }
  res.json({ received: true });
});

app.post('/api/ai-summary', async (req, res) => {
  const userId = getUserId(req);
  const { accountFilter = 'all', sessionFilter = 'all', summaryMetrics = {} } = req.body || {};

  if (!process.env.AI_API_KEY) {
    return res.json({
      source: 'local_fallback',
      summaryText: `Logged ${summaryMetrics.totalTrades || 0} futures trades (${summaryMetrics.winRatePct || 0}% WR, ${summaryMetrics.netR || 0}R). Set AI_API_KEY in Render for live US/London/Asia AI coaching.`
    });
  }

  try {
    const prompt = [
      'You are a concise futures trading discipline coach specializing in US (9:30 ET), London, and Asia sessions.',
      'Give 3 actionable bullet takeaways (max 100 words total) based on these metrics:',
      JSON.stringify({ accountFilter, sessionFilter, ...summaryMetrics })
    ].join('\n');

    const model = process.env.AI_MODEL || 'gemini-2.0-flash';
    const apiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.AI_API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
      }
    );

    const data = await apiRes.json();
    const summaryText = data?.candidates?.[0]?.content?.parts?.[0]?.text || 'No summary returned.';

    if (userId) {
      await pool.query(
        'INSERT INTO ai_summaries (user_id, account_filter, session_filter, metrics_json, summary_text, model_used) VALUES ($1,$2,$3,$4::jsonb,$5,$6)',
        [userId, accountFilter, sessionFilter, JSON.stringify(summaryMetrics), summaryText, model]
      );
    }
    res.json({ source: 'ai', model, summaryText });
  } catch (err) {
    console.error('ai-summary error:', err);
    res.status(500).json({ error: 'AI summary generation failed' });
  }
});

app.listen(PORT, () => {
  console.log(`Trading Discipline Futures API listening on port ${PORT}`);
});
