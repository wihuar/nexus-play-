const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const fs = require('fs');

const db = require('./db');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST']
  }
});

const PORT = process.env.PORT || 10000;
const MINI_APP_URL = process.env.MINI_APP_URL || 'https://nexus-play-xxs8.onrender.com';

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Telegram-Init-Data');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

const publicDir = path.join(__dirname, 'public');
if (fs.existsSync(publicDir)) {
  app.use(express.static(publicDir));
}

const rootIndexHtml = path.join(__dirname, 'index.html');
const publicIndexHtml = path.join(publicDir, 'index.html');

async function runQuery(sql, params = []) {
  if (!db) throw new Error('Database module not loaded');
  if (typeof db.query === 'function') {
    return db.query(sql, params);
  }
  if (db.pool && typeof db.pool.query === 'function') {
    return db.pool.query(sql, params);
  }
  throw new Error('No query method found on ./db');
}

async function ensureUserRecord(telegramId, rawUsername = null) {
  const tgStr = String(telegramId).trim();
  const safeUsername = (rawUsername && String(rawUsername).trim()) || ('tg_' + tgStr);

  const existing = await runQuery(
    'SELECT * FROM users WHERE telegram_id = $1 LIMIT 1',
    [tgStr]
  );
  if (existing.rows && existing.rows[0]) {
    const current = existing.rows[0];
    if (rawUsername && String(rawUsername).trim() && current.username !== String(rawUsername).trim()) {
      try {
        const updated = await runQuery(
          'UPDATE users SET username = $1 WHERE id = $2 RETURNING *',
          [String(rawUsername).trim(), current.id]
        );
        if (updated.rows && updated.rows[0]) return updated.rows[0];
      } catch (_) {
        return current;
      }
    }
    return current;
  }

  try {
    const inserted = await runQuery(
      `INSERT INTO users (telegram_id, username, balance, locked_balance)
       VALUES ($1, $2, 0.00, 0.00)
       RETURNING *`,
      [tgStr, safeUsername]
    );
    return inserted.rows[0];
  } catch (err) {
    const fallbackUsername = safeUsername + '_' + tgStr;
    const insertedRetry = await runQuery(
      `INSERT INTO users (telegram_id, username, balance, locked_balance)
       VALUES ($1, $2, 0.00, 0.00)
       ON CONFLICT (telegram_id) DO UPDATE SET telegram_id = EXCLUDED.telegram_id
       RETURNING *`,
      [tgStr, fallbackUsername]
    );
    return insertedRetry.rows[0];
  }
}

async function healthHandler(req, res) {
  let dbStatus = 'connected';
  try {
    await runQuery('SELECT 1');
  } catch (err) {
    dbStatus = 'error: ' + err.message;
  }

  res.status(200).json({
    ok: true,
    service: 'nexus-play',
    miniAppUrl: MINI_APP_URL,
    db: dbStatus,
    uptime: Math.floor(process.uptime())
  });
}

app.get('/health', healthHandler);
app.get('/api/health', healthHandler);

app.get('/', (req, res) => {
  if (fs.existsSync(publicIndexHtml)) {
    return res.sendFile(publicIndexHtml);
  }
  if (fs.existsSync(rootIndexHtml)) {
    return res.sendFile(rootIndexHtml);
  }

  return res.status(200).send(
    '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><title>Nexus Play</title></head>' +
    '<body style="font-family:system-ui,sans-serif;background:#0b1120;color:#f8fafc;padding:24px;">' +
    '<h1>Nexus Play Server is Live</h1><p>Mini App URL: <code>' + MINI_APP_URL + '</code></p></body></html>'
  );
});

app.get('/api/games', (req, res) => {
  res.json({
    ok: true,
    commission: {
      winnerShare: 0.8,
      ownerShare: 0.2
    },
    games: [
      { id: '8ball', name: '8-Ball Pool', type: 'PvP' },
      { id: '12ball', name: 'Pool 12 Ball', type: 'PvP' },
      { id: 'car-racing', name: '2D Car Racing', type: 'PvP' },
      { id: 'moto-racing', name: '2D Motorcycle Racing', type: 'PvP' },
      { id: 'mini-militia', name: '2D Mini Militia', type: 'PvP' },
      { id: 'chess', name: 'Chess', type: 'PvP' },
      { id: 'tic-tac-toe', name: 'Tic Tac Toe', type: 'PvP' },
      { id: 'connect-4', name: 'Connect 4', type: 'PvP' },
      { id: 'ludo', name: 'Ludo King', type: 'PvP' },
      { id: 'dots-and-boxes', name: 'Dots and Boxes', type: 'PvP' }
    ]
  });
});

