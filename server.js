const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { pool, initDb } = require('./db');

const PORT = process.env.PORT || 3000;
const ADMIN_KEY = process.env.ADMIN_KEY;
const AUTO_WITHDRAW_LIMIT = 2000;
const MIN_DEPOSIT = 20;
const MAX_DEPOSIT = 20000;
const MIN_WITHDRAW = 100;
const MAX_WITHDRAW = 50000;
const MIN_STAKE = 20;
const MAX_STAKE = 20000;

if (!ADMIN_KEY) {
  console.warn('Warning: ADMIN_KEY is not set. Set ADMIN_KEY in environment variables.');
}

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: 'nexus-play-miniapp' });
});

app.post('/api/auth', async (req, res) => {
  try {
    const { telegramId, username } = req.body || {};
    const cleanTgId = telegramId ? String(telegramId).trim() : null;
    const baseUsername = String(username || '').trim() || (cleanTgId ? `User_${cleanTgId}` : `Player_${Date.now()}`);

    let result;
    if (cleanTgId) {
      result = await pool.query(
        `INSERT INTO users (telegram_id, username)
         VALUES ($1, $2)
         ON CONFLICT (telegram_id)
         DO UPDATE SET username = EXCLUDED.username
         RETURNING *`,
        [cleanTgId, baseUsername]
      );
    } else {
      result = await pool.query(
        `INSERT INTO users (username)
         VALUES ($1)
         ON CONFLICT (username)
         DO UPDATE SET username = EXCLUDED.username
         RETURNING *`,
        [baseUsername]
      );
    }

    res.json({ user: result.rows[0] });
  } catch (err) {
    console.error('Auth error:', err.message);
    res.status(500).json({ error: 'Authentication failed' });
  }
});

app.post('/api/deposit/auto', async (req, res) => {
  const client = await pool.connect();
  try {
    const { userId, amount, method, reference } = req.body || {};
    const numAmount = Number(amount);

    if (!userId || Number.isNaN(numAmount) || numAmount < MIN_DEPOSIT || numAmount > MAX_DEPOSIT) {
      return res.status(400).json({
        error: `Deposit amount must be between ${MIN_DEPOSIT} and ${MAX_DEPOSIT} ETB`
      });
    }

    await client.query('BEGIN');
    const userRes = await client.query(
      'UPDATE users SET balance = balance + $1 WHERE id = $2 RETURNING *',
      [numAmount, userId]
    );

    if (userRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'User not found' });
    }

    const txRef = reference || `DEP-${Date.now()}-${userId}`;
    const txRes = await client.query(
      `INSERT INTO transactions (user_id, type, amount, status, method, reference, note)
       VALUES ($1, 'DEPOSIT', $2, 'COMPLETED', $3, $4, 'Automatic deposit credited')
       RETURNING *`,
      [userId, numAmount, method || 'CHAPA_AUTO', txRef]
    );

    await client.query('COMMIT');
    res.json({ user: userRes.rows[0], transaction: txRes.rows[0] });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Deposit error:', err.message);
    res.status(500).json({ error: 'Deposit failed' });
  } finally {
    client.release();
  }
});

app.post('/api/webhook/chapa', async (req, res) => {
  try {
    const payload = req.body || {};
    const txRef = payload.tx_ref || payload.reference;
    const amount = Number(payload.amount);
    const status = String(payload.status || '').toLowerCase();
    const userId = payload.meta?.userId || payload.userId;

    if (!txRef || !userId || Number.isNaN(amount)) {
      return res.status(400).json({ error: 'Invalid webhook payload' });
    }

    if (status !== 'success') {
      return res.json({ received: true, ignored: true });
    }

    const existing = await pool.query(
      'SELECT id FROM transactions WHERE reference = $1',
      [String(txRef)]
    );
    if (existing.rowCount > 0) {
      return res.json({ received: true, duplicate: true });
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        'UPDATE users SET balance = balance + $1 WHERE id = $2',
        [amount, userId]
      );
      await client.query(
        `INSERT INTO transactions (user_id, type, amount, status, method, reference, note)
         VALUES ($1, 'DEPOSIT', $2, 'COMPLETED', 'CHAPA_WEBHOOK', $3, 'Verified via Chapa webhook')`,
        [userId, amount, String(txRef)]
      );
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }

    res.json({ received: true, credited: true });
  } catch (err) {
    console.error('Webhook error:', err.message);
    res.status(500).json({ error: 'Webhook processing failed' });
  }
});

