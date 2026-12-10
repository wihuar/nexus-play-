const express = require('express');
const { recordTransaction, saveUserBalance } = require('./db');

const LIMITS = {
  deposit: { min: 20, max: 20000 },
  withdraw: { min: 200, max: 50000 }
};

function createPaymentsRouter({ getOrCreateUser, sendTelegramMessage }) {
  const router = express.Router();

  router.post('/deposit', async (req, res) => {
    try {
      const { userId, method, amount, account } = req.body || {};
      const amt = Number(amount);

      if (!userId || !method || !account) {
        return res.status(400).json({ ok: false, error: 'Missing required fields.' });
      }
      if (isNaN(amt) || amt < LIMITS.deposit.min || amt > LIMITS.deposit.max) {
        return res.status(400).json({
          ok: false,
          error: `Deposit limit is ${LIMITS.deposit.min} ETB to ${LIMITS.deposit.max} ETB.`
        });
      }

      const reference = `${String(method).toUpperCase()}-DEP-${Date.now()}`;
      const user = getOrCreateUser(userId);
      user.balance = Number((user.balance + amt).toFixed(2));
      user.preferredMethod = method;
      user.preferredAccount = account;

      await recordTransaction({
        reference,
        userId,
        type: 'deposit',
        method,
        account,
        amount: amt,
        status: 'CONFIRMED'
      });
      await saveUserBalance(userId, user.balance, method, account);

      if (sendTelegramMessage) {
        await sendTelegramMessage(
          userId,
          `✅ <b>Deposit Confirmed (${method})</b>\nAmount: <b>${amt.toFixed(2)} ETB</b>\nBalance: <b>${user.balance.toFixed(2)} ETB</b>`
        );
      }

      return res.json({ ok: true, reference, balance: user.balance });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  router.post('/withdraw', async (req, res) => {
    try {
      const { userId, method, amount, account } = req.body || {};
      const amt = Number(amount);

      if (!userId || !method || !account) {
        return res.status(400).json({ ok: false, error: 'Missing required fields.' });
      }
      if (isNaN(amt) || amt < LIMITS.withdraw.min || amt > LIMITS.withdraw.max) {
        return res.status(400).json({
          ok: false,
          error: `Withdrawal limit is ${LIMITS.withdraw.min} ETB to ${LIMITS.withdraw.max} ETB.`
        });
      }

      const user = getOrCreateUser(userId);
      if (user.balance < amt) {
        return res.status(400).json({ ok: false, error: 'Insufficient wallet balance.' });
      }

      const reference = `${String(method).toUpperCase()}-WDR-${Date.now()}`;
      user.balance = Number((user.balance - amt).toFixed(2));

      await recordTransaction({
        reference,
        userId,
        type: 'withdraw',
        method,
        account,
        amount: amt,
        status: 'CONFIRMED'
      });
      await saveUserBalance(userId, user.balance, method, account);

      if (sendTelegramMessage) {
        await sendTelegramMessage(
          userId,
          `⬆️ <b>Withdrawal Initiated (${method})</b>\nAmount: <b>${amt.toFixed(2)} ETB</b>\nAccount: <code>${account}</code>\nRemaining Balance: <b>${user.balance.toFixed(2)} ETB</b>`
        );
      }

      return res.json({ ok: true, reference, balance: user.balance });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err.message });
    }
  });

  return router;
}

module.exports = { createPaymentsRouter, LIMITS };