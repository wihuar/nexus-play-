const { Pool } = require('pg');

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  console.error('Error: DATABASE_URL environment variable is missing.');
}

const pool = new Pool({
  connectionString,
  ssl: connectionString && connectionString.includes('localhost')
    ? false
    : { rejectUnauthorized: false }
});

async function initDb() {
  if (!connectionString) {
    throw new Error('DATABASE_URL is not set. Add PostgreSQL DATABASE_URL in environment variables.');
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id SERIAL PRIMARY KEY,
      telegram_id TEXT UNIQUE,
      username TEXT UNIQUE NOT NULL,
      balance NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      locked_balance NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
      wins INTEGER NOT NULL DEFAULT 0,
      losses INTEGER NOT NULL DEFAULT 0,
      draws INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS transactions (
      id SERIAL PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      amount NUMERIC(12, 2) NOT NULL,
      status TEXT NOT NULL DEFAULT 'COMPLETED',
      method TEXT,
      reference TEXT,
      note TEXT,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS platform_earnings (
      id SERIAL PRIMARY KEY,
      match_id TEXT UNIQUE NOT NULL,
      stake_amount NUMERIC(12, 2) NOT NULL,
      total_pot NUMERIC(12, 2) NOT NULL,
      winner_payout NUMERIC(12, 2) NOT NULL,
      commission_amount NUMERIC(12, 2) NOT NULL,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    );
  `);

  console.log('PostgreSQL tables ready.');
}

function query(text, params = []) {
  return pool.query(text, params);
}

module.exports = {
  pool,
  query,
  initDb
};
