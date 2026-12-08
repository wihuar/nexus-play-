require('dotenv').config();
const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
const { Telegraf, Markup } = require('telegraf');
const crypto = require('crypto');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static('public'));

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
});

const bot = new Telegraf(process.env.BOT_TOKEN);
const ADMIN_ID = process.env.ADMIN_TELEGRAM_ID;
const MINI_APP_URL = process.env.MINI_APP_URL;

const ALLOWED_GAMES = [
    'tic_tac_toe', 'connect_4', 'ludo', 'dots_and_boxes',
    'chess', 'pool_12_ball', '3d_car_race', '3d_motorcycle', 'mini_militia'
];

function generateCode(prefix = 'REF') {
    return `${prefix}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function getMaxPlayersForGame(gameType) {
    if (gameType === 'mini_militia') return 10;
    if (gameType === '3d_car_race' || gameType === '3d_motorcycle') return 7;
    return 2;
}

async function initDatabase() {
    await pool.query(`
        ALTER TABLE users ADD COLUMN IF NOT EXISTS full_name VARCHAR(150);
        ALTER TABLE users ADD COLUMN IF NOT EXISTS balance DECIMAL(12, 2) DEFAULT 0.00;
        ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_code VARCHAR(20);
        ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_by VARCHAR(20);
        ALTER TABLE users ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;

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
    `);
}

// ==========================================
// 1. TELEGRAM BOT COMMANDS
// ==========================================
bot.start(async (ctx) => {
    const tgId = ctx.from.id;
    const username = ctx.from.username || '';
    const fullName = `${ctx.from.first_name || ''} ${ctx.from.last_name || ''}`.trim();
    const startPayload = ctx.startPayload;

    try {
        const res = await pool.query('SELECT * FROM users WHERE telegram_id = $1', [tgId]);
        if (res.rows.length === 0) {
            const refCode = generateCode('PLY');
            await pool.query(
                'INSERT INTO users (telegram_id, username, full_name, referral_code, referred_by) VALUES ($1, $2, $3, $4, $5)',
                [tgId, username, fullName, refCode, startPayload || null]
            );
        }

        await ctx.reply(
            `Baga gara Gaming Platform dhuftan, ${fullName}!\n\n` +
            `🎮 Taphoota 9: Tic Tac Toe, Connect 4, Ludo, Dots & Boxes, Chess, Pool 12-Ball, 2D Car Race (7), 2D Motorcycle (7), Mini Militia (2-10).\n` +
            `💰 Deposit: 20 - 20,000 ETB (Telebirr / CBE)\n` +
            `💸 Withdrawal: 200 - 50,000 ETB\n` +
            `🏆 PvP: Winner 80% / Owner 20% | AI: Winner 100% | Demo: Bilisa`,
            Markup.inlineKeyboard([
                [Markup.button.webApp('🎮 Tapha Jalqabi (Open Mini App)', MINI_APP_URL)]
            ])
        );
    } catch (err) {
        console.error('Bot Start Error:', err);
        ctx.reply('Rakkoo teknikaa uumameera, irra deebi\'ii yaali.');
    }
});

bot.command('approve', async (ctx) => {
    if (String(ctx.from.id) !== String(ADMIN_ID)) return;
    const txId = parseInt(ctx.message.text.split(' ')[1]);
    if (!txId) return ctx.reply('Fayyadama: /approve <Transaction_ID>');

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const txRes = await client.query('SELECT * FROM transactions WHERE id = $1 FOR UPDATE', [txId]);
        if (txRes.rows.length === 0) throw new Error('Transaction hin argamne.');
        const tx = txRes.rows[0];

        if (tx.status !== 'PENDING') throw new Error('Transaction kun duraan murtaa\'eera.');

        if (tx.type === 'DEPOSIT') {
            await client.query('UPDATE users SET balance = balance + $1 WHERE telegram_id = $2', [tx.amount, tx.telegram_id]);
        }
        await client.query('UPDATE transactions SET status = $1 WHERE id = $2', ['APPROVED', txId]);
        await client.query('COMMIT');

        ctx.reply(`✅ Transaction #${txId} (${tx.type} - ${tx.amount} ETB) mirkanaa'eera!`);
        bot.telegram.sendMessage(tx.telegram_id, `✅ Gaaffiin kee ${tx.type} (${tx.amount} ETB) mirkanaa'eera!`);
    } catch (err) {
        await client.query('ROLLBACK');
        ctx.reply(`❌ Dogoggora: ${err.message}`);
    } finally {
        client.release();
    }
});