async function handleUserSync(req, res) {
  try {
    const body = req.body || {};
    const telegramId = body.telegram_id || body.telegramId || body.id;
    const username = body.username || body.first_name || body.firstName || null;

    if (!telegramId) {
      return res.status(400).json({ ok: false, error: 'telegram_id is required' });
    }

    const user = await ensureUserRecord(telegramId, username);
    return res.json({ ok: true, user });
  } catch (err) {
    console.error('User sync error:', err.message);
    return res.status(500).json({ ok: false, error: err.message });
  }
}

app.post('/api/user/sync', handleUserSync);
app.post('/api/auth', handleUserSync);

app.get('/api/wallet/:telegramId', async (req, res) => {
  try {
    const { telegramId } = req.params;
    const user = await ensureUserRecord(telegramId);
    const txRes = await runQuery(
      'SELECT * FROM transactions WHERE user_id = $1 ORDER BY id DESC LIMIT 20',
      [user.id]
    );
    return res.json({
      ok: true,
      user,
      transactions: txRes.rows || []
    });
  } catch (err) {
    console.error('Wallet fetch error:', err.message);
    return res.status(500).json({ ok: false, error: err.message });
  }
});

async function handleDeposit(req, res) {
  try {
    const body = req.body || {};
    const telegramId = body.telegram_id || body.telegramId;
    const numAmount = Number(body.amount);
    const method = (body.method || body.provider || 'telebirr').toLowerCase();
    const reference = body.reference || body.tx_ref || body.sender || null;
    const note = body.note || null;

    if (!telegramId || !Number.isFinite(numAmount) || numAmount <= 0) {
      return res.status(400).json({ ok: false, error: 'Valid telegram_id and positive amount are required' });
    }

    const user = await ensureUserRecord(telegramId, body.username || null);

    const txResult = await runQuery(
      `INSERT INTO transactions (user_id, type, amount, status, method, reference, note)
       VALUES ($1, 'DEPOSIT', $2, 'PENDING', $3, $4, $5)
       RETURNING *`,
      [user.id, numAmount.toFixed(2), method, reference, note]
    );

    const tx = txResult.rows && txResult.rows[0] ? txResult.rows[0] : null;
    io.emit('deposit:created', { ...tx, telegram_id: String(telegramId) });

    return res.json({ ok: true, transaction: tx, user });
  } catch (err) {
    console.error('Deposit error:', err.message);
    return res.status(500).json({ ok: false, error: err.message });
  }
}

app.post('/api/wallet/deposit', handleDeposit);
app.post('/api/deposit', handleDeposit);
app.post('/api/deposit/auto', handleDeposit);

async function handleWithdraw(req, res) {
  try {
    const body = req.body || {};
    const telegramId = body.telegram_id || body.telegramId;
    const numAmount = Number(body.amount);
    const method = (body.method || body.provider || 'telebirr').toLowerCase();
    const accountDetails = body.account_details || body.account || body.phone || body.reference || null;
    const note = body.note || null;

    if (!telegramId || !Number.isFinite(numAmount) || numAmount <= 0) {
      return res.status(400).json({ ok: false, error: 'Valid telegram_id and positive amount are required' });
    }

    const user = await ensureUserRecord(telegramId, body.username || null);
    const currentBalance = Number(user.balance || 0);

    if (currentBalance < numAmount) {
      return res.status(400).json({ ok: false, error: 'Insufficient balance' });
    }

    const updatedUserRes = await runQuery(
      'UPDATE users SET balance = balance - $1 WHERE id = $2 RETURNING *',
      [numAmount.toFixed(2), user.id]
    );
    const updatedUser = updatedUserRes.rows[0];

    const txResult = await runQuery(
      `INSERT INTO transactions (user_id, type, amount, status, method, reference, note)
       VALUES ($1, 'WITHDRAW', $2, 'PENDING', $3, $4, $5)
       RETURNING *`,
      [user.id, numAmount.toFixed(2), method, accountDetails, note]
    );

    const tx = txResult.rows && txResult.rows[0] ? txResult.rows[0] : null;
    io.emit('withdraw:created', { ...tx, telegram_id: String(telegramId) });

    return res.json({ ok: true, transaction: tx, user: updatedUser });
  } catch (err) {
    console.error('Withdraw error:', err.message);
    return res.status(500).json({ ok: false, error: err.message });
  }
}

app.post('/api/wallet/withdraw', handleWithdraw);
app.post('/api/withdraw', handleWithdraw);