app.post('/api/withdraw', async (req, res) => {
  const client = await pool.connect();
  try {
    const { userId, amount, method, accountInfo } = req.body || {};
    const numAmount = Number(amount);

    if (!userId || Number.isNaN(numAmount) || numAmount < MIN_WITHDRAW || numAmount > MAX_WITHDRAW) {
      return res.status(400).json({
        error: `Withdraw amount must be between ${MIN_WITHDRAW} and ${MAX_WITHDRAW} ETB`
      });
    }

    await client.query('BEGIN');
    const currentUserRes = await client.query(
      'SELECT * FROM users WHERE id = $1 FOR UPDATE',
      [userId]
    );

    if (currentUserRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'User not found' });
    }

    const user = currentUserRes.rows[0];
    if (Number(user.balance) < numAmount) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Insufficient balance' });
    }

    const isAuto = numAmount <= AUTO_WITHDRAW_LIMIT;
    let updatedUser;
    let status;
    let note;

    if (isAuto) {
      const upd = await client.query(
        'UPDATE users SET balance = balance - $1 WHERE id = $2 RETURNING *',
        [numAmount, userId]
      );
      updatedUser = upd.rows[0];
      status = 'APPROVED';
      note = `Auto-approved (<= ${AUTO_WITHDRAW_LIMIT} ETB) to ${accountInfo || 'account'}`;
    } else {
      const upd = await client.query(
        `UPDATE users
         SET balance = balance - $1, locked_balance = locked_balance + $1
         WHERE id = $2 RETURNING *`,
        [numAmount, userId]
      );
      updatedUser = upd.rows[0];
      status = 'PENDING_ADMIN';
      note = `Awaiting admin approval (> ${AUTO_WITHDRAW_LIMIT} ETB) to ${accountInfo || 'account'}`;
    }

    const txRef = `WDR-${Date.now()}-${userId}`;
    const txRes = await client.query(
      `INSERT INTO transactions (user_id, type, amount, status, method, reference, note)
       VALUES ($1, 'WITHDRAW', $2, $3, $4, $5, $6)
       RETURNING *`,
      [userId, numAmount, status, method || 'CHAPA_TRANSFER', txRef, note]
    );

    await client.query('COMMIT');
    res.json({
      user: updatedUser,
      transaction: txRes.rows[0],
      autoApproved: isAuto
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Withdraw error:', err.message);
    res.status(500).json({ error: 'Withdraw request failed' });
  } finally {
    client.release();
  }
});

