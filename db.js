const { Pool } = require('pg');

let pool = null;

function getPool() {
  if (!process.env.DATABASE_URL) return null;
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : false
    });
  }
  return pool;
}

async function initDB() {
  const db = getPool();
  if (!db) {
    console.warn('DATABASE_URL not configured; using in-memory fallback.');
    return false;
  }

  await db.query(`
    CREATE TABLE IF NOT EXISTS users (
      user_id VARCHAR(64) PRIMARY KEY,
      balance NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      preferred_method VARCHAR(32) DEFAULT 'Telebirr',
      preferred_account VARCHAR(128) DEFAULT '',
      updated_at TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id SERIAL PRIMARY KEY,
      reference VARCHAR(128) UNIQUE NOT NULL,
      user_id VARCHAR(64) NOT NULL,
      type VARCHAR(32) NOT NULL,
      method VARCHAR(32) NOT NULL,
      account VARCHAR(128) NOT NULL,
      amount NUMERIC(12, 2) NOT NULL,
      status VARCHAR(32) NOT NULL,
      created_at TIMESTAMP DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS pvp_matches (
      room_id VARCHAR(128) PRIMARY KEY,
      stake NUMERIC(12, 2) NOT NULL,
      prize_pool NUMERIC(12, 2) NOT NULL,
      winner_user_id VARCHAR(64),
      status VARCHAR(32) NOT NULL DEFAULT 'WAITING',
      players_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMP DEFAULT NOW(),
      finished_at TIMESTAMP
    );
  `);

  console.log('PostgreSQL tables initialized successfully.');
  return true;
}

async function recordTransaction({ reference, userId, type, method, account, amount, status }) {
  const db = getPool();
  if (!db) return;
  await db.query(
    `INSERT INTO transactions (reference, user_id, type, method, account, amount, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (reference) DO NOTHING`,
    [reference, String(userId), type, method, account, Number(amount).toFixed(2), status]
  );
}

async function saveUserBalance(userId, balance, method, account) {
  const db = getPool();
  if (!db) return;
  await db.query(
    `INSERT INTO users (user_id, balance, preferred_method, preferred_account, updated_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (user_id) DO UPDATE SET
       balance = EXCLUDED.balance,
       preferred_method = COALESCE(NULLIF(EXCLUDED.preferred_method, ''), users.preferred_method),
       preferred_account = COALESCE(NULLIF(EXCLUDED.preferred_account, ''), users.preferred_account),
       updated_at = NOW()`,
    [String(userId), Number(balance).toFixed(2), method || 'Telebirr', account || '']
  );
}

async function recordPvPMatch({ roomId, stake, prizePool, winnerUserId, status, players }) {
  const db = getPool();
  if (!db) return;
  await db.query(
    `INSERT INTO pvp_matches (room_id, stake, prize_pool, winner_user_id, status, players_json, finished_at)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, CASE WHEN $5 = 'FINISHED' THEN NOW() ELSE NULL END)
     ON CONFLICT (room_id) DO UPDATE SET
       winner_user_id = EXCLUDED.winner_user_id,
       status = EXCLUDED.status,
       players_json = EXCLUDED.players_json,
       finished_at = EXCLUDED.finished_at`,
    [
      roomId,
      Number(stake).toFixed(2),
      Number(prizePool).toFixed(2),
      winnerUserId ? String(winnerUserId) : null,
      status,
      JSON.stringify(players || [])
    ]
  );
}

module.exports = {
  initDB,
  recordTransaction,
  saveUserBalance,
  recordPvPMatch
};