bot.command('reject', async (ctx) => {
    if (String(ctx.from.id) !== String(ADMIN_ID)) return;
    const txId = parseInt(ctx.message.text.split(' ')[1]);
    if (!txId) return ctx.reply('Fayyadama: /reject <Transaction_ID>');

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const txRes = await client.query('SELECT * FROM transactions WHERE id = $1 FOR UPDATE', [txId]);
        if (txRes.rows.length === 0) throw new Error('Transaction hin argamne.');
        const tx = txRes.rows[0];

        if (tx.status !== 'PENDING') throw new Error('Transaction kun duraan murtaa\'eera.');

        if (tx.type === 'WITHDRAWAL') {
            await client.query('UPDATE users SET balance = balance + $1 WHERE telegram_id = $2', [tx.amount, tx.telegram_id]);
        }
        await client.query('UPDATE transactions SET status = $1 WHERE id = $2', ['REJECTED', txId]);
        await client.query('COMMIT');

        ctx.reply(`🚫 Transaction #${txId} haqameera.`);
        bot.telegram.sendMessage(tx.telegram_id, `❌ Gaaffiin kee ${tx.type} (${tx.amount} ETB) fudhatama hin arganne.`);
    } catch (err) {
        await client.query('ROLLBACK');
        ctx.reply(`❌ Dogoggora: ${err.message}`);
    } finally {
        client.release();
    }
});

