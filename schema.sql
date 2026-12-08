CREATE TABLE IF NOT EXISTS users (
    telegram_id BIGINT PRIMARY KEY,
    username VARCHAR(100),
    full_name VARCHAR(150),
    balance DECIMAL(12, 2) DEFAULT 0.00 CHECK (balance >= 0),
    referral_code VARCHAR(20) UNIQUE NOT NULL,
    referred_by VARCHAR(20),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS transactions (
    id SERIAL PRIMARY KEY,
    telegram_id BIGINT REFERENCES users(telegram_id),
    type VARCHAR(20) NOT NULL CHECK (type IN ('DEPOSIT', 'WITHDRAWAL')),
    method VARCHAR(20) NOT NULL CHECK (method IN ('TELEBIRR', 'CBE')),
    amount DECIMAL(12, 2) NOT NULL,
    account_number VARCHAR(50) NOT NULL,
    reference_id VARCHAR(100),
    status VARCHAR(20) DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'APPROVED', 'REJECTED')),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS matches (
    id SERIAL PRIMARY KEY,
    room_code VARCHAR(15) UNIQUE NOT NULL,
    game_type VARCHAR(50) NOT NULL,
    mode VARCHAR(20) NOT NULL CHECK (mode IN ('PVP', 'AI', 'DEMO')),
    bet_amount DECIMAL(12, 2) DEFAULT 0.00,
    player1_id BIGINT REFERENCES users(telegram_id),
    player2_id BIGINT REFERENCES users(telegram_id),
    players JSONB DEFAULT '[]'::jsonb,
    winner_id BIGINT,
    owner_fee DECIMAL(12, 2) DEFAULT 0.00,
    status VARCHAR(20) DEFAULT 'WAITING' CHECK (status IN ('WAITING', 'PLAYING', 'FINISHED', 'CANCELLED')),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