app.post('/api/match/settle', async (req, res) => {
  try {
    const body = req.body || {};
    const winnerTelegramId = body.winner_telegram_id || body.winnerId;
    const loserTelegramId = body.loser_telegram_id || body.loserId || null;
    const numStake = Number(body.stake);
    const gameId = body.game_id || body.gameId || 'pvp';
    const matchId = body.match_id || body.matchId || ('match_' + Date.now() + '_' + Math.floor(Math.random() * 10000));

    if (!winnerTelegramId || !Number.isFinite(numStake) || numStake <= 0) {
      return res.status(400).json({ ok: false, error: 'winner_telegram_id and positive stake are required' });
    }

    const winnerUser = await ensureUserRecord(winnerTelegramId);
    let loserUser = null;
    if (loserTelegramId) {
      loserUser = await ensureUserRecord(loserTelegramId);
    }

    const totalPot = Number((numStake * 2).toFixed(2));
    const winnerPayout = Number((totalPot * 0.8).toFixed(2));
    const ownerCommission = Number((totalPot * 0.2).toFixed(2));

    await runQuery(
      'UPDATE users SET balance = balance + $1, wins = wins + 1 WHERE id = $2',
      [winnerPayout.toFixed(2), winnerUser.id]
    );

    if (loserUser) {
      await runQuery(
        'UPDATE users SET balance = GREATEST(0, balance - $1), losses = losses + 1 WHERE id = $2',
        [numStake.toFixed(2), loserUser.id]
      );
    }

    await runQuery(
      `INSERT INTO platform_earnings (match_id, stake_amount, total_pot, winner_payout, commission_amount)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (match_id) DO NOTHING`,
      [
        String(matchId),
        numStake.toFixed(2),
        totalPot.toFixed(2),
        winnerPayout.toFixed(2),
        ownerCommission.toFixed(2)
      ]
    );

    const refreshedWinnerRes = await runQuery('SELECT * FROM users WHERE id = $1', [winnerUser.id]);
    const refreshedWinner = refreshedWinnerRes.rows && refreshedWinnerRes.rows[0] ? refreshedWinnerRes.rows[0] : null;

    const result = {
      ok: true,
      match_id: String(matchId),
      game_id: gameId,
      stake: numStake,
      totalPot,
      winnerPayout,
      ownerCommission,
      winner_telegram_id: String(winnerTelegramId),
      winnerUser: refreshedWinner
    };

    io.emit('match:settled', result);
    return res.json(result);
  } catch (err) {
    console.error('Match settle error:', err.message);
    return res.status(500).json({ ok: false, error: err.message });
  }
});

let botInstance = null;
try {
  const botModule = require('./bot');
  if (typeof botModule === 'function') {
    botInstance = botModule({ app, io, server, db });
  } else if (botModule && typeof botModule.initBot === 'function') {
    botInstance = botModule.initBot({ app, io, server, db });
  } else {
    botInstance = botModule;
  }
} catch (err) {
  console.error('Bot startup warning:', err.message);
}

const waitingQueue = new Map();

io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);

  socket.on('matchmaking:join', ({ gameId, telegramId, username, stake } = {}) => {
    const roomKey = (gameId || 'default') + '_' + Number(stake || 0);
    const existing = waitingQueue.get(roomKey);

    if (existing && existing.socketId !== socket.id) {
      waitingQueue.delete(roomKey);
      const matchRoom = 'match_' + existing.socketId + '_' + socket.id + '_' + Date.now();

      socket.join(matchRoom);
      const opponentSocket = io.sockets.sockets.get(existing.socketId);
      if (opponentSocket) {
        opponentSocket.join(matchRoom);
      }

      const matchPayload = {
        room: matchRoom,
        gameId: gameId || 'default',
        stake: Number(stake || 0),
        players: [
          { socketId: existing.socketId, telegramId: existing.telegramId, username: existing.username },
          { socketId: socket.id, telegramId, username }
        ]
      };

      io.to(matchRoom).emit('matchmaking:matched', matchPayload);
    } else {
      waitingQueue.set(roomKey, {
        socketId: socket.id,
        telegramId,
        username,
        stake: Number(stake || 0)
      });
      socket.emit('matchmaking:waiting', { roomKey, gameId, stake: Number(stake || 0) });
    }
  });

  socket.on('matchmaking:leave', () => {
    for (const [key, player] of waitingQueue.entries()) {
      if (player.socketId === socket.id) {
        waitingQueue.delete(key);
      }
    }
  });

  socket.on('game:move', (payload) => {
    if (payload && payload.room) {
      socket.to(payload.room).emit('game:move', payload);
    }
  });

  socket.on('disconnect', () => {
    for (const [key, player] of waitingQueue.entries()) {
      if (player.socketId === socket.id) {
        waitingQueue.delete(key);
      }
    }
    console.log('Client disconnected:', socket.id);
  });
});

app.use('/api', (req, res) => {
  res.status(404).json({ ok: false, error: 'API route not found' });
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled Promise Rejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err);
});

async function startServer() {
  try {
    if (typeof db.initDb === 'function') {
      await db.initDb();
    }
  } catch (err) {
    console.error('Database initialization error:', err.message);
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log('Server running on port ' + PORT);
  });
}

startServer();