app.post('/api/match/settle', async (req, res) => {
  const client = await pool.connect();
  try {
    const { matchId, winnerId, loserId, stakeAmount, isDraw } = req.body || {};
    const stake = Number(stakeAmount);

    if (!matchId || Number.isNaN(stake) || stake < MIN_STAKE || stake > MAX_STAKE) {
      return res.status(400).json({
        error: `Stake amount must be between ${MIN_STAKE} and ${MAX_STAKE} ETB`
      });
    }

    await client.query('BEGIN');
    const existing = await client.query(
      'SELECT id FROM platform_earnings WHERE match_id = $1',
      [String(matchId)]
    );
    if (existing.rowCount > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Match already settled' });
    }

    if (isDraw) {
      if (winnerId) {
        await client.query('UPDATE users SET balance = balance + $1, draws = draws + 1 WHERE id = $2', [stake, winnerId]);
      }
      if (loserId) {
        await client.query('UPDATE users SET balance = balance + $1, draws = draws + 1 WHERE id = $2', [stake, loserId]);
      }
      await client.query('COMMIT');
      return res.json({ settled: true, draw: true, refundedStake: stake });
    }

    const totalPot = Number((stake * 2).toFixed(2));
    const commission = Number((totalPot * 0.2).toFixed(2));
    const winnerPayout = Number((totalPot - commission).toFixed(2));

    if (winnerId) {
      const wRes = await client.query(
        'UPDATE users SET balance = balance + $1, wins = wins + 1 WHERE id = $2 RETURNING *',
        [winnerPayout, winnerId]
      );
      if (wRes.rowCount > 0) {
        await client.query(
          `INSERT INTO transactions (user_id, type, amount, status, method, reference, note)
           VALUES ($1, 'WIN_PAYOUT', $2, 'COMPLETED', 'MATCH_ENGINE', $3, '80% winner payout')`,
          [winnerId, winnerPayout, String(matchId)]
        );
      }
    }

    if (loserId) {
      await client.query(
        'UPDATE users SET losses = losses + 1 WHERE id = $1',
        [loserId]
      );
    }

    await client.query(
      `INSERT INTO platform_earnings (match_id, stake_amount, total_pot, winner_payout, commission_amount)
       VALUES ($1, $2, $3, $4, $5)`,
      [String(matchId), stake, totalPot, winnerPayout, commission]
    );

    await client.query('COMMIT');
    res.json({
      settled: true,
      matchId,
      totalPot,
      winnerPayout,
      commission
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Match settlement error:', err.message);
    res.status(500).json({ error: 'Match settlement failed' });
  } finally {
    client.release();
  }
});

app.get('/api/wallet/:userId', async (req, res) => {
  try {
    const { userId } = req.params;
    const userRes = await pool.query('SELECT * FROM users WHERE id = $1', [userId]);
    if (userRes.rowCount === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    const txRes = await pool.query(
      'SELECT * FROM transactions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 30',
      [userId]
    );
    res.json({ user: userRes.rows[0], transactions: txRes.rows });
  } catch (err) {
    console.error('Wallet fetch error:', err.message);
    res.status(500).json({ error: 'Failed to load wallet' });
  }
});

app.get('/api/admin/overview', async (req, res) => {
  const key = req.headers['x-admin-key'];
  if (!ADMIN_KEY || key !== ADMIN_KEY) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  try {
    const pendingRes = await pool.query(
      `SELECT t.*, u.username, u.telegram_id
       FROM transactions t
       JOIN users u ON u.id = t.user_id
       WHERE t.type = 'WITHDRAW' AND t.status = 'PENDING_ADMIN'
       ORDER BY t.created_at ASC`
    );
    const earningsRes = await pool.query(
      'SELECT COALESCE(SUM(commission_amount), 0) AS total_commission FROM platform_earnings'
    );
    res.json({
      pendingWithdrawals: pendingRes.rows,
      totalCommission: Number(earningsRes.rows[0].total_commission)
    });
  } catch (err) {
    console.error('Admin overview error:', err.message);
    res.status(500).json({ error: 'Failed to load admin overview' });
  }
});

app.post('/api/admin/withdraw/:txId/resolve', async (req, res) => {
  const key = req.headers['x-admin-key'];
  if (!ADMIN_KEY || key !== ADMIN_KEY) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const client = await pool.connect();
  try {
    const { txId } = req.params;
    const { decision } = req.body || {};
    if (!['APPROVE', 'REJECT'].includes(String(decision).toUpperCase())) {
      return res.status(400).json({ error: 'Decision must be APPROVE or REJECT' });
    }

    await client.query('BEGIN');
    const txRes = await client.query(
      `SELECT * FROM transactions WHERE id = $1 AND type = 'WITHDRAW' AND status = 'PENDING_ADMIN' FOR UPDATE`,
      [txId]
    );
    if (txRes.rowCount === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Pending withdrawal not found' });
    }

    const tx = txRes.rows[0];
    const amt = Number(tx.amount);

    if (String(decision).toUpperCase() === 'APPROVE') {
      await client.query(
        'UPDATE users SET locked_balance = GREATEST(0, locked_balance - $1) WHERE id = $2',
        [amt, tx.user_id]
      );
      await client.query(
        `UPDATE transactions SET status = 'APPROVED', note = COALESCE(note, '') || ' | Approved by admin' WHERE id = $1`,
        [txId]
      );
    } else {
      await client.query(
        'UPDATE users SET locked_balance = GREATEST(0, locked_balance - $1), balance = balance + $1 WHERE id = $2',
        [amt, tx.user_id]
      );
      await client.query(
        `UPDATE transactions SET status = 'REJECTED', note = COALESCE(note, '') || ' | Rejected & refunded by admin' WHERE id = $1`,
        [txId]
      );
    }

    await client.query('COMMIT');
    res.json({ ok: true, txId, decision: String(decision).toUpperCase() });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Admin resolve error:', err.message);
    res.status(500).json({ error: 'Failed to resolve withdrawal' });
  } finally {
    client.release();
  }
});

const inviteRooms = new Map();

io.on('connection', (socket) => {
  socket.on('ping_test', () => {
    socket.emit('pong_test', { ok: true });
  });

  socket.on('create_invite', ({ code, userId, username, stake }) => {
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode) return;

    inviteRooms.set(cleanCode, {
      code: cleanCode,
      hostSocketId: socket.id,
      hostUserId: userId,
      hostUsername: username || 'Player 1',
      stake: Number(stake) || 20,
      guestSocketId: null,
      guestUserId: null,
      guestUsername: null
    });

    socket.join(`invite:${cleanCode}`);
    socket.emit('invite_created', { code: cleanCode, stake: Number(stake) || 20 });
  });

  socket.on('join_invite', ({ code, userId, username }) => {
    const cleanCode = String(code || '').trim().toUpperCase();
    const room = inviteRooms.get(cleanCode);

    if (!room) {
      socket.emit('invite_error', { error: 'Invite code not found' });
      return;
    }

    if (room.guestSocketId && room.guestSocketId !== socket.id) {
      socket.emit('invite_error', { error: 'Invite room is already full' });
      return;
    }

    room.guestSocketId = socket.id;
    room.guestUserId = userId;
    room.guestUsername = username || 'Player 2';

    socket.join(`invite:${cleanCode}`);

    io.to(`invite:${cleanCode}`).emit('match_ready', {
      code: cleanCode,
      stake: room.stake,
      players: [
        { userId: room.hostUserId, username: room.hostUsername, mark: 'X' },
        { userId: room.guestUserId, username: room.guestUsername, mark: 'O' }
      ]
    });
  });

  socket.on('disconnect', () => {
    for (const [code, room] of inviteRooms.entries()) {
      if (room.hostSocketId === socket.id || room.guestSocketId === socket.id) {
        io.to(`invite:${code}`).emit('opponent_disconnected', { code });
        inviteRooms.delete(code);
      }
    }
  });
});

(async () => {
  try {
    await initDb();
    server.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
    });
  } catch (err) {
    console.error('Startup error:', err.message);
    process.exit(1);
  }
})();