// ==========================================
// 2. MINI APP API ENDPOINTS
// ==========================================
app.get('/api/user/:telegramId', async (req, res) => {
    try {
        const { telegramId } = req.params;
        const result = await pool.query('SELECT * FROM users WHERE telegram_id = $1', [telegramId]);
        if (result.rows.length === 0) {
            return res.status(404).json({ error: 'User hin argamne. Bot /start tuqi.' });
        }
        res.json(result.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/wallet/deposit', async (req, res) => {
    const { telegram_id, method, amount, account_number, reference_id } = req.body;
    const numAmount = parseFloat(amount);

    if (!['TELEBIRR', 'CBE'].includes(method)) {
        return res.status(400).json({ error: 'Telebirr yookaan CBE qofa filadhu.' });
    }
    if (isNaN(numAmount) || numAmount < 20 || numAmount > 20000) {
        return res.status(400).json({ error: 'Deposit Birr 20 kaasee hamma 20,000 qofa ta\'uu qaba.' });
    }
    if (!reference_id) {
        return res.status(400).json({ error: 'Transaction Reference ID galchi.' });
    }

    try {
        const result = await pool.query(
            `INSERT INTO transactions (telegram_id, type, method, amount, account_number, reference_id)
             VALUES ($1, 'DEPOSIT', $2, $3, $4, $5) RETURNING *`,
            [telegram_id, method, numAmount, account_number || 'N/A', reference_id]
        );

        const tx = result.rows[0];
        if (ADMIN_ID) {
            bot.telegram.sendMessage(
                ADMIN_ID,
                `📥 **DEPOSIT HAARAA #${tx.id}**\n` +
                `User: \`${telegram_id}\`\n` +
                `Karaa: ${method}\n` +
                `Hanga: ${numAmount} ETB\n` +
                `Ref ID: \`${reference_id}\`\n\n` +
                `Mirkaneessuuf: \`/approve ${tx.id}\`\n` +
                `Haquuf: \`/reject ${tx.id}\``,
                { parse_mode: 'Markdown' }
            );
        }

        res.json({ message: 'Gaaffiin Deposit ergameera. Mirkanaa\'uu eegi.', transaction: tx });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/wallet/withdraw', async (req, res) => {
    const { telegram_id, method, amount, account_number } = req.body;
    const numAmount = parseFloat(amount);

    if (!['TELEBIRR', 'CBE'].includes(method)) {
        return res.status(400).json({ error: 'Telebirr yookaan CBE qofa filadhu.' });
    }
    if (isNaN(numAmount) || numAmount < 200 || numAmount > 50000) {
        return res.status(400).json({ error: 'Withdrawal Birr 200 kaasee hamma 50,000 qofa ta\'uu qaba.' });
    }
    if (!account_number) {
        return res.status(400).json({ error: 'Lakkoofsa Telebirr yookaan Herrega CBE galchi.' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const userRes = await client.query('SELECT balance FROM users WHERE telegram_id = $1 FOR UPDATE', [telegram_id]);
        if (userRes.rows.length === 0) throw new Error('User hin argamne.');

        const currentBalance = parseFloat(userRes.rows[0].balance);
        if (currentBalance < numAmount) {
            throw new Error('Balance gahaa hin qabdu.');
        }

        await client.query('UPDATE users SET balance = balance - $1 WHERE telegram_id = $2', [numAmount, telegram_id]);

        const txRes = await client.query(
            `INSERT INTO transactions (telegram_id, type, method, amount, account_number)
             VALUES ($1, 'WITHDRAWAL', $2, $3, $4) RETURNING *`,
            [telegram_id, method, numAmount, account_number]
        );
        await client.query('COMMIT');

        const tx = txRes.rows[0];
        if (ADMIN_ID) {
            bot.telegram.sendMessage(
                ADMIN_ID,
                `📤 **WITHDRAWAL HAARAA #${tx.id}**\n` +
                `User: \`${telegram_id}\`\n` +
                `Karaa: ${method}\n` +
                `Account: \`${account_number}\`\n` +
                `Hanga: ${numAmount} ETB\n\n` +
                `Erga ergiteefii: \`/approve ${tx.id}\`\n` +
                `Haquuf: \`/reject ${tx.id}\``,
                { parse_mode: 'Markdown' }
            );
        }

        res.json({ message: 'Gaaffiin Withdrawal ergameera.', transaction: tx });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(400).json({ error: err.message });
    } finally {
        client.release();
    }
});

app.post('/api/match/create', async (req, res) => {
    const { telegram_id, game_type, mode, bet_amount } = req.body;
    const bet = mode === 'DEMO' ? 0 : parseFloat(bet_amount);

    if (!ALLOWED_GAMES.includes(game_type)) {
        return res.status(400).json({ error: 'Taphni kun hin hayyamamne.' });
    }
    if (!['PVP', 'AI', 'DEMO'].includes(mode)) {
        return res.status(400).json({ error: 'Mode sirrii filadhu (PVP, AI, DEMO).' });
    }
    if (mode !== 'DEMO' && (isNaN(bet) || bet < 10)) {
        return res.status(400).json({ error: 'Bet xiqqaan Birr 10 ta\'uu qaba.' });
    }

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        if (mode !== 'DEMO') {
            const userRes = await client.query('SELECT balance FROM users WHERE telegram_id = $1 FOR UPDATE', [telegram_id]);
            if (userRes.rows.length === 0) throw new Error('User hin argamne.');
            if (parseFloat(userRes.rows[0].balance) < bet) {
                throw new Error('Tapha kana jalqabuuf balance gahaa hin qabdu.');
            }
            await client.query('UPDATE users SET balance = balance - $1 WHERE telegram_id = $2', [bet, telegram_id]);
        }

        const roomCode = generateCode('ROOM');
        const initialStatus = mode === 'PVP' ? 'WAITING' : 'PLAYING';
        const initialPlayers = JSON.stringify([Number(telegram_id)]);

        const matchRes = await client.query(
            `INSERT INTO matches (room_code, game_type, mode, bet_amount, player1_id, players, status)
             VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7) RETURNING *`,
            [roomCode, game_type, mode, bet, telegram_id, initialPlayers, initialStatus]
        );

        await client.query('COMMIT');
        res.json({ match: matchRes.rows[0] });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(400).json({ error: err.message });
    } finally {
        client.release();
    }
});

app.post('/api/match/join', async (req, res) => {
    const { telegram_id, room_code } = req.body;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const matchRes = await client.query(
            'SELECT * FROM matches WHERE room_code = $1 FOR UPDATE',
            [room_code.trim().toUpperCase()]
        );

        if (matchRes.rows.length === 0) throw new Error('Room Code kun hin argamne.');
        const match = matchRes.rows[0];

        if (match.mode !== 'PVP') throw new Error('Room kun PvP miti.');
        if (match.status !== 'WAITING') throw new Error('Taphni kun duraan jalqabameera yookaan xumurameera.');

        const maxPlayers = getMaxPlayersForGame(match.game_type);
        const currentPlayers = Array.isArray(match.players) ? match.players : [Number(match.player1_id)];

        if (currentPlayers.includes(Number(telegram_id))) {
            throw new Error('Duraan Room kana seenteetta.');
        }
        if (currentPlayers.length >= maxPlayers) {
            throw new Error(`Room kun guuteera (Max ${maxPlayers}).`);
        }

        const bet = parseFloat(match.bet_amount);
        const userRes = await client.query('SELECT balance FROM users WHERE telegram_id = $1 FOR UPDATE', [telegram_id]);
        if (userRes.rows.length === 0) throw new Error('User hin argamne.');
        if (parseFloat(userRes.rows[0].balance) < bet) throw new Error('Balance gahaa hin qabdu.');

        await client.query('UPDATE users SET balance = balance - $1 WHERE telegram_id = $2', [bet, telegram_id]);

        currentPlayers.push(Number(telegram_id));
        const newStatus = currentPlayers.length >= maxPlayers ? 'PLAYING' : 'WAITING';
        const p2Id = currentPlayers[1] || null;

        const updatedMatch = await client.query(
            'UPDATE matches SET player2_id = $1, players = $2::jsonb, status = $3 WHERE id = $4 RETURNING *',
            [p2Id, JSON.stringify(currentPlayers), newStatus, match.id]
        );

        await client.query('COMMIT');
        res.json({ match: updatedMatch.rows[0], count: currentPlayers.length, max: maxPlayers });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(400).json({ error: err.message });
    } finally {
        client.release();
    }
});

app.post('/api/match/finish', async (req, res) => {
    const { match_id, winner_id } = req.body;

    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const matchRes = await client.query('SELECT * FROM matches WHERE id = $1 FOR UPDATE', [match_id]);
        if (matchRes.rows.length === 0) throw new Error('Match hin argamne.');
        const match = matchRes.rows[0];

        if (match.status === 'FINISHED') throw new Error('Taphni kun duraan xumurameera.');

        const bet = parseFloat(match.bet_amount);
        let payout = 0;
        let ownerFee = 0;

        if (match.mode === 'PVP') {
            const playersList = Array.isArray(match.players) && match.players.length > 0
                ? match.players
                : [Number(match.player1_id), Number(match.player2_id)].filter(Boolean);

            const totalPot = bet * playersList.length;
            payout = totalPot * 0.80;
            ownerFee = totalPot * 0.20;

            if (winner_id && playersList.map(String).includes(String(winner_id))) {
                await client.query('UPDATE users SET balance = balance + $1 WHERE telegram_id = $2', [payout, winner_id]);
            } else {
                throw new Error('Winner ID sirrii miti.');
            }
        } else if (match.mode === 'AI') {
            if (String(winner_id) === String(match.player1_id)) {
                const multiplier = getMaxPlayersForGame(match.game_type);
                payout = bet * multiplier;
                await client.query('UPDATE users SET balance = balance + $1 WHERE telegram_id = $2', [payout, match.player1_id]);
            }
        }

        await client.query(
            'UPDATE matches SET status = $1, winner_id = $2, owner_fee = $3 WHERE id = $4',
            ['FINISHED', winner_id || 0, ownerFee, match.id]
        );

        await client.query('COMMIT');
        res.json({
            message: 'Taphni xumurameera!',
            payout,
            owner_fee: ownerFee
        });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(400).json({ error: err.message });
    } finally {
        client.release();
    }
});

const PORT = process.env.PORT || 3000;
initDatabase()
    .then(() => {
        app.listen(PORT, () => {
            console.log(`Server running on port ${PORT}`);
            bot.launch();
        });
    })
    .catch((err) => {
        console.error('Database init error:', err);
        process.exit(1);
    });
